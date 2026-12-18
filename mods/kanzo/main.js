// Kanzo board side panel for the Herdr desktop app (mods/kanzo).
//
// Prioritizes the board of the current conversation: the server marks
// `primary` = project of the card with the newest vibe comment (in practice
// the conversation that is active right now), and the panel renders that board
// first. Cards a vibe session touched in the last 120 min get '>'.
//
// Data:  ssh server 'python3 /home/notsoap/kanzo-watch.py --json'  every 30 s
// Write: status changes go through the Kanzo MCP over Caddy
//        (https://kanban.falborgbraun.dk/mcp, streamable-http, session per call)
// Actions per card: open in browser (xdg-open), spawn a Vibe agent tab on the
//        card (herdr-app do tab.new --argv vibe --task ...), move to next status.
// Project colors: the watcher sends board-exact hex per card (palette + slug hash,
// same algorithm as the kanzo SPA); status chips use the board's STATUS_COLORS.
// Cards show a one-line description snippet (TL;DR) from the watcher JSON;
// write failures surface as "write error:" under the header (never swallowed).
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, theme } from "herdr";

const BOARD_URL = "https://kanban.falborgbraun.dk";
const MCP_URL = "https://kanban.falborgbraun.dk/mcp";
const STATUS_ORDER = ["todo", "doing", "review", "done"];
const NEXT = { todo: "doing", doing: "review", review: "done", done: "todo" };

const INIT_REQ = JSON.stringify({
  jsonrpc: "2.0", id: 1, method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "board-panel", version: "1" } },
});

function updateTaskReq(ref, status) {
  return JSON.stringify({
    jsonrpc: "2.0", id: 2, method: "tools/call",
    params: { name: "update_task", arguments: { id: ref, status } },
  });
}

// One MCP session per call: initialize, read mcp-session-id, then tools/call.
function setStatusScript(ref, status) {
  return [
    "H='Content-Type: application/json'; A='Accept: application/json, text/event-stream';",
    `SID=$(curl -sS -m 10 -D - -o /dev/null -H "$H" -H "$A" -d '${INIT_REQ}' ${MCP_URL}`,
    "  | grep -i '^mcp-session-id:' | tr -d '\\r' | awk '{print $2}');",
    `curl -sS -m 10 -H "$H" -H "$A" -H "mcp-session-id: $SID" -d '${updateTaskReq(ref, status)}' ${MCP_URL}`,
    "  | grep -o '\"isError\":false' || echo STATUS-CHANGE-FAILED",
  ].join(" ");
}

export default class Kanzo extends View {
  init(_props, cx) {
    this.data = { counts: {}, cards: [], primary: null };
    this.error = null;
    this.writeError = null;
    this.filter = "";
    this.refreshedAt = "";
    this.input = InputState.new({ value: "", placeholder: "Filter title or #id" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    cx.timer.every(30000, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("ssh", ["-o", "ConnectTimeout=5", "server", "python3 /home/notsoap/kanzo-watch.py --json"]);
        this.data = JSON.parse(r.stdout || '{"counts":{},"cards":[],"primary":null}');
        this.error = null;
        this.refreshedAt = new Date().toLocaleTimeString();
      } catch (e) {
        this.error = String((e && e.message) || e);
      }
      cx.notify();
    });
  }

  setStatus(cx, card, status) {
    this.writeError = null;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("bash", ["-c", setStatusScript(card.ref, status)]);
        const out = (r.stdout || "").trim();
        if (!out.includes('"isError":false')) {
          this.writeError = card.ref + " -> " + status + " failed: " + (out.slice(0, 160) || "no MCP confirmation");
        }
      } catch (e) {
        this.writeError = card.ref + " -> " + status + " failed: " + String((e && e.message) || e).slice(0, 160);
      }
      this.refresh(cx);
      cx.notify();
    });
  }

  spawnAgent(card) {
    exec("herdr-app", ["do", "tab.new", "--argv", "vibe",
      "--task", `Work on ${card.ref}: ${card.title} (${card.url})`]);
  }

  openUrl(card) { exec("xdg-open", [card.url]); }

  render(cx) {
    const t = theme();
    const q = this.filter.trim().toLowerCase();
    const cards = this.data.cards.filter((c) =>
      !q || c.ref.toLowerCase().includes(q) || c.title.toLowerCase().includes(q));
    const primary = this.data.primary;
    const prim = cards.filter((c) => c.project === primary);
    const others = cards.filter((c) => c.project !== primary);
    const primGroups = {};
    for (const c of prim) (primGroups[c.status] ??= []).push(c);
    const otherProjects = {};
    for (const c of others) (otherProjects[c.project] ??= []).push(c);

    const btn = (id, label, action) =>
      h_flex().id(id).h(22).px(8).items_center().rounded(6).text_size(11)
        .bg(t.background).border_1().border_color(t.border).text_color(t.muted).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((e, cx) => action(e, cx)).child(label);

    // Board-exact status colors (STATUS_COLORS in the kanzo SPA, indexed by status step)
    const STATUS_HEX = { todo: "#8a8a83", doing: "#3b82f6", review: "#e8a317", done: "#2f9e44" };
    const statusColor = (s) => STATUS_HEX[s] ?? "#8a8a83";

    // One card per task: boxed, fixed top line (marker/ref/status/age/buttons
    // right-aligned), title wraps underneath so buttons are never pushed out.
    const card = (c) =>
      v_flex().id("kc-" + c.ref).w_full().p(8).gap(4).rounded(8)
        .border_1().border_color(c.color ?? t.border).bg(t.raised)
        .child(h_flex().items_center().gap(6)
          .child(div().min_w(14).flex_none().text_color(c.touched ? t.accent : t.dim).child(c.touched ? ">" : ""))
          .child(div().min_w(92).flex_none().text_color(c.color ?? t.muted).text_size(12).child(c.ref))
          .child(h_flex().h(18).px(6).items_center().rounded(4).bg(t.background)
            .border_1().border_color(t.border).text_size(10.5)
            .text_color(statusColor(c.status)).child(c.status))
          .child(div().min_w(36).flex_none().text_color(t.dim).text_size(11).child(c.ago))
          .child(div().flex_1())
          .child(btn("open-" + c.ref, "open", () => this.openUrl(c)))
          .child(btn("play-" + c.ref, "▶", () => this.spawnAgent(c)))
          .child(btn("st-" + c.ref, "→ " + (NEXT[c.status] ?? "doing"), (_e, cx) => this.setStatus(cx, c, NEXT[c.status] ?? "doing"))))
        .child(div().text_color(t.foreground).text_size(12).child(c.title))
        .when(c.snippet, (el) => el.child(div().text_color(t.muted).text_size(11).child(c.snippet)));

    // Board separation header: colored bar + larger project-colored text (board-exact color)
    const boardHead = (first, label) =>
      h_flex().items_center().gap(6).pt(12).pb(4)
        .child(div().w(4).h(16).flex_none().rounded(2).bg(first.color ?? t.dim))
        .child(div().text_size(13).text_color(first.color ?? t.foreground).child(label));

    const c = this.data.counts;
    return v_flex().size_full().bg(t.surface).p(10).gap(6).text_size(13)
      .child(h_flex().items_center().gap(10)
        .child(div().flex_1().text_size(12).text_color(t.muted)
          .child(`board: ${primary ?? "?"} (auto) · todo ${c.todo ?? 0} · doing ${c.doing ?? 0} · review ${c.review ?? 0} · total ${cards.length}`))
        .child(div().text_size(11).text_color(t.dim).child(this.refreshedAt)))
      .child(Input.new(this.input).h(30).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_color(t.foreground).text_size(12))
      .when(this.error, (el) => el.child(div().text_size(11).text_color(t.dim).child("ssh error: " + this.error)))
      .when(this.writeError, (el) => el.child(div().text_size(11).text_color(t.accent).child("write error: " + this.writeError)))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().gap(6)
        .child(prim.length ? boardHead(prim[0], `THIS BOARD — ${prim[0].project_name ?? primary} · ${prim.length}`) : div())
        .children(STATUS_ORDER.filter((s) => primGroups[s]?.length).map((s) =>
          v_flex().gap(6)
            .child(div().pl(6).pb(1).text_size(11).text_color(statusColor(s)).child(s.toUpperCase() + " (" + primGroups[s].length + ")"))
            .children(primGroups[s].map(card))))
        .children(Object.keys(otherProjects).sort().map((p) =>
          v_flex().gap(6)
            .child(boardHead(otherProjects[p][0], `${otherProjects[p][0].project_name ?? p} · ${otherProjects[p].length}`))
            .children(otherProjects[p].map(card)))))
      .child(div().pt(8).text_size(11).text_color(t.dim)
        .child("> = touched by a vibe session (120 min) · refresh 30 s · " + (this.data.board ?? BOARD_URL)));
  }
}
