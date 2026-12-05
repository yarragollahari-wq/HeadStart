"""Settings for a polite, wide crawl of public job-board APIs (see Scrapy's "Broad Crawls" and "AutoThrottle" docs)."""
import os

BOT_NAME = "hs_crawler"
SPIDER_MODULES = ["hs_crawler.spiders"]
NEWSPIDER_MODULE = "hs_crawler.spiders"
USER_AGENT = os.environ.get("CRAWL_USER_AGENT", "HeadstartBot/1.0")

# Only documented, public job-board endpoints (JSON/XML feeds employers publish for this purpose) and the Common Crawl
# index are requested; no HTML pages are crawled, so there is no robots.txt-governed page crawl here.
ROBOTSTXT_OBEY = False

# --- Broad-crawl tuning -------------------------------------------------------------------------------------------
CONCURRENT_REQUESTS = int(os.environ.get("CRAWL_CONCURRENCY", "48"))
CONCURRENT_REQUESTS_PER_DOMAIN = 2          # default for hosts without their own slot (each employer's subdomain)
DOWNLOAD_DELAY = 0.25
REACTOR_THREADPOOL_MAXSIZE = 20
COOKIES_ENABLED = False
REDIRECT_ENABLED = True
REDIRECT_MAX_TIMES = 3
DOWNLOAD_TIMEOUT = 45
DOWNLOAD_MAXSIZE = 80 * 1024 * 1024
DOWNLOAD_WARNSIZE = 40 * 1024 * 1024
RETRY_ENABLED = True
RETRY_TIMES = 2
RETRY_HTTP_CODES = [500, 502, 503, 504, 520, 521, 522, 524, 408]   # 429 is not retried at once: the source backs off
SCHEDULER_PRIORITY_QUEUE = "scrapy.pqueues.DownloaderAwarePriorityQueue"
TELNETCONSOLE_ENABLED = False
REMOTE_CONTROL_ENABLED = False              # no local control port: the server starts and stops each run itself
LOG_LEVEL = os.environ.get("CRAWL_LOG_LEVEL", "INFO")
LOGSTATS_INTERVAL = 30
DEFAULT_REQUEST_HEADERS = {"Accept": "application/json, text/xml;q=0.9, */*;q=0.5", "Accept-Language": "en"}

# --- Politeness: AutoThrottle adapts to each server's latency; shared API hosts get their own slot ----------------------
AUTOTHROTTLE_ENABLED = True
AUTOTHROTTLE_START_DELAY = 0.5
AUTOTHROTTLE_MAX_DELAY = 30
AUTOTHROTTLE_TARGET_CONCURRENCY = 2.0
DOWNLOAD_SLOTS = {
    "boards-api.greenhouse.io": {"concurrency": 6, "delay": 0.12},
    "api.lever.co": {"concurrency": 3, "delay": 0.25},
    "api.eu.lever.co": {"concurrency": 2, "delay": 0.3},
    "api.ashbyhq.com": {"concurrency": 3, "delay": 0.25},
    "api.smartrecruiters.com": {"concurrency": 3, "delay": 0.3},
    "apply.workable.com": {"concurrency": 1, "delay": 4.0},     # answers 429 above roughly 20 requests a minute
    "index.commoncrawl.org": {"concurrency": 1, "delay": 3.0},
}

ITEM_PIPELINES = {"hs_crawler.pipelines.JsonLinesPipeline": 300}
EXTENSIONS = {"scrapy.extensions.closespider.CloseSpider": 500}
