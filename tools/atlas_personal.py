# SPDX-License-Identifier: MIT
"""Run Atlas personal connector. Local, non-commercial use with your own account only."""
import datetime as dt
import getpass
import http.client
import json
import re
import secrets
import select
import ssl
import sys
import threading
import time
import urllib.error
import warnings
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode

import garmin_sync as garmin
from atlas_laps import extract_laps


RUN_LIMIT = 10
SPLIT_BUDGET = 20  # Seconds before we stop starting optional FIT downloads.


# Only these messages can cross the boundary into the browser. Never echo
# the submitted key, raw response, exception, request or Garmin account.
class SessionProblem(garmin.SyncError):
    pass


class SignInRejected(SessionProblem):
    pass


def _check_key(key):
    if isinstance(key, str) and "\x16" in key:
        raise SessionProblem("[PASTE] Windows sent the Ctrl+V shortcut instead of the key. "
                             "Use the terminal's Paste menu or right-click to paste.")
    if (not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key)
            or key.startswith(("'", '"')) or key.endswith(("'", '"'))):
        raise SessionProblem("[INPUT] Paste only the key. Leave out quotes, spaces and the ApiKey prefix.")


def _garmin_call(stage, operation, *args, notify, check):
    """Allow one retry for a temporary failure, never for an access denial."""
    # Give a slow retry longer while keeping the socket timeouts at 35s combined.
    for attempt, timeout in enumerate((12, 23)):
        check()
        try:
            return operation(*args, timeout=timeout)
        except garmin.RateLimit:
            raise SessionProblem(f"[{stage}-429] Garmin asked us to wait. Please try again later.") from None
        except (garmin.SyncError, OSError, http.client.IncompleteRead, ValueError, AttributeError) as exc:
            # The shared client wraps 401/403. Use only the original numeric
            # status, never request contents or untrusted error text.
            http_error = exc.__context__ if isinstance(exc, garmin.SyncError) else exc
            status = http_error.code if isinstance(http_error, urllib.error.HTTPError) else None
            cause = getattr(exc, "reason", exc)
            network = isinstance(exc, (OSError, http.client.IncompleteRead)) and status is None
            temporary = status in (408, 500, 502, 503, 504) or (
                network and not isinstance(cause, ssl.SSLError))
            if not attempt and temporary:
                action = "sign-in" if stage == "SIGNIN" else "activity search"
                notify(f"Temporary connection problem. Retrying {action} once…")
                time.sleep(1)
                continue
            if isinstance(status, int) and 100 <= status <= 599:
                if stage == "SIGNIN" and status == 401:
                    raise SignInRejected("[SIGNIN-401] Garmin rejected sign-in. Check the full key "
                                         "and its expiry in Garmin Connect, then restart the launcher.") from None
                if stage == "SIGNIN" and status == 403:
                    message = "Access to Garmin sign-in was denied. Check Garmin Connect access and your network."
                elif stage == "ACTIVITIES":
                    message = "Sign-in succeeded. Garmin could not return the activity list."
                else:
                    message = "The sign-in request failed. Please try again later."
                raise SessionProblem(f"[{stage}-{status}] {message}") from None
            if network:
                raise SessionProblem(f"[{stage}-NETWORK] The connection to Garmin failed. "
                                     "Check your connection and try again.") from None
            raise SessionProblem(f"[{stage}-RESPONSE] The launcher could not read Garmin's reply.") from None


def _runs(auth, today, check, notify):
    """Request newest first, keeping all running subtypes including treadmills."""
    owner = None
    seen = set()
    selected = []
    for offset in range(0, 10000, RUN_LIMIT):
        query = urlencode(dict(start=offset, limit=RUN_LIMIT, sortOrder="desc", activityType="running"))
        path = "/activitylist-service/activities/search/activities?" + query
        raw = _garmin_call("ACTIVITIES", garmin.request, path, auth, notify=notify, check=check)
        batch = json.loads(raw)
        if not isinstance(batch, list) or len(batch) > RUN_LIMIT:
            raise SessionProblem("[ACTIVITIES-FORMAT] Sign-in succeeded. Unexpected activity list format.")
        previous = len(seen)
        for row in batch:
            uid = str(row.get("activityId"))
            if not re.fullmatch(r"[1-9][0-9]{0,21}", uid):
                raise SessionProblem("[ACTIVITIES-ID] Sign-in succeeded. An activity ID was missing or invalid.")
            if uid in seen:
                continue  # New uploads can shift the page boundary.
            seen.add(uid)
            kind = (row.get("activityType") or {}).get("typeKey")
            if kind not in garmin.RUN_TYPES:
                continue
            day = dt.date.fromisoformat(row["startTimeLocal"][:10])
            if not garmin.START <= day.isoformat() <= today.isoformat():
                continue
            account = row.get("ownerDisplayName")
            if not isinstance(account, str) or not account or owner not in (None, account):
                raise SessionProblem("[ACTIVITIES-OWNER] Sign-in succeeded. The activities could not be verified as belonging to one account.")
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
            # Use the start time only for ordering. Never forward it or the ID.
            stamp = row.get("startTimeGMT") or row["startTimeLocal"]
            selected.append((stamp.replace("T", " "), uid, run))
        if len(selected) >= RUN_LIMIT or len(batch) < RUN_LIMIT:
            selected.sort(key=lambda item: item[0], reverse=True)
            return [(uid, run) for _, uid, run in selected[:RUN_LIMIT]]
        if len(seen) == previous:
            raise SessionProblem("[ACTIVITIES-PAGES] Garmin returned the same page again.")
    raise SessionProblem("[ACTIVITIES-PAGES] Garmin returned too many activity pages.")


def _download_laps(uid, auth, timeout):
    """Decode the run file locally, without a separate SDK installation."""
    try:
        raw = garmin.request("/download-service/files/activity/" + uid, auth, timeout=timeout)
        return extract_laps(raw)
    except urllib.error.HTTPError as exc:
        if exc.code != 404:
            raise
        return []
    except ValueError:
        return []


def personal_feed(key, today, progress, *, check=lambda: None, notify=lambda message: None, reprompt=None):
    """Build a new in-memory v5 feed. Progress counts completed run summaries."""
    _check_key(key)
    try:
        auth = _garmin_call("SIGNIN", garmin.authorize, key, notify=notify, check=check)
    except SignInRejected:
        if reprompt is None:
            raise
        notify("[SIGNIN-401] Garmin rejected sign-in. In the terminal, paste the full key again or press Enter to cancel.")
        key = reprompt()
        if not key:
            raise SessionProblem("[SIGNIN-401] Sign-in cancelled. Restart the launcher to try again.") from None
        _check_key(key)
        notify("Connecting to Garmin…")
        auth = _garmin_call("SIGNIN", garmin.authorize, key, notify=notify, check=check)
    del key
    notify(f"Connected to Garmin. Finding your latest {RUN_LIMIT} runs…")
    try:
        runs = _runs(auth, today, check, notify)
    except (ValueError, AttributeError, KeyError, TypeError):
        raise SessionProblem("[ACTIVITIES-DATA] Sign-in succeeded. A run had unreadable activity data.") from None
    progress(0, len(runs))
    deadline = time.monotonic() + SPLIT_BUDGET
    splits = True
    next_request = 0.0
    for i, (uid, run) in enumerate(runs, 1):
        if splits and next_request < deadline and time.monotonic() < deadline:
            # Follow the public importer's pacing. Recheck the tab after waiting.
            time.sleep(max(0.0, next_request - time.monotonic()))
            check()
            now = time.monotonic()
            next_request = now + .8
            try:
                laps = _download_laps(uid, auth, timeout=min(8, max(1, deadline - now)))
                if laps and garmin.compatible(run, laps):
                    run["laps"] = laps
            except (garmin.SyncError, OSError, http.client.IncompleteRead):
                # Stop further file requests on timeout, throttling or denial.
                # The verified summaries remain useful even without splits.
                splits = False
        progress(i, len(runs))
    feed = {"version": garmin.VERSION, "activities": [run for _, run in runs]}
    try:
        garmin.validate(feed)
    except garmin.SyncError:
        raise SessionProblem("[VALIDATION] Sign-in succeeded. The imported data failed a local consistency check.") from None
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

    def _wait_for_key(self):
        # A hidden terminal prompt can block even after Cancel in the browser.
        # Allow the single-use server to close in that case, without sending a key.
        ready = threading.Event()
        result = []

        def prompt():
            try:
                result.append(self.server.reprompt())
            except (Exception, KeyboardInterrupt):
                pass  # A closed terminal cancels the attempt.
            finally:
                ready.set()

        threading.Thread(target=prompt, daemon=True).start()
        expires = time.monotonic() + 120
        while not ready.wait(.25):
            self._check_open()
            if time.monotonic() >= expires:
                raise SessionProblem("[SIGNIN-401] The prompt expired. Start the launcher again.")
        self._check_open()
        return result.pop() if result else None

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
        loaded = False
        try:
            self._headers(200, "application/x-ndjson")
            def progress(done, total):
                self._line(done=done, total=total)

            feed = personal_feed(pending.pop(), dt.date.today(), progress, check=self._check_open,
                                 notify=lambda message: self._line(status=message),
                                 reprompt=self._wait_for_key if self.server.reprompt else None)
            self._line(feed=feed)
            loaded = True
        except _TabClosed:
            pass
        except SessionProblem as exc:
            self._line(error=str(exc))
        except garmin.SyncError:
            self._line(error="[SYNC] The connector could not finish processing the activities.")
        except Exception:
            self._line(error="[LOCAL] The connector stopped while preparing the dashboard.")
        finally:
            # Keep serving local map assets for this browser session.
            self.server.expires = time.monotonic() + (20 * 60 if loaded else 0)
            self.server.busy = False


class LocalAtlas(ThreadingHTTPServer):
    timeout = 1

    def __init__(self, key, reprompt=None):
        super().__init__(("127.0.0.1", 0), _Session)
        self.host = f"127.0.0.1:{self.server_port}"
        self.lock = threading.Lock()
        self.secret = secrets.token_urlsafe(32)
        self.key = key
        self.reprompt = reprompt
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


def _prompt_key():
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        while True:
            key = getpass.getpass("Your Garmin Personal API key (hidden): ").strip()
            if not key:
                return
            try:
                _check_key(key)
                return key
            except SessionProblem as exc:
                print(exc)
                print("Nothing was sent to Garmin. Try again or press Enter to cancel.")


def _retry_key():
    print("[SIGNIN-401] Garmin rejected sign-in. Check the key and its expiry in Garmin Connect.")
    print("Paste the complete key once more, or press Enter to cancel.")
    return _prompt_key()


def main():
    if len(sys.argv) != 1:
        raise SystemExit("Run without arguments. Enter your key at the private prompt.")
    check_package()
    print(f"Run Atlas  |  Personal session  |  Latest {RUN_LIMIT} runs")
    print("Use your own Garmin key on your computer. Input is hidden.")
    print("Only Garmin receives your key. Press Enter with no key to cancel.")
    print("Paste only the key using the terminal's Paste menu. Do not include ApiKey or quotes.")
    key = _prompt_key()
    if not key:
        return
    with LocalAtlas(key, reprompt=_retry_key) as server:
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
