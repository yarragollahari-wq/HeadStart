"""Read job boards that are due and hand the raw feeds to the job index.

    scrapy crawl boards -a due=../data/crawl/due.jsonl -a out=../data/crawl/spool/run.jsonl.gz

Input, one per line: {"id","vendor","token","etag","last_modified","known":[external ids already stored with a description]}.
Output, one per board: {"id","vendor","token","status":"ok|not_modified|not_found|error","http","etag","last_modified",
"pages":[feed pages],"details":{external id: detail},"complete":bool,"error"}. Parsing stays in the index (one parser per system).
"""
import json
import time

import scrapy

from hs_crawler.vendors import VENDORS

MAX_PAGES = {"smartrecruiters": 10, "workday": 10}
DETAIL_CAP = {"smartrecruiters": 25, "workday": 20}     # new postings whose details are fetched per visit; the rest next visit


class BoardsSpider(scrapy.Spider):
    name = "boards"

    def __init__(self, due=None, out=None, **kw):
        super().__init__(**kw)
        self.due, self.out = due, out

    def _req(self, spec, cb, src, state, extra_headers=None, priority=0):
        headers = {**(spec.get("headers") or {}), **(extra_headers or {})}
        return scrapy.Request(spec["url"], method=spec["method"], headers=headers, body=spec.get("body"), callback=cb,
                              errback=self.failed, dont_filter=True, priority=priority,
                              meta={"handle_httpstatus_all": True}, cb_kwargs={"src": src, "state": state})

    async def start(self):
        with open(self.due, encoding="utf-8") as f:
            for line in f:
                try:
                    src = json.loads(line)
                except ValueError:
                    continue
                v = VENDORS.get(src.get("vendor"))
                if not v:
                    continue
                cond = {}
                if v.conditional:
                    if src.get("etag"):
                        cond["If-None-Match"] = src["etag"]
                    if src.get("last_modified"):
                        cond["If-Modified-Since"] = src["last_modified"]
                yield self._req(v.first(src["token"]), self.first, src, {"pages": [], "details": {}, "page": 0}, cond)

    def _out(self, src, status, response=None, **more):
        self.crawler.stats.inc_value(f"boards/{status}")
        h = response.headers if response is not None else {}
        get = lambda k: (h.get(k) or b"").decode("latin-1") or None  # noqa: E731
        return {"id": src["id"], "vendor": src["vendor"], "token": src["token"], "status": status,
                "http": response.status if response is not None else 0, "etag": get("ETag"), "last_modified": get("Last-Modified"),
                "retry_after": get("Retry-After"), "fetched_at": int(time.time()), "pages": [], "details": {}, "complete": False, **more}

    def _bad(self, response, src):
        if response.status == 304:
            return self._out(src, "not_modified", response)
        if response.status in (404, 410):
            return self._out(src, "not_found", response)
        return self._out(src, "error", response, error=f"HTTP {response.status}")

    def first(self, response, src, state):
        if response.status != 200:
            yield self._bad(response, src)
            return
        try:
            data = json.loads(response.text)
        except ValueError:
            yield self._out(src, "error", response, error="feed was not JSON")
            return
        vendor = src["vendor"]
        state["pages"].append(data)
        state["first"] = response
        if vendor not in MAX_PAGES:               # one feed holds the whole board
            yield self._out(src, "ok", response, pages=state["pages"], complete=True)
            return
        yield from self._paged(src, state, data)

    def more(self, response, src, state):
        if response.status != 200:
            state["complete"] = False
            yield from self._details(src, state)
            return
        try:
            data = json.loads(response.text)
        except ValueError:
            state["complete"] = False
            yield from self._details(src, state)
            return
        state["pages"].append(data)
        yield from self._paged(src, state, data)

    def _paged(self, src, state, data):
        v = VENDORS[src["vendor"]]
        state.setdefault("complete", True)
        state.setdefault("ids", []).extend(v.ids(data))
        if not state["page"]:
            state["total"] = v.total(data)
        got_page = len(v.ids(data))
        state["page"] += 1
        if got_page >= v.PAGE and len(state["ids"]) < state.get("total", 0):
            if state["page"] >= MAX_PAGES[src["vendor"]]:
                state["complete"] = False
            else:
                yield self._req(v.page(src["token"], state["page"]), self.more, src, state, priority=5)
                return
        yield from self._details(src, state)

    def _details(self, src, state):
        v = VENDORS[src["vendor"]]
        known = set(src.get("known") or [])
        key = (lambda i: i.split("/")[-1]) if src["vendor"] == "workday" else (lambda i: i)
        todo = [i for i in dict.fromkeys(state.get("ids", [])) if key(i) not in known][: DETAIL_CAP[src["vendor"]]]
        state["todo"] = len(todo)
        if not todo:
            yield self._finish(src, state)
            return
        for i in todo:
            yield self._req(v.detail(src["token"], i), self.detail, src, {"s": state, "key": key(i)}, priority=10)

    def detail(self, response, src, state):
        s = state["s"]
        if response.status == 200:
            try:
                s["details"][state["key"]] = json.loads(response.text)
            except ValueError:
                pass
        s["todo"] -= 1
        if s["todo"] == 0:
            yield self._finish(src, s)

    def _finish(self, src, state):
        return self._out(src, "ok", state["first"], pages=state["pages"], details=state["details"], complete=bool(state.get("complete", True)))

    def failed(self, failure):
        kw = failure.request.cb_kwargs
        src, state = kw["src"], kw["state"]
        if "s" in state:                          # one detail failed: the board is still good without it
            s = state["s"]
            s["todo"] -= 1
            if s["todo"] == 0:
                yield self._finish(src, s)
            return
        if state.get("pages"):                    # a later page failed: keep what was read, but nothing may be closed
            state["complete"] = False
            yield from self._details(src, state)
            return
        yield self._out(src, "error", None, error=str(failure.value)[:200] or failure.type.__name__)
