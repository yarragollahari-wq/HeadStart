"""What each hiring system publishes: where its boards live (for discovery), how to check one, how to read one."""
import json
import re
from urllib.parse import quote

RESERVED = {
    "www", "api", "app", "apps", "jobs", "job", "careers", "career", "embed", "boards", "board", "static", "assets", "cdn",
    "help", "support", "docs", "blog", "status", "login", "signin", "signup", "admin", "mail", "email", "info", "test", "demo",
    "staging", "dev", "sandbox", "example", "robots.txt", "favicon.ico", "sitemap.xml", "search", "about", "privacy", "terms",
    "internal", "widget", "share", "auth", "sso", "id", "my", "go", "en", "de", "fr", "es", "nl", "it", "pt", "null", "undefined",
}
SLUG = r"[A-Za-z0-9][A-Za-z0-9_.\-]{1,62}"


def _clean(s: str, lower: bool = True) -> str | None:
    s = s.strip().strip(".-_")
    if lower:
        s = s.lower()
    if len(s) < 2 or s.lower() in RESERVED or s.isdigit():
        return None
    return s


def pretty(slug: str) -> str:
    """A readable name for systems whose feed carries none: 'acme-robotics' -> 'Acme Robotics'."""
    words = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", slug)
    words = re.split(r"[-_.\s]+", words)
    return " ".join(w if w.isupper() and len(w) <= 4 else w[:1].upper() + w[1:] for w in words if w)[:80]


class Vendor:
    name = ""
    surt: list[str] = []              # key prefixes in the Common Crawl index (reversed host)
    regex: list[re.Pattern] = []      # token from a URL
    lower = True
    api_host: str | None = None

    def tokens(self, text: str) -> set[str]:
        out = set()
        for rx in self.regex:
            for m in rx.finditer(text):
                t = self.token(m)
                if t:
                    out.add(t)
        return out

    def token(self, m: re.Match) -> str | None:
        return _clean(m.group(1), self.lower)

    # verify: one request; check(response) -> {"name", "jobs"} or None
    def verify(self, token: str) -> dict:
        raise NotImplementedError

    def check(self, token: str, data) -> dict | None:
        raise NotImplementedError

    # read: first request; more(token, page_no, data) -> next request or None
    def first(self, token: str) -> dict:
        return self.verify(token)

    conditional = True                # single-request feeds honour ETag / Last-Modified


def get(url: str) -> dict:
    return {"url": url, "method": "GET"}


class Greenhouse(Vendor):
    name = "greenhouse"
    surt = ["io,greenhouse,boards)/", "io,greenhouse,job-boards)/", "io,greenhouse,eu,job-boards)/", "io,greenhouse,eu,boards)/"]
    regex = [re.compile(r"(?:job-)?boards(?:\.eu)?\.greenhouse\.io/(?:embed/job_(?:board|app)\?(?:[^\"'\s]*&)?for=)?(" + SLUG + r")"),
             re.compile(r"greenhouse\.io/embed/job_(?:board|app)[^\"'\s]*[?&]for=(" + SLUG + r")")]

    def verify(self, t):
        return get(f"https://boards-api.greenhouse.io/v1/boards/{quote(t)}/jobs")

    def first(self, t):
        return get(f"https://boards-api.greenhouse.io/v1/boards/{quote(t)}/jobs?content=true")

    def check(self, t, d):
        jobs = (d or {}).get("jobs") if isinstance(d, dict) else None
        if not jobs:
            return None
        return {"name": (jobs[0].get("company_name") or "").strip() or pretty(t), "jobs": len(jobs)}


class Lever(Vendor):
    name = "lever"
    surt = ["co,lever,jobs)/", "co,lever,eu,jobs)/"]
    regex = [re.compile(r"jobs\.(eu\.)?lever\.co/(" + SLUG + r")")]

    def token(self, m):
        t = _clean(m.group(2))
        return f"eu:{t}" if t and m.group(1) else t

    @staticmethod
    def base(t):
        return ("https://api.eu.lever.co", t[3:]) if t.startswith("eu:") else ("https://api.lever.co", t)

    def verify(self, t):
        host, slug = self.base(t)
        return get(f"{host}/v0/postings/{quote(slug)}?mode=json&limit=1")

    def first(self, t):
        host, slug = self.base(t)
        return get(f"{host}/v0/postings/{quote(slug)}?mode=json")

    def check(self, t, d):
        if not isinstance(d, list) or not d:
            return None
        return {"name": pretty(self.base(t)[1]), "jobs": len(d)}


class Ashby(Vendor):
    name = "ashby"
    surt = ["com,ashbyhq,jobs)/"]
    regex = [re.compile(r"jobs\.ashbyhq\.com/(" + SLUG + r"|[A-Za-z0-9%][A-Za-z0-9%_.\-]{1,80})")]
    lower = False

    def verify(self, t):
        return get(f"https://api.ashbyhq.com/posting-api/job-board/{quote(t)}?includeCompensation=true")

    def check(self, t, d):
        jobs = [j for j in ((d or {}).get("jobs") or [])] if isinstance(d, dict) else []
        if not jobs:
            return None
        return {"name": pretty(t), "jobs": len(jobs)}


class Workable(Vendor):
    name = "workable"
    surt = ["com,workable,apply)/"]
    regex = [re.compile(r"apply\.workable\.com/(?:j/)?(" + SLUG + r")/?")]

    def verify(self, t):
        return get(f"https://apply.workable.com/api/v1/widget/accounts/{quote(t)}?details=true")

    def check(self, t, d):
        jobs = (d or {}).get("jobs") if isinstance(d, dict) else None
        if not jobs:
            return None
        return {"name": (d.get("name") or "").strip() or pretty(t), "jobs": len(jobs)}


class SmartRecruiters(Vendor):
    name = "smartrecruiters"
    surt = ["com,smartrecruiters,jobs)/", "com,smartrecruiters,careers)/"]
    regex = [re.compile(r"(?:jobs|careers)\.smartrecruiters\.com/(?:oneclick-ui/company/)?(" + SLUG + r")")]
    lower = False
    conditional = False
    PAGE = 100

    def verify(self, t):
        return get(f"https://api.smartrecruiters.com/v1/companies/{quote(t)}/postings?limit=1")

    def first(self, t):
        return self.page(t, 0)

    def page(self, t, n):
        return get(f"https://api.smartrecruiters.com/v1/companies/{quote(t)}/postings?limit={self.PAGE}&offset={n * self.PAGE}")

    def detail(self, t, ext_id):
        return get(f"https://api.smartrecruiters.com/v1/companies/{quote(t)}/postings/{quote(str(ext_id))}")

    def check(self, t, d):
        c = (d or {}).get("content") if isinstance(d, dict) else None
        if not c or not d.get("totalFound"):
            return None
        return {"name": ((c[0].get("company") or {}).get("name") or "").strip() or pretty(t), "jobs": int(d["totalFound"])}

    def ids(self, d):
        return [str(j.get("id")) for j in (d or {}).get("content") or [] if j.get("id")]

    def total(self, d):
        return int((d or {}).get("totalFound") or 0)


class Recruitee(Vendor):
    name = "recruitee"
    surt = ["com,recruitee,"]
    regex = [re.compile(r"//(" + SLUG + r")\.recruitee\.com")]

    def verify(self, t):
        return get(f"https://{t}.recruitee.com/api/offers/")

    def check(self, t, d):
        offers = [o for o in ((d or {}).get("offers") or []) if not o.get("status") or o.get("status") == "published"] if isinstance(d, dict) else []
        if not offers:
            return None
        return {"name": (offers[0].get("company_name") or "").strip() or pretty(t), "jobs": len(offers)}


class Workday(Vendor):
    name = "workday"
    surt = ["com,myworkdayjobs,"]
    regex = [re.compile(r"//([a-z0-9_\-]+)\.(wd\d+)\.myworkdayjobs\.com/(?:[a-z]{2}-[A-Za-z]{2}/)?([A-Za-z0-9_\-]{2,80})")]
    conditional = False
    PAGE = 20
    BAD_SITES = {"wday", "job", "jobs", "login", "robots", "favicon", "en-us", "details"}

    def token(self, m):
        tenant, wd, site = m.group(1).lower(), m.group(2).lower(), m.group(3)
        if site.lower() in self.BAD_SITES or re.fullmatch(r"[a-z]{2}-[A-Za-z]{2}", site):
            return None
        return f"{tenant}|{wd}|{site}"

    @staticmethod
    def api(t):
        tenant, wd, site = t.split("|")
        return f"https://{tenant}.{wd}.myworkdayjobs.com/wday/cxs/{tenant}/{site}"

    def page(self, t, n, limit=None):
        return {"url": f"{self.api(t)}/jobs", "method": "POST", "headers": {"Content-Type": "application/json"},
                "body": json.dumps({"limit": limit or self.PAGE, "offset": n * self.PAGE, "searchText": "", "appliedFacets": {}})}

    def verify(self, t):
        return self.page(t, 0, 1)

    def first(self, t):
        return self.page(t, 0)

    def detail(self, t, path):
        return get(f"{self.api(t)}{path}")

    def check(self, t, d):
        if not isinstance(d, dict) or not d.get("total") or not d.get("jobPostings"):
            return None
        return {"name": pretty(t.split("|")[0]), "jobs": int(d["total"])}

    def ids(self, d):
        return [str(j["externalPath"]) for j in (d or {}).get("jobPostings") or [] if j.get("externalPath")]

    def total(self, d):
        return int((d or {}).get("total") or 0)


VENDORS: dict[str, Vendor] = {v.name: v for v in [Greenhouse(), Lever(), Ashby(), Workable(), SmartRecruiters(), Recruitee(), Workday()]}
