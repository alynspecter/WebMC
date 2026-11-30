"""FPS and load-time summary of a bridge capture (telemetry + packet timing).
Usage: python -I tools/live/fpsreport.py capture.jsonl [more.jsonl ...]
"""
import json, sys, statistics as st

def pct(v, p):
    v = sorted(v)
    return v[min(len(v) - 1, int(len(v) * p))] if v else None

for path in sys.argv[1:]:
    fps = []
    first = {}
    conn_start = None
    with open(path, encoding="utf8") as f:
        for line in f:
            if '"dir":"client"' in line:
                d = json.loads(line)
                if d["name"] == "fps":
                    fps.append((d["t"], d["data"]))
                continue
            # Cheap prefilter for the few packet names that mark loading milestones.
            for key in ('"name":"login"', '"name":"level_chunk_with_light"', '"name":"player_position"', '"name":"player_loaded"', '"name":"hello"'):
                if key in line:
                    d = json.loads(line)
                    if d["name"] not in first:
                        first[d["name"]] = d["t"]
                    break
            if conn_start is None and '"t":' in line:
                conn_start = json.loads(line)["t"]
    play = [(t, d) for t, d in fps if d.get("quads", 0) > 0]
    print(f"== {path.split('/')[-1]}: {len(play)} s of play")
    if not play:
        continue
    v = [d["fps"] for _, d in play]
    print(f"fps: median {pct(v,.5)}  p10 {pct(v,.1)}  p1 {pct(v,.01)}  min {min(v)}  seconds under 50: {sum(x<50 for x in v)} ({100*sum(x<50 for x in v)/len(v):.0f}%)  under 30: {sum(x<30 for x in v)}")
    ms = [d["avgFrameMs"] for _, d in play]
    print(f"frame code (ms/frame): median {pct(ms,.5)}  p90 {pct(ms,.9)}   worst frame per second: median {pct([d['maxFrameMs'] for _,d in play],.5)}  p90 {pct([d['maxFrameMs'] for _,d in play],.9)}")
    print(f"longest gap between frames per second: median {pct([d['maxGapMs'] for _,d in play],.5)} ms  p90 {pct([d['maxGapMs'] for _,d in play],.9)} ms  spikes(>80ms) total {sum(d['spikes'] for _,d in play)}")
    def group(name, rows):
        if not rows:
            return
        parts = {}
        for _, d in rows:
            for k, x in (d.get("avgParts") or {}).items():
                parts[k] = parts.get(k, 0) + x
        parts = {k: round(x / len(rows), 2) for k, x in parts.items()}
        print(f"  {name:<22} {len(rows):>4} s  fps median {pct([d['fps'] for _,d in rows],.5):>3} p10 {pct([d['fps'] for _,d in rows],.1):>3}  draws {round(st.mean(d['drawCalls'] for _,d in rows))}  quads {round(st.mean(d['quads'] for _,d in rows)/1000)}k  parts {parts}")
    print("by situation:")
    group("idle world", [r for r in play if r[1]["meshQueue"] == 0 and r[1]["chunksReceived"] == 0])
    group("chunks streaming in", [r for r in play if r[1]["chunksReceived"] > 0])
    group("heavy load (queue>1000)", [r for r in play if r[1]["meshQueue"] > 1000])
    group("many block updates", [r for r in play if r[1]["blockUpdates"] > 100])
    # Load times.
    t0 = first.get("hello", conn_start)
    def at(n):
        return (first[n] - t0) / 1000 if n in first and t0 is not None else None
    print("load times (from login start):")
    for n, label in (("login", "joined (Login packet)"), ("level_chunk_with_light", "first chunk"), ("player_position", "spawn position"), ("player_loaded", "loading screen gone (Player Loaded)")):
        x = at(n)
        print(f"  {label:<38} {x:.1f} s" if x is not None else f"  {label:<38} -")
    # First second after spawn where the mesh queue was empty: world fully drawn.
    if "player_loaded" in first:
        done = next((t for t, d in fps if t > first["player_loaded"] and d["meshQueue"] == 0 and d["meshInFlight"] == 0 and d.get("sections", 0) > 0), None)
        if done:
            print(f"  {'all visible terrain meshed':<38} {(done - t0)/1000:.1f} s")
    # Streaming: chunks per second while moving.
    cs = [d["chunksReceived"] for _, d in play if d["chunksReceived"] > 0]
    if cs:
        print(f"chunk streaming: {sum(cs)} chunks in {len(cs)} s with traffic, median {pct(cs,.5)}/s, peak {max(cs)}/s; mesh queue peak {max(d['meshQueue'] for _,d in play)}")
        # How long the mesh queue took to drain after each burst.
        drains, start = [], None
        for t, d in play:
            if d["meshQueue"] > 200 and start is None:
                start = t
            elif d["meshQueue"] == 0 and start is not None:
                drains.append((t - start) / 1000)
                start = None
        if drains:
            print(f"mesh queue bursts (>200 queued) drained in: median {pct(drains,.5):.1f} s, max {max(drains):.1f} s over {len(drains)} bursts")
    print()
