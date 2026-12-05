"""Find employers' job boards in the public Common Crawl index.

    scrapy crawl discover -a out=../data/crawl/candidates.jsonl [-a crawls=6] [-a vendors=greenhouse,lever] [-a known=file]

Each crawl's index is a set of static files: cluster.idx says which compressed block holds which addresses, so only the few
blocks covering the hiring systems' board hosts are downloaded. Emits {"vendor", "token"} once per board. Nothing here
touches an employer or a hiring system: only data.commoncrawl.org and index.commoncrawl.org.
"""
import json
import zlib

import scrapy

from hs_crawler.vendors import VENDORS

COLLINFO = "https://index.commoncrawl.org/collinfo.json"
DATA = "https://data.commoncrawl.org/cc-index/collections"


class DiscoverSpider(scrapy.Spider):
    name = "discover"
    custom_settings = {
        "RETRY_TIMES": 5,
        "RETRY_HTTP_CODES": [500, 502, 503, 504, 408, 429],
        "DOWNLOAD_TIMEOUT": 900,                 # cluster.idx is ~100 MB
        "AUTOTHROTTLE_ENABLED": False,
        "DOWNLOAD_SLOTS": {"data.commoncrawl.org": {"concurrency": 4, "delay": 0.2}, "index.commoncrawl.org": {"concurrency": 1, "delay": 3.0}},
        "DOWNLOAD_MAXSIZE": 400 * 1024 * 1024,
        "DOWNLOAD_WARNSIZE": 300 * 1024 * 1024,
        "COMPRESSION_ENABLED": False,
    }

    def __init__(self, out=None, crawls="6", vendors="", known="", **kw):
        super().__init__(**kw)
        self.out = out
        self.crawls = int(crawls)
        self.vendors = [v for v in (vendors.split(",") if vendors else VENDORS) if v in VENDORS]
        self.seen: set[tuple[str, str]] = set()
        if known:                                # boards already known (one "vendor<TAB>token" per line) are not re-emitted
            try:
                with open(known, encoding="utf-8") as f:
                    for line in f:
                        v, _, t = line.rstrip("\n").partition("\t")
                        if t:
                            self.seen.add((v, t.lower()))
            except FileNotFoundError:
                pass

    async def start(self):
        yield scrapy.Request(COLLINFO, callback=self.collections)

    def collections(self, response):
        for i, c in enumerate(json.loads(response.text)[: self.crawls]):
            yield scrapy.Request(f"{DATA}/{c['id']}/indexes/cluster.idx", callback=self.cluster, errback=self.failed,
                                 cb_kwargs={"crawl": c["id"]}, priority=-i)

    def cluster(self, response, crawl):
        """Pick the blocks whose key range can hold one of our hosts: every block starting inside the prefix, and the one before."""
        prefixes = sorted((p.encode(), name) for name in self.vendors for p in VENDORS[name].surt)
        wanted: dict[tuple[bytes, int, int], str] = {}
        prev = None
        prev_key = b""
        for line in response.body.splitlines():
            key, _, rest = line.partition(b" ")
            parts = rest.split(b"\t")
            if len(parts) < 4:
                continue
            block = (parts[1], int(parts[2]), int(parts[3]))
            for p, name in prefixes:
                if key.startswith(p):
                    wanted[block] = name
                    if prev is not None and not prev_key.startswith(p):
                        wanted.setdefault(prev, name)
                elif prev is not None and prev_key < p < key:
                    wanted.setdefault(prev, name)   # the whole host fits inside the previous block
            prev, prev_key = block, key
        self.logger.info("%s: %d index blocks to read", crawl, len(wanted))
        for (file, offset, length), _ in wanted.items():
            yield scrapy.Request(f"{DATA}/{crawl}/indexes/{file.decode()}", callback=self.block, errback=self.failed, dont_filter=True,
                                 headers={"Range": f"bytes={offset}-{offset + length - 1}"}, meta={"handle_httpstatus_list": [206]})

    def block(self, response):
        try:
            text = zlib.decompressobj(31).decompress(response.body).decode("utf-8", "replace")
        except zlib.error as e:
            self.crawler.stats.inc_value("discover/bad_blocks")
            self.logger.warning("bad block %s: %s", response.url, e)
            return
        self.crawler.stats.inc_value("discover/blocks")
        for name in self.vendors:
            v = VENDORS[name]
            found = 0
            for token in v.tokens(text):
                key = (name, token.lower())
                if key in self.seen:
                    continue
                self.seen.add(key)
                found += 1
                yield {"vendor": name, "token": token}
            if found:
                self.crawler.stats.inc_value(f"discover/{name}", found)

    def failed(self, failure):
        self.crawler.stats.inc_value("discover/failed")
        self.logger.warning("failed: %s %s", failure.request.url, failure.value)
