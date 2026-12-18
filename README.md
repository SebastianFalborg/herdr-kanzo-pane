# kanzo-herdr-pane

Live Kanzo board as a sidebar pane in the [herdr](https://github.com/) app (the pane UI for Mistral Vibe sessions).

Two herdr-app **mods** (not forks) plus a layout, fed by a small JSON watcher script that runs on the Kanzo server.

## Layout

```
kanzo-watch.py            # runs ON THE SERVER (has the board sqlite); prints board JSON, --json for the pane
mods/kanzo/               # sidebar board panel (counts, filter, per-status sections, boxed cards v4, per-card buttons)
mods/tabs-kanzo/         # tab-bar mod that adds a "kanzo" tab button
layouts/kanzo.json        # layout wiring the panel into the sidebar
```

## Install

1. On the machine running herdr-app, copy the mods and layout into place:
   ```
   cp -r mods/kanzo mods/tabs-kanzo ~/.config/herdr-app/mods/
   cp layouts/kanzo.json ~/.config/herdr-app/layouts/
   ```
2. Select the **kanzo** layout in herdr-app (or restart herdr-app).
3. The panel polls `ssh -o ConnectTimeout=5 server "python3 /home/notsoap/kanzo-watch.py --json"` every 30 s, so the machine needs:
   - an ssh alias `Host server` → the Kanzo server (Tailscale IP), user that can read `/srv/appdata/kanzo/kanzo.db`, key auth
   - `kanzo-watch.py` present on the server (it reads `/srv/appdata/kanzo/kanzo.db` read-only)

## Data flow

```
kanzo.db (server, /srv/appdata/kanzo) --ro--> kanzo-watch.py --json --ssh--> herdr-app mod --> sidebar pane
```

Board URL shown in cards: `https://kanban.falborgbraun.dk/#<project>/<id>` (tailnet-only in the home setup; the pane itself needs no auth — the board data comes over your own ssh).

## Notes

- `gpui-kit.d.ts` inside each mod dir is a snapshot of herdr-app's own type definitions, copied for editor support; herdr-app uses its own at runtime.
- The pane marks cards with `>` when this agent (`vibe%` comment author) touched them in the last 120 min, and puts the "primary" board (newest vibe comment) first.
- Public repo on purpose: no secrets in here — only hostnames and code. Board data never leaves your tailnet/ssh.
- Cards show a one-line description snippet (the card's TL;DR line, from the watcher's `snippet` field); status-write failures surface as `write error:` under the pane header instead of being swallowed.
