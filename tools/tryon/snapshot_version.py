#!/usr/bin/env python3
"""Freeze an old version of the 3D try-on page so admins can compare it at /yolo-admin-3d-<id>.

  python3 tools/tryon/snapshot_version.py <git-commit> <id> "<label>"

Copies that commit's try-on page, its browser scripts and styles (and its 3D models, unless they are the same as
today's) into assets/3d-versions/<id>/, points every /assets/js, /assets/css, /assets/models and /lib path at the
copy, and writes yolo-admin-3d-<id>.html. The page only shows itself to a signed-in admin (yolo-admin-gate.js).
Needs enough git history to reach the commit (git fetch --depth=400 origin main).
"""
import re, subprocess, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
commit, vid, label = sys.argv[1], sys.argv[2], sys.argv[3]
assert re.fullmatch(r"[a-z0-9-]+", vid), "id: lowercase letters, digits and dashes"
DEST = ROOT / "assets" / "3d-versions" / vid
BASE = f"/assets/3d-versions/{vid}"


def git(*a, binary=False):
    out = subprocess.run(["git", "-C", str(ROOT), *a], capture_output=True, check=True).stdout
    return out if binary else out.decode()


def tree(path):
    try: return git("rev-parse", f"{commit}:{path}").strip()
    except subprocess.CalledProcessError: return None


def files_under(path):
    out = git("ls-tree", "-r", "--name-only", commit, "--", path)
    return [l for l in out.splitlines() if l]


same_models = tree("assets/models") == git("rev-parse", "HEAD:assets/models").strip()
dirs = ["assets/js", "assets/css"] + ([] if same_models else ["assets/models"])
want = set(f for d in dirs for f in files_under(d))

# lib files the browser loads: follow "/lib/x.js" references and relative imports inside lib
REF = re.compile(r"""/lib/([\w./-]+?\.js)""")
REL = re.compile(r"""(?:from\s*|import\s*\(\s*)["'](\.{1,2}/[\w./-]+?\.js)""")
page = git("show", f"{commit}:try-on.html")
todo = set("lib/" + m for m in REF.findall(page))
for f in list(want):
    if f.endswith(".js"): todo |= set("lib/" + m for m in REF.findall(git("show", f"{commit}:{f}")))
while todo:
    f = todo.pop()
    if f in want: continue
    try: src = git("show", f"{commit}:{f}")
    except subprocess.CalledProcessError: continue
    want.add(f)
    for rel in REL.findall(src):
        todo.add(str(pathlib.PurePosixPath(f).parent.joinpath(rel)).replace("lib/./", "lib/"))
    todo |= set("lib/" + m for m in REF.findall(src))

prefixes = "js|css" + ("" if same_models else "|models")
PATH = re.compile(rf"""(?<![\w.-])/(assets/(?:{prefixes})/|lib/)""")
retarget = lambda s: PATH.sub(lambda m: f"{BASE}/{m.group(1)}", s)

for f in sorted(want):
    data = git("show", f"{commit}:{f}", binary=True)
    out = DEST / f
    out.parent.mkdir(parents=True, exist_ok=True)
    if f.endswith((".js", ".css", ".json", ".html")): data = retarget(data.decode()).encode()
    out.write_bytes(data)

date = git("log", "-1", "--format=%ad", "--date=format:%d %b %Y", commit).strip()
html = retarget(page)
html = html.replace("<head>", '<head>\n  <meta name="robots" content="noindex, nofollow">\n  <script src="/assets/js/yolo-admin-gate.js"></script>', 1)
html = re.sub(r"<title>.*?</title>", f"<title>3D preview: {label} — YOLO admin</title>", html, count=1, flags=re.S)
html = html.replace("<main>", f'<main>\n    <p class="adm3d-banner">Admin preview · {label} · {date} · not shown to customers</p>', 1)
html = html.replace("</head>", "  <style>.adm3d-banner{margin:0;padding:10px 20px;background:#111;color:#fff;font:600 13px/1.4 Inter,system-ui,sans-serif;text-align:center}</style>\n</head>", 1)
(ROOT / f"yolo-admin-3d-{vid}.html").write_text(html)
print(f"{vid}: {len(want)} files, models {'shared with today' if same_models else 'copied'}, {date}")
