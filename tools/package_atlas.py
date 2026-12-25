# SPDX-License-Identifier: MIT
"""Bundle a local Windows dashboard from a verified official Python runtime."""
import argparse
import ast
import hashlib
import io
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

BASE = Path(__file__).resolve().parents[1]
RUNTIME = "python-3.14.11-embed-amd64.zip"
SHA256 = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"
FOLDER = "Run-Atlas-Personal"
NOTES = """Run Atlas Personal   |   Windows x64

1. Extract this entire ZIP to a folder, then open Run-Atlas-Personal.cmd.
2. Use your OWN personal API key on your own computer. Type it at the
   hidden prompt and press Enter. Never share your key or put it in chat.
3. Keep the terminal open. Your browser opens a private local dashboard.
   Watch the progress bar as your latest 10 runs load. If Garmin rejects
   sign-in (SIGNIN-401), paste the full key once more in the same terminal.
4. Choose End session, close the browser tab and close the terminal.
   Keep exported spreadsheets or PDFs private. Closing the tab does
   not delete reports you chose to save.

Your key goes directly to Garmin over HTTPS. This dashboard runs on
127.0.0.1 and never publishes your runs. An internet connection to Garmin
is needed. If the browser did not open, check your default browser, close
the terminal and retry. For personal, non-commercial use only.

For help with more history contact Instagram @minuspin or Rednote 26262729828.
Never send your key, passwords or original files.

See tools/Atlas-Connector.md for scope and tools/Garmin.md for map credits.
The MIT grant only covers the listed plug-in files. The Python Software
Foundation's Windows embeddable package includes its own runtime/LICENSE.txt.
Python 3.14.11 is bundled with a local module search path for this app.
https://www.python.org/downloads/release/python-31411/
"""


def client_source():
    """Reuse shared checks without shipping the demo owner's ID or publishing code."""
    original = (BASE / "tools/garmin_sync.py").read_text("utf8")
    module = ast.parse(original)
    shared = {"SyncError", "RateLimit", "NoRedirect", "request", "authorize", "number",
              "metrics", "add_form", "valid_form_value", "validate_legacy_form",
              "validate", "compatible"}
    constants = {"BASE", "START", "RUN_TYPES", "SPORT", "SPORTS", "MAX_FILES",
                 "MAX_BYTES", "VERSION", "CACHE_VERSIONS", "FORM_PACES",
                 "FORM_MINIMUM", "FORM_METRICS"}
    keep = []
    for item in module.body:
        if isinstance(item, (ast.FunctionDef, ast.ClassDef)) and item.name in shared:
            shared.remove(item.name)
        elif isinstance(item, ast.Assign) and isinstance(item.targets[0], ast.Name) and item.targets[0].id in constants:
            constants.remove(item.targets[0].id)
        elif not isinstance(item, (ast.Import, ast.ImportFrom)):
            continue
        keep.append(ast.get_source_segment(original, item))
    if shared or constants:
        raise ValueError("Review changes in the Garmin client before packaging.")
    return "# Shared helpers from tools/garmin_sync.py\n" + "\n\n".join(keep) + "\n"


def bundle(runtime, output):
    data = runtime.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("Expected the official 64-bit Windows runtime " + RUNTIME)
    html = (BASE / "run/index.html").read_text("utf8")
    assets = set(re.findall(r'(?:src|href)="([\w.-]+\.(?:js|svg|css))', html))
    assets.update({"index.html", "coast.json", "regions.json", "hong-kong.json"})
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(io.BytesIO(data)) as python, ZipFile(output, "x", compression=ZIP_DEFLATED) as out:
        def add(name, contents):
            out.writestr(FOLDER + "/" + name, contents)
        for f in python.namelist():
            if f == "python314._pth":
                add("runtime/" + f, "python314.zip\r\n.\r\n..\\tools\r\n")
            else:
                add("runtime/" + f, python.read(f))
        for name in sorted(assets):
            add("run/" + name, (BASE / "run" / name).read_bytes())
        for name in ("atlas_personal.py", "atlas_laps.py", "garmin_geo.py", "city_grid.json",
                     "License-Atlas-Connector.txt", "Atlas-Connector.md", "Garmin.md"):
            add("tools/" + name, (BASE / "tools" / name).read_bytes())
        add("tools/garmin_sync.py", client_source())
        add("Run-Atlas-Personal.cmd", (BASE / "tools/Run-Atlas-Personal.cmd").read_text("utf8").replace("\n", "\r\n"))
        add("START-HERE.txt", NOTES.replace("\n", "\r\n"))
    print("Created", output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path, help=RUNTIME + " from python.org")
    parser.add_argument("output", type=Path, help="New ZIP file to create")
    args = parser.parse_args()
    bundle(args.runtime, args.output)
