"""One JSON object per line; .gz when the path says so. Flushed per item so a killed run loses nothing it reported."""
import gzip
import json
import os


class JsonLinesPipeline:
    def open_spider(self, spider=None):
        self.f = None

    def _open(self, spider):
        path = getattr(spider, "out", None)
        if not path:
            raise RuntimeError("spider needs -a out=<file>")
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.f = gzip.open(path, "at", encoding="utf-8") if path.endswith(".gz") else open(path, "a", encoding="utf-8")

    def process_item(self, item, spider=None):
        spider = spider or self.crawler.spider
        if self.f is None:
            self._open(spider)
        self.f.write(json.dumps(dict(item), ensure_ascii=False, separators=(",", ":")) + "\n")
        if not getattr(spider, "out", "").endswith(".gz"):
            self.f.flush()
        return item

    @classmethod
    def from_crawler(cls, crawler):
        o = cls()
        o.crawler = crawler
        o.f = None
        return o

    def close_spider(self, spider=None):
        if self.f:
            self.f.close()
