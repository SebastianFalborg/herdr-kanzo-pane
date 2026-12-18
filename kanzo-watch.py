#!/usr/bin/env python3
"""Live Kanzo board watcher for a Herdr sidebar pane.

Reads the board read-only from /srv/appdata/kanzo/kanzo.db and refreshes every
20 s. Cards that received a comment from this agent (author LIKE 'vibe%') in the
last 2 hours are marked with '>' — those are the cards relevant to the current
conversation. Everything else open is listed by recency.

Board URL: https://kanban.falborgbraun.dk/#<project-slug>/<task-id>
Run inside a Herdr pane:  herdr pane run <pane> /home/notsoap/kanzo-watch.py
Stop with Ctrl+C.
"""

import datetime as dt
import json
import os
import sqlite3
import sys
import time

DB = "file:/srv/appdata/kanzo/kanzo.db?mode=ro"
BOARD = "https://kanban.falborgbraun.dk"
REFRESH_S = 20
RECENT_MIN = 120
LIMIT = 30
WIDTH = 100

QUERY = """
SELECT t.id, p.slug, t.title, t.description, t.status, t.updated_at,
       (SELECT MAX(c.created_at) FROM comments c
         WHERE c.task_id = t.id AND c.author LIKE 'vibe%') AS last_vibe_comment,
       (SELECT c.author FROM comments c WHERE c.task_id = t.id
         ORDER BY c.created_at DESC LIMIT 1) AS last_author
FROM tasks t JOIN projects p ON p.id = t.project_id
WHERE t.status NOT IN ('done') AND t.human = 0
ORDER BY t.updated_at DESC
LIMIT ?
"""


def ago(iso):
    try:
        t = dt.datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except Exception:
        return "?"
    s = int((dt.datetime.now(dt.timezone.utc) - t).total_seconds())
    if s < 60:
        return f"{s}s"
    if s < 3600:
        return f"{s // 60}m"
    if s < 86400:
        return f"{s // 3600}h"
    return f"{s // 86400}d"


def snippet_of(desc):
    """One-line summary for the pane: the TL;DR line, else the first text line."""
    if not desc:
        return ""
    lines = [ln.strip() for ln in desc.splitlines()]
    for i, ln in enumerate(lines):
        if ln.lower().startswith("## tl;dr") and i + 1 < len(lines):
            return lines[i + 1][:140]
    for ln in lines:
        if ln and not ln.startswith("#"):
            return ln[:140]
    return ""


def snapshot(limit=LIMIT):
    db = sqlite3.connect(DB, uri=True)
    cutoff = dt.datetime.now(dt.timezone.utc) - dt.timedelta(minutes=RECENT_MIN)
    cutoff_iso = cutoff.strftime("%Y-%m-%dT%H:%M:%SZ")
    rows = db.execute(QUERY, (limit,)).fetchall()
    db.close()
    return rows, cutoff_iso


def snapshot_json():
    rows, cutoff = snapshot(limit=500)
    cards = []
    counts = {}
    newest_vibe = None  # (created_at, slug) of the most recent vibe comment
    for tid, slug, title, desc, status, updated, last_vibe, last_author in rows:
        counts[status] = counts.get(status, 0) + 1
        if last_vibe and (newest_vibe is None or last_vibe > newest_vibe[0]):
            newest_vibe = (last_vibe, slug)
        cards.append({
            "ref": f"{slug}#{tid}",
            "project": slug,
            "url": f"{BOARD}/#{slug}/{tid}",
            "title": title.replace("\n", " ")[:160],
            "snippet": snippet_of(desc),
            "status": status,
            "ago": ago(updated),
            "touched": bool(last_vibe and last_vibe >= cutoff),
            "last_author": last_author or "",
        })
    # The "current conversation's board": the project of the card with the
    # newest vibe-authored comment. Falls back to the most recently updated card.
    primary = newest_vibe[1] if newest_vibe else (cards[0]["project"] if cards else None)
    cards.sort(key=lambda c: (c["project"] != primary, not c["touched"], c["ago"] == ""))
    return {"board": BOARD, "primary": primary, "counts": counts, "cards": cards}


def render():
    rows, cutoff = snapshot()
    lines = []
    lines.append(f"KANZO board — {BOARD}   (refresh {REFRESH_S}s, Ctrl+C to stop)")
    lines.append(f"'>' = touched by this agent in the last {RECENT_MIN} min")
    lines.append("")
    for tid, slug, title, _desc, status, updated, last_vibe, _last_author in rows:
        mark = ">" if last_vibe and last_vibe >= cutoff else " "
        ref = f"{slug}#{tid}"
        title = title.replace("\n", " ")
        if len(title) > WIDTH - 30:
            title = title[: WIDTH - 33] + "..."
        lines.append(f"{mark} {ref:<12} {status:<7} {ago(updated):>5}  {title}")
    if not rows:
        lines.append("(no open tasks)")
    return "\n".join(lines)


def main():
    if "--json" in sys.argv:
        print(json.dumps(snapshot_json(), ensure_ascii=False))
        return
    while True:
        os.system("clear")
        print(render())
        print()
        print(f"updated {dt.datetime.now().strftime('%H:%M:%S')} — open tasks by recency")
        time.sleep(REFRESH_S)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
