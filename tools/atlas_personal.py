# SPDX-License-Identifier: MIT
"""Run Atlas personal connector. Local, non-commercial use with your own account only."""
import datetime as dt
import getpass
import json
import re
import secrets
import select
import sys
import threading
import time
import warnings
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode

import garmin_sync as garmin
from atlas_laps import extract_laps


def month_start(today):
    """First day of the rolling month ending today, inclusive of today."""
    previous_end = today.replace(day=1) - dt.timedelta(days=1)
    return previous_end.replace(day=min(today.day, previous_end.day)) + dt.timedelta(days=1)


def _runs(auth, start, end, check):
    """Limit the search at Garmin, then independently check each local day."""
    owner = None
    seen = set()
    page_size = 99
    for offset in range(0, 10000, page_size):
        query = urlencode(dict(startDate=start.isoformat(), endDate=end.isoformat(),
                               start=offset, limit=page_size, sortOrder="desc"))
        path = "/activitylist-service/activities/search/activities?" + query
        check()
        batch = json.loads(garmin.request(path, auth))
        if not isinstance(batch, list) or len(batch) > page_size:
            raise garmin.SyncError("Invalid calendar response.")
        for row in batch:
            uid = str(row.get("activityId"))
            if not re.fullmatch(r"[1-9][0-9]{0,21}", uid) or uid in seen:
                raise garmin.SyncError("Invalid or repeated activity.")
            seen.add(uid)
            kind = (row.get("activityType") or {}).get("typeKey")
            if kind not in garmin.RUN_TYPES:
                continue
            day = dt.date.fromisoformat(row["startTimeLocal"][:10])
            if not start <= day <= end:
                continue
            # This is a separate client, never a call to the owner's publishing job.
            account = row.get("ownerDisplayName")
            if not isinstance(account, str) or not account or owner not in (None, account):
                raise garmin.SyncError("Could not verify a single Garmin account.")
            owner = account
            run = garmin.metrics(row.get("distance"), row.get("duration"),
                                 row.get("averageRunningCadenceInStepsPerMinute"))
            if not run:
                continue
            run.update(date=day.isoformat(), sport=garmin.SPORT.get(kind, "run"), laps=[])
            city = garmin.geo.city(row, approved=True)
            if city:
                run["city"] = city
            garmin.add_form(run, row)
            yield uid, run
        if len(batch) < page_size:
            return
    raise garmin.SyncError("Garmin returned too many pages.")


def _download_laps(uid, auth):
    """Decode the run file locally, without a separate SDK installation."""
    try:
        raw = garmin.request("/download-service/files/activity/" + uid, auth)
        return extract_laps(raw)
    except garmin.SyncError:
        raise
    except (OSError, ValueError):
        return []


def personal_feed(key, today, progress, *, check=lambda: None):
    """Build a new in-memory v5 feed. Progress counts completed run summaries."""
    if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
        raise garmin.SyncError("Invalid key format.")
    check()
    auth = garmin.authorize(key)
    del key
    runs = sorted(_runs(auth, month_start(today), today, check),
                  key=lambda p: p[1]["date"], reverse=True)
    progress(0, len(runs))
    splits = True
    next_request = 0.0
    for i, (uid, run) in enumerate(runs, 1):
        if splits and i <= garmin.MAX_FILES:
            # Follow the public importer's pacing. Recheck the tab after waiting.
            time.sleep(max(0.0, next_request - time.monotonic()))
            check()
            next_request = time.monotonic() + .8
            try:
                laps = _download_laps(uid, auth)
                if laps and garmin.compatible(run, laps):
                    run["laps"] = laps
            except garmin.SyncError:
                # Stop further file requests on throttling or a denied download.
                # The verified summaries remain useful even without splits.
                splits = False
        progress(i, len(runs))
    feed = {"version": garmin.VERSION, "activities": [run for _, run in runs]}
    garmin.validate(feed)
    return feed


ROOT = Path(__file__).resolve().parents[1] / "run"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css",
         ".js": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json"}
ASSETS = {"index.html", "atlas.svg", "coast.json", "hong-kong.json", "regions.json"}


class _TabClosed(Exception):
    pass


class _Session(BaseHTTPRequestHandler):
    """Serve only the dashboard and one authenticated stream on loopback."""

    timeout = 10

    def log_message(self, *args):
        pass

    def send_error(self, code, *args):
        # No reflected input or request logs.
        self._headers(code, "text/plain", 0)

    def _headers(self, status, mime, size=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
                         "form-action 'self'")
        if size is not None:
            self.send_header("Content-Length", str(size))
        self.end_headers()

    def do_GET(self):
        if self.headers.get_all("Host") != [self.server.host]:
            return self.send_error(403)
        path = self.path.split("?", 1)[0]
        name = path[1:]
        if not path.startswith("/") or not (
                name in ASSETS or re.fullmatch(r"[A-Za-z0-9_-]+\.(js|css)", name)):
            return self.send_error(404)
        source = ROOT / name
        if not source.is_file() or source.resolve().parent != ROOT:
            return self.send_error(404)
        data = source.read_bytes()
        self._headers(200, TYPES[source.suffix], len(data))
        self.wfile.write(data)
        if not self.server.key:
            self.server.expires = time.monotonic() + 20 * 60

    def _check_open(self):
        # A bodyless HTTP/1.0 POST has no more input. Readability indicates
        # the browser closed the tab or cancelled its request.
        if select.select([self.connection], [], [], 0)[0]:
            raise _TabClosed

    def _line(self, **fields):
        self._check_open()
        try:
            self.wfile.write((json.dumps(fields, allow_nan=False) + "\n").encode())
        except OSError:
            raise _TabClosed from None

    def do_POST(self):
        if (self.path != "/personal" or
                self.headers.get_all("Host") != [self.server.host] or
                self.headers.get_all("Origin") != ["http://" + self.server.host] or
                self.headers.get_all("Content-Length", ["0"]) != ["0"] or
                "Transfer-Encoding" in self.headers):
            return self.send_error(403)
        secret = self.headers.get_all("X-Atlas-Session", [])
        with self.server.lock:
            if (not self.server.key or len(secret) != 1 or not secret[0].isascii() or
                    not secrets.compare_digest(secret[0], self.server.secret)):
                return self.send_error(403)
            pending, self.server.key = [self.server.key], None
            self.server.secret = None
            self.server.busy = True
        try:
            self._headers(200, "application/x-ndjson")
            def progress(done, total):
                self._line(done=done, total=total)

            feed = personal_feed(pending.pop(), dt.date.today(), progress, check=self._check_open)
            self._line(feed=feed)
        except _TabClosed:
            pass
        except garmin.RateLimit:
            self._line(error="Garmin is rate limiting requests. Please try again later.")
        except garmin.SyncError:
            self._line(error="Garmin could not verify access or activities. Check your key and retry.")
        except Exception:
            self._line(error="Could not load Garmin data. Check your connection and retry.")
        finally:
            # Keep serving local map assets for this browser session.
            self.server.expires = time.monotonic() + 20 * 60
            self.server.busy = False


class LocalAtlas(ThreadingHTTPServer):
    timeout = 1

    def __init__(self, key):
        super().__init__(("127.0.0.1", 0), _Session)
        self.host = f"127.0.0.1:{self.server_port}"
        self.lock = threading.Lock()
        self.secret = secrets.token_urlsafe(32)
        self.key = key
        self.busy = False
        self.expires = time.monotonic() + 120

    def handle_error(self, request, client_address):
        # Browsers routinely close idle connections. Never print a traceback here.
        pass

    def run(self):
        url = f"http://{self.host}/index.html#personal={self.secret}"
        if not webbrowser.open_new_tab(url):
            raise SystemExit("Unable to open the default browser.")
        del url
        while self.busy or time.monotonic() < self.expires:
            self.handle_request()


def check_package():
    if not (ROOT / "index.html").is_file():
        raise SystemExit("Run Atlas is incomplete. Extract the whole package first.")
    html = (ROOT / "index.html").read_text("utf8")
    files = set(re.findall(r'(?:href|src)="([\w.-]+\.(?:css|svg|js))', html))
    if "session.js" not in files or any(not (ROOT / f).is_file() for f in files | ASSETS):
        raise SystemExit("Dashboard files are missing. Extract the whole package first.")


def main():
    if len(sys.argv) != 1:
        raise SystemExit("Run without arguments. Enter your key at the private prompt.")
    check_package()
    print("Run Atlas  |  Personal session  |  Past month")
    print("Use your own Garmin key on your computer. Input is hidden.")
    print("Only Garmin receives your key. Press Enter with no key to cancel.")
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        key = getpass.getpass("Your Garmin Personal API key (hidden): ").strip()
    if not key:
        return
    with LocalAtlas(key) as server:
        del key
        print("Opening a local dashboard. Keep this terminal open. Press Ctrl+C to stop.")
        server.run()


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        pass
    except getpass.GetPassWarning:
        sys.exit("Use an interactive terminal with hidden input.")
    except Exception:
        sys.exit("Unable to start Run Atlas locally.")
