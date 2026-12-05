"""Check each candidate board against the hiring system's own public feed; keep the ones that are live with jobs.

    scrapy crawl verify -a candidates=../data/crawl/candidates.jsonl -a out=../data/crawl/verified.jsonl [-a limit=500]

Emits {"vendor","token","ok",...}: ok boards carry "name" and "jobs"; the rest carry "reason" so they are not asked again soon.
"""
import json
import time

import scrapy

from hs_crawler.vendors import VENDORS


class VerifySpider(scrapy.Spider):
    name = "verify"
    custom_settings = {"RETRY_TIMES": 1, "DOWNLOAD_TIMEOUT": 30, "REDIRECT_ENABLED": False}

    def __init__(self, candidates=None, out=None, limit="0", vendors="", **kw):
        super().__init__(**kw)
        self.candidates, self.out, self.limit = candidates, out, int(limit)
        self.vendors = set(vendors.split(",")) if vendors else set(VENDORS)

    def _todo(self):
        done = set()
        try:
            with open(self.out, encoding="utf-8") as f:
                for line in f:
                    try:
                        r = json.loads(line)
                        done.add((r["vendor"], r["token"]))
                    except (ValueError, KeyError):
                        pass
        except FileNotFoundError:
            pass
        n = 0
        with open(self.candidates, encoding="utf-8") as f:
            for line in f:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                key = (r.get("vendor"), r.get("token"))
                if key[0] not in VENDORS or key[0] not in self.vendors or key in done:
                    continue
                done.add(key)
                yield key
                n += 1
                if self.limit and n >= self.limit:
                    return

    async def start(self):
        for vendor, token in self._todo():
            spec = VENDORS[vendor].verify(token)
            yield scrapy.Request(spec["url"], method=spec["method"], headers=spec.get("headers"), body=spec.get("body"),
                                 callback=self.checked, errback=self.failed, dont_filter=True,
                                 meta={"handle_httpstatus_all": True}, cb_kwargs={"vendor": vendor, "token": token})

    def checked(self, response, vendor, token):
        base = {"vendor": vendor, "token": token, "checked_at": int(time.time())}
        self.crawler.stats.inc_value(f"verify/http_{response.status}")
        if response.status == 429 or response.status >= 500:
            self.crawler.stats.inc_value("verify/retry_later")
            return                                # not recorded: it is asked again next run
        if response.status != 200:
            yield {**base, "ok": False, "reason": f"http_{response.status}"}
            return
        try:
            data = json.loads(response.text)
        except ValueError:
            yield {**base, "ok": False, "reason": "not_json"}
            return
        info = VENDORS[vendor].check(token, data)
        if not info:
            yield {**base, "ok": False, "reason": "no_jobs"}
            return
        self.crawler.stats.inc_value("verify/ok")
        yield {**base, "ok": True, **info}

    def failed(self, failure):
        self.crawler.stats.inc_value("verify/network_error")
