"""Snapshot Wikipedia pages at a pinned revision as plain text, so citations can be verified offline (verbatim quote check).
Text is CC BY-SA 4.0 (Wikipedia contributors). Run: python3 -I fetch_wikipedia.py"""
import json, re, urllib.request, urllib.parse, html, datetime, time
from html.parser import HTMLParser
API = "https://en.wikipedia.org/w/api.php"
UA = {"User-Agent": "opening-trainer-snapshot/1.0 (personal non-commercial project)"}
def api(**p):
    p["format"] = "json"
    with urllib.request.urlopen(urllib.request.Request(API + "?" + urllib.parse.urlencode(p), headers=UA), timeout=30) as r:
        return json.load(r)
class T(HTMLParser):
    def __init__(s): super().__init__(); s.o=[]; s.skip=0
    def handle_starttag(s,t,a):
        if t in ("style","script","sup","table"): s.skip+=1
        if t in ("p","li","h2","h3","h4","br","div"): s.o.append("\n")
    def handle_endtag(s,t):
        if t in ("style","script","sup","table") and s.skip: s.skip-=1
        if t in ("p","li"): s.o.append("\n")
    def handle_data(s,d):
        if not s.skip: s.o.append(d)
PAGES = ["Vienna Game","King's Indian Defence","Caro–Kann Defence","Glossary of chess","Fianchetto","Pawn storm","Alapin Variation","French Defence","Scandinavian Defense"]
out = []
for title in PAGES:
    rev = api(action="query", titles=title, prop="revisions", rvprop="ids", redirects=1)
    page = next(iter(rev["query"]["pages"].values()))
    if "revisions" not in page: print("missing", title); continue
    revid = page["revisions"][0]["revid"]; real = page["title"]
    d = api(action="parse", oldid=revid, prop="text", disableeditsection=1)
    t = T(); t.feed(d["parse"]["text"]["*"])
    text = re.sub(r"\n\s*\n+", "\n\n", html.unescape("".join(t.o))).strip()
    fn = re.sub(r"[^A-Za-z0-9]+", "_", real).strip("_") + ".txt"
    open(fn, "w").write(text)
    out.append({"title": real, "revid": revid, "permalink": f"https://en.wikipedia.org/w/index.php?title={urllib.parse.quote(real.replace(' ','_'))}&oldid={revid}", "file": fn, "accessed": datetime.date.today().isoformat(), "chars": len(text), "licence": "CC BY-SA 4.0, Wikipedia contributors"})
    time.sleep(1)
json.dump(out, open("wikipedia-index.json", "w"), indent=1, ensure_ascii=False)
print(json.dumps(out, indent=1, ensure_ascii=False))
