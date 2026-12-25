"""One-off snapshot of the Lichess Opening Explorer (masters database) for the Vienna and King's Indian trees.
Public endpoint, no token. Throttled to ~1 request/second. Output: masters-vienna.json, masters-kid.json, masters-caro-kann.json (the Caro-Kann tree, from 1.e4 c6, ply 16, min 300 games, 12% share, was fetched 2026-12-25 with the same code and the parameter list changed to that single entry)."""
import json, time, urllib.request, sys, datetime
BASE = "https://explorer.lichess.ovh/masters?play="
def get(play):
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(BASE + ",".join(play), headers={"User-Agent": "opening-trainer-snapshot"}), timeout=30) as r:
                time.sleep(1.1); return json.load(r)
        except Exception as e:
            time.sleep(5 * (attempt + 1))
    return None
def walk(play, max_ply, out, MIN_GAMES, MIN_SHARE):
    d = get(play)
    if d is None: raise SystemExit("fetch failed after retries (rate limited?) at " + ",".join(play))
    tot = d["white"] + d["draws"] + d["black"]
    moves = [{"uci": m["uci"], "san": m["san"], "white": m["white"], "draws": m["draws"], "black": m["black"]} for m in d["moves"]]
    out.append({"play": list(play), "total": tot, "opening": (d.get("opening") or {}).get("name"), "moves": moves})
    if len(play) >= max_ply: return
    for m in moves:
        g = m["white"] + m["draws"] + m["black"]
        if g >= MIN_GAMES and tot and g / tot >= MIN_SHARE:
            walk(play + [m["uci"]], max_ply, out, MIN_GAMES, MIN_SHARE)
# Parameters match the committed snapshots (the Vienna tree is deeper and wider than the King's Indian tree).
for name, start, max_ply, mg, ms in [("vienna", ["e2e4","e7e5","b1c3"], 18, 100, 0.08), ("kid", ["d2d4","g8f6","c2c4","g7g6"], 16, 300, 0.12)]:
    nodes = []; walk(start, max_ply, nodes, mg, ms)
    json.dump({"source": "https://explorer.lichess.ovh/masters", "database": "masters", "licence": "see SOURCE.json", "fetched": datetime.date.today().isoformat(), "start": start, "min_games": mg, "min_share": ms, "max_ply": max_ply, "nodes": nodes}, open(f"masters-{name}.json", "w"))
    print(name, len(nodes), "positions", file=sys.stderr)
