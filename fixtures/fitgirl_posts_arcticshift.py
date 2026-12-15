"""
Download every r/FitGirlRepack post (no comments) since the last complete run,
using the Arctic Shift archive API (no Reddit login or API key needed).

Run:  uv run fitgirl_posts_arcticshift.py            # since the last complete run (or 14 days)
      uv run fitgirl_posts_arcticshift.py --days 14  # ignore earlier runs, go back 14 days
      uv run fitgirl_posts_arcticshift.py --sub FitGirlRepack --chunk-hours 6
Needs only Python 3.8+ (standard library). Writes fitgirl_posts_<YYYY-MM-DD_HHMMSS>.json
(the run's start time, so runs never overwrite each other) in the folder you run it from,
and saves partial results if it stops early. Without --days, the window starts at the
timestamp of the newest *complete* fitgirl_posts_*.json in that folder; partial files are
skipped, since they are missing the older end of their window.
"""
import argparse, glob, json, os, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone

DEFAULT_DAYS = 14
FILE_PREFIX = "fitgirl_posts_"
FILE_TIME_FMT = "%Y-%m-%d_%H%M%S"

API = "https://arctic-shift.photon-reddit.com/api/posts/search"
# Only fields the Arctic Shift API accepts for posts (anything else returns HTTP 400).
FIELDS = "id,title,selftext,author,created_utc,score,num_comments,link_flair_text,post_hint,url"
BACKOFF = [5, 10, 20, 40, 60, 90]  # seconds to wait between retries
PAGE_DELAY = 2  # pause between successful requests


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def get(params):
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "gta6-bench-scraper/0.2"})
    for attempt, wait in enumerate(BACKOFF + [None]):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            retryable = e.code in (422, 429) or e.code >= 500 or "timeout" in body.lower()
            if not retryable:
                raise RuntimeError(f"HTTP {e.code} (not retrying): {body}\nURL: {url}")
            msg = f"HTTP {e.code}: {body}"
        except Exception as e:  # network hiccup, read timeout, etc.
            msg = str(e)
        if wait is None:
            raise RuntimeError(f"Gave up after {len(BACKOFF)} retries. Last error: {msg}\nURL: {url}")
        print(f"    {msg} -> retrying in {wait}s")
        time.sleep(wait)


def fetch_window(sub, start, end, seen, posts):
    """Page through [start, end) oldest-first."""
    after = start
    while True:
        res = get({"subreddit": sub, "after": after, "before": end,
                   "sort": "asc", "limit": 100, "fields": FIELDS})
        batch = res.get("data") or []
        new = [p for p in batch if p["id"] not in seen]
        if not new:
            return
        for p in new:
            seen.add(p["id"])
            posts.append({
                "id": p["id"],
                "title": p.get("title"),
                "selftext": p.get("selftext"),
                "author": p.get("author"),
                "created_utc": p["created_utc"],
                "created_iso": iso(p["created_utc"]),
                "score": p.get("score"),
                "num_comments": p.get("num_comments"),
                "flair": p.get("link_flair_text"),
                "post_hint": p.get("post_hint"),
                "media_url": p.get("url"),
                "permalink": f"https://www.reddit.com/r/{sub}/comments/{p['id']}/",
            })
        after = int(new[-1]["created_utc"]) - 1  # duplicates skipped via `seen`
        if len(batch) < 100:
            return
        time.sleep(PAGE_DELAY)


def last_complete_run(sub):
    """(timestamp, filename) of the newest complete earlier run for `sub`, or (None, None).
    The timestamp comes from the filename, i.e. when that run started = the end of its window."""
    skipped = []
    for path in sorted(glob.glob(FILE_PREFIX + "*.json"), reverse=True):
        stamp = os.path.basename(path)[len(FILE_PREFIX):-len(".json")]
        try:
            ts = int(datetime.strptime(stamp, FILE_TIME_FMT).timestamp())
        except ValueError:
            continue  # old date-only names etc.
        try:
            with open(path, encoding="utf-8") as f:
                meta = json.load(f)
        except (OSError, ValueError):
            continue
        if meta.get("subreddit", sub).lower() != sub.lower():
            continue
        if not meta.get("complete"):
            skipped.append(path)
            continue
        for s in skipped:
            print(f"Skipping partial run {s}")
        return ts, path
    for s in skipped:
        print(f"Skipping partial run {s}")
    return None, None


def save(out, sub, days, since, until, posts, complete):
    posts.sort(key=lambda p: p["created_utc"], reverse=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"subreddit": sub, "days": days, "since": iso(since), "until": iso(until),
                   "complete": complete,
                   "scraped_at": datetime.now(timezone.utc).isoformat(),
                   "source": "arctic-shift", "count": len(posts), "posts": posts},
                  f, ensure_ascii=False, indent=2)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sub", default="FitGirlRepack")
    ap.add_argument("--days", type=int, default=None,
                    help=f"go back this many days, ignoring earlier runs "
                         f"(default: since the last complete run, else {DEFAULT_DAYS})")
    ap.add_argument("--chunk-hours", type=int, default=24,
                    help="query window size; lower it (e.g. 6) if you keep getting timeouts")
    args = ap.parse_args()

    now = int(time.time())
    # One file per run, named by the local time the run started.
    out = f"{FILE_PREFIX}{datetime.fromtimestamp(now).strftime(FILE_TIME_FMT)}.json"
    if args.days is not None:
        start = now - args.days * 86400
    else:
        start, prev = last_complete_run(args.sub)
        if start is None:
            print(f"No complete earlier run found; going back {DEFAULT_DAYS} days.")
            start = now - DEFAULT_DAYS * 86400
        else:
            print(f"Continuing from {prev} ({iso(start)[:19]} UTC).")
    step = args.chunk_hours * 3600
    seen, posts = set(), []
    complete = False

    try:
        # Newest chunk first, walking back in time to `start`.
        end = now
        while end > start:
            t = max(end - step, start)
            before = len(posts)
            print(f"{iso(t)[:16]} -> {iso(end)[:16]}")
            fetch_window(args.sub, t, end, seen, posts)
            print(f"    +{len(posts) - before} posts (total {len(posts)})")
            end = t
            time.sleep(PAGE_DELAY)
        complete = True
    except (RuntimeError, KeyboardInterrupt) as e:
        print(f"\nStopped early: {e}")
    finally:
        save(out, args.sub, args.days, start, now, posts, complete)
        status = "complete" if complete else "PARTIAL"
        print(f"Saved {len(posts)} posts ({status}) -> {out}")


if __name__ == "__main__":
    main()