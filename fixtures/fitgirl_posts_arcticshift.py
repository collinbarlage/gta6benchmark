"""
Download r/FitGirlRepack posts (no comments) using the Arctic Shift archive API
(no Reddit login or API key needed), then flag the posts that state full PC specs.

Run:  uv run fitgirl_posts_arcticshift.py                 # fill everything since the earliest earlier run
      uv run fitgirl_posts_arcticshift.py --days 14       # the last 14 days (still skips what earlier runs have)
      uv run fitgirl_posts_arcticshift.py --since 2026-12-14T22:00Z
      uv run fitgirl_posts_arcticshift.py --refetch --days 2   # re-download even what earlier runs cover
      uv run fitgirl_posts_arcticshift.py --scan fitgirl_posts_2026-12-14_185324.json   # no download
Needs only Python 3.8+ (standard library).

Writes, in --out-dir (default: the folder you run it from), named by the run's local start time:
  fitgirl_posts_<YYYY-MM-DD_HHMMSS>.json       every post in the window
  fitgirl_candidates_<YYYY-MM-DD_HHMMSS>.json  only posts that name a GPU, a CPU, system RAM and
                                               an FPS figure, and aren't already in --known
The candidates file is a reading list, not data: posts still need a human pass before they
become rows in reddit.json (regex extraction alone is wrong too often to use for rows).

Resuming: every run records the time ranges it fully covered ("covered"). Pages are fetched
newest-first, so a run that stops early still covers one unbroken range ending at its start
time, and the next run fetches only the gaps. Old files without "covered" are read as: complete
-> their whole window; partial -> the span of the posts they hold.
"""
import argparse, functools, glob, json, os, re, signal, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone

DEFAULT_DAYS = 14
FILE_PREFIX = "fitgirl_posts_"
CAND_PREFIX = "fitgirl_candidates_"
FILE_TIME_FMT = "%Y-%m-%d_%H%M%S"

API = "https://arctic-shift.photon-reddit.com/api/posts/search"
# Only fields the Arctic Shift API accepts for posts (anything else returns HTTP 400).
FIELDS = "id,title,selftext,author,created_utc,score,num_comments,link_flair_text,post_hint,url"
BACKOFF = [5, 10, 20, 40, 60, 90]  # seconds to wait between retries
PAGE_DELAY = 2  # pause between successful requests
PAGE = 100

print = functools.partial(print, flush=True)  # show progress live even when piped to a file


# ---------------------------------------------------------------- spec detection

SPEC_PATTERNS = {
    "gpu": re.compile(r"""(?ix)
        \b(?:rtx|gtx|rx)\s?-?\d{3,4}\b
      | \bradeon\b | \barc\s?[ab]\d{3}\b
      | \b[2-5]0[5-9]0\s?(?:ti|super|laptop)?\b
      | \b(?:9070|9060|7900|7800|7700|7600|6950|6900|6800|6750|6700|6650|6600|6500|5700)\s?(?:xtx|xt|gre)\b
      | \b(?:1050|1060|1070|1080|1650|1660)\s?(?:ti|super)\b
    """),
    "cpu": re.compile(r"""(?ix)
        \b(?:ryzen|threadripper|xeon)\b
      | \bcore\s?ultra\b | \bultra\s?[579]\s?\d{3}[a-z]{0,2}\b
      | \b[ri][3579][\s-]?\d{4,5}[a-z]{0,3}\b
      | \b\d{4,5}(?:x3d|hx|hs|hk|h|kf|k|f|x)\b
      | \b[12]\d{2}(?:hx|kf|k)\b
    """),
    "ram": re.compile(r"""(?ix)
        \bddr\s?[345]\b
      | \d{1,3}\s?(?:gb|g|gigs?|go|gib)\s*(?:of\s+)?(?:ddr\d\s*)?(?:ram|memory|system\s+ram)\b
      | \bram\W{0,6}\d{1,3}\s?(?:gb|g|gigs?|gib)\b
    """),
    "fps": re.compile(r"""(?ix)
        \b\d{1,3}(?:\.\d)?\s?\+?\s?(?:(?:-|–|to|~)\s?\d{1,3}\s?\+?\s?)?
          (?:(?:native|real|base|raw|rendered)\s+)?(?:fps|frames|f\.p\.s|frame\s?rate)\b
      | \b(?:fps|frames|frame\s?rate|framerate)\b[^.\n]{0,30}?\b\d{1,3}(?:s|\+)?(?!\s?(?:gb|%|mhz|min|ms))\b
    """),
}
# A bare "32GB" counts as system RAM unless a GPU name or "VRAM" is right next to it.
BARE_RAM = re.compile(r"(?i)\b(?:8|12|16|24|32|48|64|96|128|192)\s?(?:gb|gigs?|gib)\b")
VRAM_NEAR = re.compile(r"(?i)(vram|gddr|video|ti|xtx?|super|rtx|gtx|\brx\b|radeon|laptop|\d{4})[ (]{0,2}$")
VRAM_AFTER = re.compile(r"(?i)^\W{0,3}(v?ram\s+)?(vram|gddr|video|(amd |nvidia )?(gpu|card|graphics)|ssd|nvme|hdd|drive|storage)")


def spec_matches(post):
    """{'gpu': 'RTX 4070', 'cpu': ..., 'ram': ..., 'fps': ...}, None where nothing matched."""
    text = f"{post.get('title') or ''}\n{post.get('selftext') or ''}"
    out = {}
    for k, rx in SPEC_PATTERNS.items():
        m = rx.search(text)
        out[k] = m.group(0).strip() if m else None
    if not out["ram"]:
        for m in BARE_RAM.finditer(text):
            before, after = text[max(0, m.start() - 16):m.start()], text[m.end():m.end() + 12]
            if not VRAM_NEAR.search(before) and not VRAM_AFTER.search(after):
                out["ram"] = m.group(0)
                break
    return out


def known_ids(path):
    """Post ids already referenced anywhere in reddit.json (rows, needs_review, excluded)."""
    if not path or not os.path.exists(path):
        return set()
    with open(path, encoding="utf-8") as f:
        return set(re.findall(r"/comments/([a-z0-9]+)", f.read()))


def write_candidates(out, source, posts, known_path):
    known = known_ids(known_path)
    full, already = [], 0
    for p in posts:
        if (p.get("selftext") or "") in ("[removed]", "[deleted]") and not p.get("title"):
            continue
        specs = spec_matches(p)
        if not all(specs.values()):
            continue
        if p["id"] in known:
            already += 1
            continue
        full.append(dict(p, specs=specs))
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"source_file": os.path.basename(source), "known_file": known_path,
                   "criteria": "GPU + CPU + system RAM + FPS figure all mentioned in title or body",
                   "count": len(full), "posts": full}, f, ensure_ascii=False, indent=2)
    print(f"{len(full)} new full-spec candidates ({already} more already in "
          f"{os.path.basename(known_path) if known else 'nothing'}) -> {out}")
    return full


# ---------------------------------------------------------------- download

def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def parse_time(s):
    s = s.strip()
    if s.isdigit():
        return int(s)
    s = s.replace("Z", "+00:00")
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(dt.timestamp())


def get(params):
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "gta6-bench-scraper/0.3"})
    for wait in BACKOFF + [None]:
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                res = json.load(r)
            # The API sometimes answers 200 with {"data": null, "error": "Timeout..."}.
            if res.get("error"):
                raise ValueError(f"API error: {res['error']}")
            return res
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:300]
            retryable = e.code in (422, 429) or e.code >= 500 or "timeout" in body.lower()
            if not retryable:
                raise RuntimeError(f"HTTP {e.code} (not retrying): {body}\nURL: {url}")
            msg = f"HTTP {e.code}: {body}"
        except Exception as e:  # network hiccup, read timeout, API-side timeout, etc.
            msg = str(e)
        if wait is None:
            raise RuntimeError(f"Gave up after {len(BACKOFF)} retries. Last error: {msg}\nURL: {url}")
        print(f"    {msg} -> retrying in {wait}s", file=sys.stderr)
        time.sleep(wait)


def to_post(p, sub):
    return {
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
    }


def fetch_window(sub, lo, hi, seen, posts, on_progress):
    """Page through [lo, hi) newest-first. on_progress(t) is called with the lowest time
    such that everything in [t, hi) has been fetched."""
    before = hi
    while True:
        res = get({"subreddit": sub, "after": lo, "before": before,
                   "sort": "desc", "limit": PAGE, "fields": FIELDS})
        batch = res.get("data") or []
        new = [p for p in batch if p["id"] not in seen]
        for p in new:
            seen.add(p["id"])
            posts.append(to_post(p, sub))
        if len(batch) < PAGE or not new:
            on_progress(lo)
            return
        oldest = min(int(p["created_utc"]) for p in batch)
        # Posts sharing the oldest second may continue on the next page, so that second
        # isn't fully covered yet; re-query it (duplicates are skipped via `seen`).
        on_progress(oldest + 1)
        before = oldest + 1
        time.sleep(PAGE_DELAY)


# ---------------------------------------------------------------- coverage

def merge(intervals):
    out = []
    for a, b in sorted(i for i in intervals if i[1] > i[0]):
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def subtract(lo, hi, covered):
    """Parts of [lo, hi) not inside any covered interval, newest first."""
    gaps, cur = [], lo
    for a, b in merge(covered):
        if b <= cur or a >= hi:
            continue
        if a > cur:
            gaps.append([cur, a])
        cur = max(cur, b)
    if cur < hi:
        gaps.append([cur, hi])
    return gaps[::-1]


def file_coverage(path, meta):
    if "covered" in meta:
        return [list(x) for x in meta["covered"]]
    # Files written by older versions of this script.
    stamp = os.path.basename(path)[len(FILE_PREFIX):-len(".json")]
    try:
        until = int(datetime.strptime(stamp, FILE_TIME_FMT).timestamp())
    except ValueError:
        return []
    if meta.get("complete"):
        since = parse_time(meta["since"]) if meta.get("since") else until - (meta.get("days") or DEFAULT_DAYS) * 86400
        return [[since, until]]
    # Partial: they paged oldest-first inside each chunk, so only the span of what they hold is safe.
    ts = [p["created_utc"] for p in meta.get("posts") or []]
    return [[int(min(ts)), int(max(ts))]] if ts else []


def earlier_coverage(sub, out_dir):
    covered = []
    for path in sorted(glob.glob(os.path.join(out_dir, FILE_PREFIX + "*.json"))):
        try:
            with open(path, encoding="utf-8") as f:
                meta = json.load(f)
        except (OSError, ValueError):
            continue
        if meta.get("subreddit", sub).lower() != sub.lower():
            continue
        c = file_coverage(path, meta)
        if c:
            print(f"  {os.path.basename(path)}: " + ", ".join(f"{iso(a)[:16]} -> {iso(b)[:16]}" for a, b in c))
        covered += c
    return merge(covered)


def save(out, sub, start, until, posts, covered, complete):
    posts.sort(key=lambda p: p["created_utc"], reverse=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"subreddit": sub, "since": iso(start), "until": iso(until),
                   "covered": merge(covered), "complete": complete,
                   "scraped_at": datetime.now(timezone.utc).isoformat(),
                   "source": "arctic-shift", "count": len(posts), "posts": posts},
                  f, ensure_ascii=False, indent=2)


# ---------------------------------------------------------------- main

def main():
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--sub", default="FitGirlRepack")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--days", type=float, help="window = the last N days")
    g.add_argument("--since", help="window start: ISO time (2026-12-14T22:00Z) or epoch seconds")
    ap.add_argument("--refetch", action="store_true",
                    help="download the whole window even where earlier runs already cover it")
    ap.add_argument("--chunk-hours", type=float, default=24,
                    help="query window size; lower it (e.g. 6) if you keep getting timeouts")
    ap.add_argument("--out-dir", default=".", help="where to read earlier runs and write output")
    ap.add_argument("--known", default=os.path.join(here, "reddit.json"),
                    help="posts referenced here are left out of the candidates file")
    ap.add_argument("--scan", metavar="POSTS_JSON",
                    help="don't download; just write a candidates file for an existing posts file")
    args = ap.parse_args()

    # Treat a kill (SIGTERM, e.g. from a task runner) like Ctrl-C so partial results are saved.
    def on_term(signum, frame):
        raise KeyboardInterrupt("terminated")
    signal.signal(signal.SIGTERM, on_term)

    now = int(time.time())
    stamp = datetime.fromtimestamp(now).strftime(FILE_TIME_FMT)
    cand_out = os.path.join(args.out_dir, f"{CAND_PREFIX}{stamp}.json")

    if args.scan:
        with open(args.scan, encoding="utf-8") as f:
            posts = json.load(f)["posts"]
        print(f"{len(posts)} posts in {args.scan}")
        write_candidates(cand_out, args.scan, posts, args.known)
        return

    out = os.path.join(args.out_dir, f"{FILE_PREFIX}{stamp}.json")
    print("Earlier runs:")
    covered_before = earlier_coverage(args.sub, args.out_dir)
    if not covered_before:
        print("  none")
    if args.since:
        start = parse_time(args.since)
    elif args.days is not None:
        start = int(now - args.days * 86400)
    elif covered_before:
        start = covered_before[0][0]  # fill every gap since the earliest earlier run
    else:
        print(f"No earlier runs; going back {DEFAULT_DAYS} days.")
        start = now - DEFAULT_DAYS * 86400

    todo = [[start, now]] if args.refetch else subtract(start, now, covered_before)
    print(f"Window {iso(start)[:16]} -> {iso(now)[:16]} UTC; to fetch: "
          + (", ".join(f"{iso(a)[:16]} -> {iso(b)[:16]}" for a, b in todo) or "nothing"))
    if not todo:
        return

    step = int(args.chunk_hours * 3600)
    seen, posts, covered = set(), [], []
    complete = False
    try:
        for lo, hi in todo:  # newest gap first
            end = hi
            while end > lo:
                t = max(end - step, lo)
                n = len(posts)
                print(f"{iso(t)[:16]} -> {iso(end)[:16]}")
                # Coverage of this gap so far: [low_water, hi). Contiguous because we go newest-first.
                cell = [end, hi]
                covered.append(cell)
                fetch_window(args.sub, t, end, seen, posts, lambda x, c=cell: c.__setitem__(0, x))
                print(f"    +{len(posts) - n} posts (total {len(posts)})")
                end = t
                time.sleep(PAGE_DELAY)
        complete = True
    except (RuntimeError, KeyboardInterrupt) as e:
        print(f"\nStopped early: {e}")
    finally:
        save(out, args.sub, start, now, posts, covered, complete)
        status = "complete" if complete else "PARTIAL (the next run fills the gap)"
        print(f"Saved {len(posts)} posts ({status}) -> {out}")
        write_candidates(cand_out, out, posts, args.known)


if __name__ == "__main__":
    main()
