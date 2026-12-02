// The Teams view's sidebar (beside the active terminal), Slack style: Needs you
// and Working at the top, then Teams (one row per team: its orchestrator, with
// its lanes folded under it), then each solo space as a section with its agents
// listed like direct messages. A click puts that terminal on screen
// (agent.focus). The model is lib/sidebar.js; teams come from deck.* terminal
// labels and their asks from the orchestrator's deck.asks command (`race
// queue`), read every 30 s.
//
// ⌘K (deck.sidebar, views/bar.js) gives it the keyboard, and again takes it back: Neovim keys from
// lib/sidebarkeys.js move a cursor over the lines, with relative numbers in a
// gutter (5j, gg, G, ]n, za, / ...). Enter opens; esc gives the keyboard back.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { spaces, terminals, focused, run, exec, notify, setAgentOrder, shared, setShared, window } from "herdr";
import { shownChild } from "../lib/views.js";
import { VIEW_KEY, MACHINES_KEY } from "../data.js";
import { buildSidebar, parseQueue, agentOrder, needsList, needsCount, nextAfter, sameTerminal, machineStats, filterByMachine, projectGroups, NAV_KEY, FOCUS_ASK_KEY, qualifyTerminal } from "../lib/sidebar.js";
import { vimKey, initialVim, pending, gutter } from "../lib/sidebarkeys.js";
import { repoColor } from "../lib/board.js";
import { registerFocus } from "./focus.js";
import { tokens, SANS, MONO } from "./ui.js";
import { dropPlan, labelArgs } from "../lib/sidebar.js";

const ASK_MS = 30_000;
const ASK_TIMEOUT = 20_000;
const FOLDS = "deck.sidebar.folds";
const MACHINE = "deck.sidebar.machine";
// A braille spinner on every working row, stepped while something works.
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const TICK_MS = 150;
// Lines ctrl-d / ctrl-u move by twice (half a page).
const PAGE = 20;
// Space/tab selection may move the keyboard: take it back a beat later (peek).
const REFOCUS_MS = 60;
const icon = (name) => svg(`mods/deck/icons/${name}.svg`);

function loadFolds() {
  try {
    const v = JSON.parse(localStorage.getItem(FOLDS) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const focusTerminal = (address) => address && run("agent.focus", { terminal: address });

// Drag state, as on the board (views/board.js): a press on a row that can move
// (a solo space, an agent, a lane, a team's orchestrator) arms it; it becomes a
// drag once the pointer moves DRAG_PX, so a plain click still opens the row.
// `over` is the drop target under the pointer ({ kind: "team", slug } or
// { kind: "spaces" }), `x`/`y` the pointer in the sidebar, `moved` stops the
// click that ends a drag. Leaving the sidebar cancels.
const DRAG_PX = 5;
const dnd = { press: null, drag: null, x: 0, y: 0, over: null, onLine: false, moved: false };
const endDrag = () => Object.assign(dnd, { press: null, drag: null, over: null });
const sameDrag = (a, b) => Boolean(a && b) && a.kind === b.kind && (a.address ?? a.id) === (b.address ?? b.id);
const dropKey = (t) => (t ? (t.kind === "team" ? "team:" + t.slug : t.kind) : null);

export default class SidebarView extends View {
  init(_p, cx) {
    this.asks = {}; // team slug -> parseQueue(...)
    this.tried = new Set(); // team slugs whose queue we have tried to read
    this.asking = false;
    this.folds = loadFolds(); // key -> open (true) / folded (false)
    this.order = "";
    this.frame = 0;
    this.spinning = false; // a working row is drawn: the tick steps the spinner
    this.handle = cx.focus_handle();
    registerFocus("deck-teams-sidebar", this.handle);
    this.scroll = ScrollHandle.new();
    this.vim = initialVim();
    this.lines = []; // what the cursor moves over, as last drawn
    this.searching = false; // typing after "/"
    this.query = "";
    this.lastTerminal = null; // the terminal esc gives the keyboard back to
    this.hadFocus = false;
    // A ⌘K that opened Teams may have been asked a moment before this copy existed: honour it.
    const ask = shared(FOCUS_ASK_KEY) ?? null;
    this.seenAsk = typeof ask === "number" && Date.now() - ask < 1500 ? null : ask;
    this.ctrlW = false; // Ctrl-w pressed: the next h / l is a window move
    // The machine the sidebar shows (null: this computer), or undefined for all of them.
    try {
      const saved = JSON.parse(localStorage.getItem(MACHINE) ?? "null");
      this.machine = saved && "m" in saved ? saved.m : undefined;
    } catch {
      this.machine = undefined;
    }
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    cx.timer.after(0, (cx) => this.readAsks(cx));
    cx.timer.every(ASK_MS, (cx) => this.readAsks(cx));
  }

  /** Steps the spinner, takes the keyboard when ⌘K asked for it, and redraws when focus comes or goes. */
  tick(cx) {
    let redraw = false;
    const ask = shared(FOCUS_ASK_KEY) ?? null;
    if (ask !== this.seenAsk) {
      this.seenAsk = ask;
      // ⌘K toggles: with the keyboard here, give it back to the terminal.
      if (this.focusedHere()) {
        this.leave();
      } else {
        // Start where the gutter counted from: the conversation on screen.
        if (this.selectedLine != null) this.vim = { ...this.vim, cursor: this.selectedLine, count: "", prefix: "" };
        try {
          this.handle.focus();
        } catch {
          // closed meanwhile
        }
      }
      redraw = true;
    }
    const has = this.focusedHere();
    if (has !== this.hadFocus) {
      this.hadFocus = has;
      redraw = true;
    }
    if (this.spinning) {
      this.frame = (this.frame + 1) % SPIN.length;
      redraw = true;
    }
    if (redraw) cx.notify();
    // A team that showed up after the first read (terminals load a beat after a
    // reload) gets its queue now instead of at the next 30 s read.
    if (!this.asking && this.unreadTeams()) this.readAsks(cx);
  }

  /** Whether a team with an ask command has had no read tried yet (checked at most once a second). */
  unreadTeams() {
    const now = Date.now();
    if (now - (this.unreadAt ?? 0) < 1000) return false;
    this.unreadAt = now;
    return this.model().teams.some((t) => t.askCmd && t.orchestrator && !this.tried.has(t.slug));
  }

  focusedHere() {
    try {
      return Boolean(this.handle.is_focused());
    } catch {
      return false;
    }
  }

  model() {
    return buildSidebar({ spaces: spaces(), terminals: terminals(), asks: this.asks });
  }

  /** Each team's ask queue, from its orchestrator's machine. One pass at a time. */
  readAsks(cx) {
    if (this.asking) return;
    const teams = this.model().teams.filter((t) => t.askCmd && t.orchestrator);
    if (!teams.length) return;
    this.asking = true;
    cx.spawn(async (cx) => {
      for (const t of teams) {
        this.tried.add(t.slug);
        try {
          // ~/.local/bin is where `race` lives on both machines; a non-login sh may not have it.
          const r = await exec("sh", ["-c", `PATH="$HOME/.local/bin:$PATH"; ${t.askCmd}`], { on: t.orchestrator.machine, timeout: ASK_TIMEOUT });
          if (r.code === 0) this.asks[t.slug] = parseQueue(r.stdout);
        } catch {
          // the machine is away: keep the last queue we read
        }
      }
      this.asking = false;
      cx.notify();
    });
  }

  /** Shows one machine (or all: undefined); the same one again shows all. */
  pickMachine(m, cx) {
    this.setMachine(this.machine === m ? undefined : m, cx);
  }

  setMachine(m, cx) {
    this.machine = m;
    try {
      localStorage.setItem(MACHINE, JSON.stringify(this.machine === undefined ? null : { m: this.machine }));
    } catch {
      // not saved: the filter still applies until restart
    }
    cx.notify();
  }

  isOpen(key, def) {
    return this.folds[key] ?? def;
  }

  /** Opens (true), closes (false) or flips (null) a fold. */
  setFold(key, open, cx) {
    const def = key.startsWith("lanes:") ? false : true;
    this.folds[key] = open == null ? !this.isOpen(key, def) : open;
    this.saveFolds();
    cx.notify();
  }

  toggle(key, def, cx) {
    this.folds[key] = !this.isOpen(key, def);
    this.saveFolds();
    cx.notify();
  }

  saveFolds() {
    try {
      localStorage.setItem(FOLDS, JSON.stringify(this.folds));
    } catch {
      // not saved: the fold still applies until restart
    }
  }

  // ---------- keys ----------

  onKey(e, cx) {
    if (!this.focusedHere()) return;
    const m = e?.modifiers ?? {};
    // ⌘ and ⌥ chords are the app's (⌥⌘2, ⌥↓…): let them through.
    if (m.platform || m.alt) return;
    const key = String(e?.key ?? "");
    // Ctrl-w l: back to the terminal, as from a Vim file tree (Ctrl-w h stays: nothing is left of here).
    if (this.ctrlW) {
      this.ctrlW = false;
      if (key === "l" || key === "right") this.leave();
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (m.control && key === "w") {
      this.ctrlW = true;
      cx.stop_propagation();
      return;
    }
    if (this.searching) {
      if (key === "escape") {
        this.searching = false;
        this.query = "";
      } else if (key === "enter") {
        this.searching = false;
      } else if (key === "backspace") {
        this.query = this.query.slice(0, -1);
      } else if (e?.key_char && [...e.key_char].length === 1 && !m.control) {
        this.query += e.key_char;
        this.vim = { ...this.vim, cursor: 0 };
      }
      cx.stop_propagation();
      cx.notify();
      return;
    }
    // Esc with a search applied clears it first, like :noh.
    if (key === "escape" && this.query) {
      this.query = "";
      cx.stop_propagation();
      cx.notify();
      return;
    }
    const r = vimKey(this.vim, { key, shift: Boolean(m.shift), ctrl: Boolean(m.control) }, this.lines, PAGE);
    this.vim = r.state;
    if (r.action) this.act(r.action, cx);
    this.scroll.scroll_to_item(this.vim.cursor);
    cx.stop_propagation();
    cx.notify();
  }

  act(a, cx) {
    const line = this.lines[a.index ?? this.vim.cursor];
    switch (a.type) {
      case "open":
        line?.open?.(cx);
        return;
      case "preview":
        if (line?.space) run("space.select", { id: line.space });
        if (line?.tab) run("tab.select", { id: line.tab });
        cx.timer.after(REFOCUS_MS, () => {
          try {
            this.handle.focus();
          } catch {
            // closed meanwhile
          }
        });
        return;
      case "fold":
        this.setFold(a.key, a.open, cx);
        return;
      case "foldAll":
        for (const l of this.lines) if (l.fold) this.folds[l.fold] = a.open;
        for (const key of Object.keys(this.folds)) this.folds[key] = a.open;
        this.saveFolds();
        return;
      case "search":
        this.searching = true;
        this.query = "";
        return;
      case "machine": {
        // The chips in order: All, this computer, then the others. 2m picks the second; m alone cycles.
        const keys = this.machineKeys ?? [undefined];
        if (a.n) {
          if (a.n <= keys.length) this.setMachine(keys[a.n - 1], cx);
        } else {
          const i = keys.findIndex((x) => x === this.machine);
          this.setMachine(keys[(i + 1) % keys.length], cx);
        }
        return;
      }
      case "leave":
        this.leave();
        return;
    }
  }

  /** Gives the keyboard back to the terminal it came from (else the line under the cursor, else the first conversation). */
  leave() {
    const target = this.lastTerminal ?? this.lines[this.vim.cursor]?.address ?? this.lines.find((l) => l.address)?.address ?? null;
    if (target) focusTerminal(target);
  }

  // ---------- pieces ----------

  badge(k, n) {
    return div()
      .flex_none()
      .min_w(18)
      .h(18)
      .px(6)
      .rounded(9)
      .bg(k.fail)
      .flex()
      .items_center()
      .justify_center()
      .text_size(11)
      .font_weight(800)
      .text_color("#ffffff")
      .child(String(n));
  }

  /** A clickable sidebar row; `on` paints it selected. */
  row(id, k, on, onClick) {
    return h_flex()
      .id(id)
      .flex_none()
      .w_full()
      .h(28)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .when(on, (el) => el.bg(k.brand))
      .when(!on, (el) => el.hover((s) => s.bg(k.hair)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (dnd.moved) return;
        onClick(cx);
      });
  }

  /** A row's text color: selected ink, bright when it needs you, else quiet. */
  ink(k, on, loud) {
    return on ? k.bg : loud ? k.strong : k.text;
  }

  /** A row's name, one line. */
  label(k, r, on, loud, size, weight) {
    return div().flex_1().min_w(0).truncate().text_size(size).font_weight(weight).text_color(this.ink(k, on, loud)).child(r.name);
  }

  /** The working spinner (and the tick keeps stepping while one is drawn). */
  spinner(k, on, size = 14) {
    this.spinning = true;
    return div().flex_none().w(size).text_center().font_family(MONO).text_size(size).line_height(1).text_color(on ? k.bg : k.work).child(SPIN[this.frame]);
  }

  dot(color, ring, size = 9) {
    return div().w(size).h(size).rounded(size).bg(color).border_1().border_color(ring);
  }

  statusColor(k, status) {
    return { working: k.work, blocked: k.hold, done: k.ok, idle: k.line }[status] ?? k.line;
  }

  sectionHead(id, k, label, open, onClick, extra) {
    return h_flex()
      .id(id)
      .flex_none()
      .w_full()
      .h(28)
      .px(6)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(k.hair))
      .text_color(k.text)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (dnd.moved) return;
        onClick(cx);
      })
      .child(icon(open ? "tri-down" : "tri").flex_none().w(10).h(10).text_color(k.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(14).child(label))
      .when(Boolean(extra), (el) => el.child(extra));
  }

  /** A footer key hint. */
  hint(k, keys, what) {
    return h_flex().flex_none().gap(4).child(div().font_family(MONO).text_color(k.text).child(keys)).child(what);
  }

  // ---------- drop ----------

  /** Sets the plan's labels with `hc label`, one terminal at a time (remote ones by their machine/ address). */
  applyDrop(plan, cx) {
    cx.spawn(async (cx) => {
      const failed = [];
      for (const c of plan.changes) {
        try {
          // ~/.local/bin is where hc lives; the app's PATH may not have it.
          const r = await exec("sh", ["-c", 'PATH="$HOME/.local/bin:$PATH"; exec hc "$@"', "hc", ...labelArgs(c)], { timeout: ASK_TIMEOUT });
          if (r.code !== 0) failed.push(`${c.terminal}: ${(r.stderr || r.stdout || "exit " + r.code).trim()}`);
        } catch (e) {
          failed.push(`${c.terminal}: ${String(e?.message ?? e)}`);
        }
      }
      if (failed.length) notify({ title: "Couldn't move it", body: failed.join("\n"), level: "error" });
      else notify({ title: plan.summary, level: "success" });
      cx.notify();
    });
  }

  /**
   * Below Teams every line is a drop target for leaving a team; a solo space's
   * head and its agents can also be picked up. Tagged after the rows are drawn
   * (team rows tag themselves), from each line's fold key or address.
   */
  tagSpaceDrags(lines, model) {
    for (const l of lines) {
      if (l.kind === "agent") {
        const a = model.spaces.flatMap((s) => s.agents).find((x) => x.address === l.address);
        l.drop = { kind: "spaces" };
        l.drag = { kind: "agent", address: l.address, name: a?.name ?? l.address };
      } else if (l.kind === "space") {
        const id = String(l.fold ?? "").startsWith("space:") ? l.fold.slice(6) : null;
        const s = id ? model.spaces.find((x) => x.id === id) : null;
        l.drop = { kind: "spaces" };
        l.drag = s?.agents.length ? { kind: "space", id: s.id, name: s.name } : null;
      } else if (l.kind === "open" || l.kind === "add") {
        l.drop = { kind: "spaces" };
      }
    }
  }

  /** The question an orchestrator's drop waits on: go ahead or leave it where it is. */
  confirmBar(k, cx) {
    const plan = this.confirmDrop;
    const btn = (id, text, primary, fn) =>
      div()
        .id(id)
        .flex_none()
        .px(10)
        .h(24)
        .flex()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(12)
        .font_weight(primary ? 700 : 500)
        .when(primary, (el) => el.bg(k.fail).text_color("#ffffff"))
        .when(!primary, (el) => el.border_1().border_color(k.line).text_color(k.text).hover((s) => s.bg(k.hair)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.confirmDrop = null;
          fn?.(cx);
          cx.notify();
        })
        .child(text);
    return v_flex()
      .id("sb-confirm-drop")
      .flex_none()
      .mx(12)
      .mb(8)
      .p(10)
      .gap(8)
      .rounded(8)
      .border_1()
      .border_color(k.hold)
      .bg(k.raised)
      .child(div().text_size(12.5).text_color(k.strong).child(plan.confirm))
      .child(h_flex().gap(8).child(btn("sb-confirm-yes", "Move it", true, (cx) => this.applyDrop(plan, cx))).child(btn("sb-confirm-no", "Cancel", false)));
  }

  // ---------- render ----------

  render(cx) {
    const k = tokens();
    this.spinning = false;
    const vim = this.focusedHere();
    const all = this.model();
    const stats = machineStats(all);
    const m = filterByMachine(all, this.machine);
    const fo = focused();
    const f = qualifyTerminal(fo?.terminal, fo?.space);
    if (f) this.lastTerminal = f;
    const here = window()?.platform === "macos" ? "Mac" : "here";
    const q = this.query.trim().toLowerCase();
    const hit = (name) => !q || String(name ?? "").toLowerCase().includes(q);
    // While searching, folds are ignored and only matches (and their heads) show.
    const isOpen = (key, def) => (q ? true : this.isOpen(key, def));

    const order = agentOrder(m);
    const sig = order.join(",");
    // Only while Teams is shown: on the Terminal view the agents list sets the order.
    if (shownChild(shared("layout"), shared(VIEW_KEY)) !== "deck-teams") this.order = "";
    else if (sig !== this.order) {
      this.order = sig;
      setAgentOrder(order);
    }

    const needs = needsList(m);
    const needN = needsCount(m);
    // Ask minutes are only known per team, so they show only when every machine is.
    const minutes = this.machine === undefined ? Math.round(m.teams.reduce((n, t) => n + t.minutes, 0)) : 0;
    const working = order.filter((a) => {
      for (const t of m.teams) for (const r of [t.orchestrator, ...t.lanes]) if (r?.address === a) return r.status === "working";
      for (const s of m.spaces) for (const r of s.agents) if (r.address === a) return r.status === "working";
      return false;
    });

    // Every drawn row is a line the cursor can sit on (lib/sidebarkeys.js).
    // Rows are collected first: the gutter's numbers need to know which line they count from.
    const lines = [];
    const entries = [];
    const visible = []; // what ⌥↑/⌥↓ walk: the conversations drawn, top to bottom (folded ones skipped)
    const add = (line, el, gap = 0) => {
      lines.push(line);
      entries.push({ el, gap });
      return lines.length - 1;
    };

    // Needs you / Working
    if (!q) {
      const openNeeds = () => focusTerminal(nextAfter(needs, f));
      add(
        { kind: "needs", open: openNeeds },
        this.row("sb-needs", k, false, openNeeds)
          .child(icon("bell").flex_none().w(16).h(16).text_color(needN ? k.hold : k.muted))
          .child(div().flex_1().text_size(14).font_weight(needN ? 700 : 400).text_color(this.ink(k, false, needN > 0)).child("Needs you"))
          .when(minutes > 0, (el) => el.child(div().flex_none().text_size(11).text_color(k.muted).child(`~${minutes} min`)))
          .when(needN > 0, (el) => el.child(this.badge(k, needN))),
      );
      const openWorking = () => focusTerminal(nextAfter(working, f));
      add(
        { kind: "working", open: openWorking },
        this.row("sb-working", k, false, openWorking)
          .child(working.length ? this.spinner(k, false, 16) : icon("bolt").flex_none().w(16).h(16).text_color(k.muted))
          .child(div().flex_1().text_size(14).text_color(k.text).child("Working"))
          .child(div().flex_none().text_size(12).text_color(k.muted).child(String(working.length))),
      );
    }

    // Teams
    const teams = m.teams.filter((t) => hit(t.slug) || t.lanes.some((l) => hit(l.name)));
    if (teams.length) {
      const open = isOpen("teams", true);
      add({ kind: "section", fold: "teams", open: (cx) => this.setFold("teams", null, cx) }, this.sectionHead("sb-teams", k, "Teams", open, (cx) => this.toggle("teams", true, cx)), 10);
      if (open) {
        for (const t of teams) {
          const lead = t.orchestrator ?? t.lanes[0] ?? null;
          const on = Boolean(lead) && sameTerminal(f, lead.address);
          const loud = t.asks > 0 || Boolean(t.orchestrator?.waits);
          if (lead) visible.push(lead.address);
          const teamAt = add(
            { kind: "team", drop: { kind: "team", slug: t.slug }, drag: t.orchestrator ? { kind: "orchestrator", address: t.orchestrator.address, team: t.slug, name: `${t.name} orchestrator` } : null, address: lead?.address, space: lead?.space, tab: lead?.tab, waits: loud, working: lead?.status === "working", match: Boolean(q) && hit(t.slug), open: () => focusTerminal(lead?.address) },
            this.row("sb-team-" + t.slug, k, on, () => focusTerminal(lead?.address))
              .child(div().flex_none().w(16).text_center().text_size(16).text_color(on ? k.bg : k.muted).child("#"))
              .child(this.label(k, { name: t.slug }, on, loud, 14, loud ? 800 : 500))
              .when(lead?.status === "working", (el) => el.child(this.spinner(k, on)))
              .when(t.asks > 0, (el) => el.child(this.badge(k, t.asks))),
          );
          const lanes = t.lanes.filter((l) => hit(t.slug) || hit(l.name));
          if (!lanes.length) continue;
          const lanesKey = "lanes:" + t.slug;
          const lanesOpen = isOpen(lanesKey, false);
          const needing = lanes.filter((l) => l.waits).length;
          const busy = lanes.filter((l) => l.status === "working").length;
          const summary = [`${lanes.length} lanes`, !lanesOpen && needing ? `${needing} need you` : null].filter(Boolean).join(" · ");
          add(
            { kind: "lanes", drop: { kind: "team", slug: t.slug }, fold: lanesKey, parent: teamAt, open: (cx) => this.setFold(lanesKey, null, cx) },
            h_flex()
              .id("sb-lanes-" + t.slug)
              .flex_none()
              .w_full()
              .h(24)
              .pl(34)
              .pr(10)
              .gap(6)
              .items_center()
              .rounded(6)
              .cursor_pointer()
              .hover((s) => s.bg(k.hair))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                if (dnd.moved) return;
                this.toggle(lanesKey, false, cx);
              })
              .child(icon(lanesOpen ? "tri-down" : "tri").flex_none().w(9).h(9).text_color(k.muted))
              .child(div().flex_1().text_size(12.5).text_color(k.muted).child(summary))
              .when(busy > 0 && !lanesOpen, (el) => el.child(this.spinner(k, false, 12))),
          );
          if (!lanesOpen) continue;
          for (const l of lanes) {
            const lon = sameTerminal(f, l.address);
            visible.push(l.address);
            add(
              { kind: "lane", drop: { kind: "team", slug: t.slug }, drag: { kind: "lane", address: l.address, team: t.slug, name: l.name }, address: l.address, space: l.space, tab: l.tab, parent: teamAt, waits: l.waits, working: l.status === "working", match: Boolean(q) && hit(l.name), open: () => focusTerminal(l.address) },
              this.row("sb-lane-" + l.address, k, lon, () => focusTerminal(l.address))
                .h(26)
                .pl(34)
                .child(l.status === "working" ? this.spinner(k, lon, 12) : div().flex_none().w(8).h(8).mx(2).rounded(8).bg(this.statusColor(k, l.status)))
                .child(this.label(k, l, lon, l.waits, 13.5, l.waits ? 700 : 400))
                .child(div().flex_none().text_size(10.5).text_color(lon ? k.bg : k.muted).child(l.machine ?? here))
                .when(l.asks > 0, (el) => el.child(this.badge(k, l.asks))),
            );
          }
        }
      }
    }

    // Solo spaces, one section per space name (several spaces may share one), agents as DMs
    for (const g of projectGroups(m.spaces)) {
      const multi = g.spaces.length > 1;
      const hitGroup = hit(g.name) || g.spaces.some((s) => hit(s.name));
      const members = g.spaces.map((s) => ({ s, agents: s.agents.filter((a) => hitGroup || hit(a.name)) }));
      if (q && !members.some((x) => x.agents.length)) continue;
      const key = multi ? "project:" + g.key : "space:" + g.spaces[0].id;
      const open = isOpen(key, true);
      const waiting = members.reduce((n, x) => n + x.agents.filter((a) => a.waits).length, 0);
      const headAt = add(
        { kind: "space", fold: key, open: (cx) => this.setFold(key, null, cx) },
        this.sectionHead("sb-" + key, k, multi ? g.name : g.spaces[0].name, open, (cx) => this.toggle(key, true, cx),
          h_flex()
            .flex_none()
            .gap(6)
            .items_center()
            .when(multi, (el) => el.child(div().text_size(10.5).text_color(k.muted).child(`${g.spaces.length} spaces`)))
            .when(Boolean(g.machine), (el) => el.child(div().text_size(10.5).text_color(k.muted).child(g.machine)))
            .when(!open && waiting > 0, (el) => el.child(this.badge(k, waiting)))),
        10,
      );
      if (!open) continue;
      for (const { s, agents } of members) {
        if (!agents.length) {
          if (q) continue;
          const openSpace = () => run("space.select", { id: s.id });
          add(
            { kind: "open", parent: headAt, space: s.id, open: openSpace },
            this.row("sb-open-" + s.id, k, false, openSpace)
              .child(div().flex_none().w(20).h(20).rounded(5).bg(k.hair))
              .child(div().flex_1().text_size(13.5).text_color(k.muted).child(multi ? `${s.name} · no agents` : "no agents · open space")),
          );
          continue;
        }
        for (const a of agents) {
          const on = sameTerminal(f, a.address);
          visible.push(a.address);
          const ring = on ? k.brand : k.chrome;
          add(
            { kind: "agent", address: a.address, space: a.space, tab: a.tab, parent: headAt, waits: a.waits, working: a.status === "working", match: Boolean(q) && (hit(a.name) || hitGroup), open: () => focusTerminal(a.address) },
            this.row("sb-agent-" + a.address, k, on, () => focusTerminal(a.address))
              .child(
                div()
                  .relative()
                  .flex_none()
                  .w(20)
                  .h(20)
                  .rounded(5)
                  .bg(repoColor(g.name, k.repo))
                  .flex()
                  .items_center()
                  .justify_center()
                  .text_size(11)
                  .font_weight(800)
                  .text_color(k.bg)
                  .child(String([...String(a.name)][0] ?? "?").toUpperCase())
                  .child(this.dot(this.statusColor(k, a.status), ring).absolute().right(-3).bottom(-3)),
              )
              .child(this.label(k, a, on, a.waits, 14, a.waits ? 700 : 400))
              .when(a.status === "working", (el) => el.child(this.spinner(k, on)))
              .when(a.waits, (el) => el.child(this.badge(k, 1))),
          );
        }
      }
    }

    if (!q) {
      const newSpace = () => run("space.new");
      add(
        { kind: "add", open: newSpace },
        this.row("sb-add-space", k, false, newSpace)
          .child(div().flex_none().w(20).h(20).rounded(5).bg(k.hair).flex().items_center().justify_center().child(icon("plus").w(11).h(11).text_color(k.text)))
          .child(div().flex_1().text_size(13.5).text_color(k.muted).child("Add a space")),
        10,
      );
    }

    this.tagSpaceDrags(lines, all);
    this.lines = lines;
    if (this.vim.cursor >= lines.length && lines.length) this.vim = { ...this.vim, cursor: lines.length - 1 };
    // The gutter is always shown: with the keyboard here it counts from the cursor,
    // otherwise from the conversation on screen (so ⌘K then 5j goes where it says).
    const selected = lines.findIndex((l) => l.address && sameTerminal(f, l.address));
    this.selectedLine = selected >= 0 ? selected : null;
    const ref = vim ? this.vim.cursor : selected >= 0 ? selected : 0;
    const overKey = dnd.drag ? dropKey(dnd.over) : null;
    const list = entries.map(({ el, gap }, i) => {
      const cur = vim && i === ref;
      const line = lines[i];
      const hot = overKey != null && dropKey(line.drop) === overKey;
      return h_flex()
        .id("sb-line-" + i)
        .w_full()
        .on_mouse_down("left", (e) => {
          dnd.moved = false;
          dnd.press = line.drag ? { drag: line.drag, x: e.position.x, y: e.position.y } : null;
        })
        .on_mouse_move((_e, cx) => {
          if (!dnd.drag) return;
          dnd.onLine = true;
          const was = dropKey(dnd.over);
          dnd.over = line.drop ?? null;
          if (dropKey(dnd.over) !== was) cx.notify();
        })
        .when(gap > 0, (r) => r.pt(gap))
        .items_center()
        .child(
          div()
            .flex_none()
            .w(22)
            .pr(4)
            .text_right()
            .font_family(MONO)
            .text_size(10.5)
            .text_color(i === ref ? k.strong : k.muted)
            .child(gutter(i, ref)),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .rounded(7)
            .border_1()
            .border_color(cur || hot ? k.brand : k.chrome)
            .when(hot, (r) => r.bg(k.brandWash))
            .when(Boolean(dnd.drag) && sameDrag(line.drag, dnd.drag), (r) => r.opacity(0.4))
            .child(el),
        );
    });

    // Hand the conversation keys (views/bar.js) what to walk, when it changes.
    const nav = { rows: [...new Set(visible)], needs };
    const navSig = JSON.stringify(nav);
    if (navSig !== this.navSig) {
      this.navSig = navSig;
      cx.timer.after(0, () => setShared(NAV_KEY, nav));
    }

    // Machine chips: this computer, then the others (data.js polls them), then any an agent names that the poll missed.
    const known = [{ key: null, name: here, online: true }];
    for (const x of Array.isArray(shared(MACHINES_KEY)) ? shared(MACHINES_KEY) : []) known.push({ key: x.name, name: x.name, online: Boolean(x.online) });
    for (const key of stats.keys()) if (!known.some((x) => x.key === key)) known.push({ key, name: key, online: true });
    this.machineKeys = [undefined, ...known.map((x) => x.key)];
    const chip = (id, label, selected, onClick, parts) =>
      h_flex()
        .id(id)
        .flex_none()
        .h(24)
        .px(8)
        .gap(5)
        .items_center()
        .rounded(12)
        .cursor_pointer()
        .text_size(12)
        .when(selected, (el) => el.bg(k.brand).text_color(k.bg).font_weight(700))
        .when(!selected, (el) => el.border_1().border_color(k.line).text_color(k.text).hover((s) => s.bg(k.hair)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          onClick(cx);
        })
        .children(parts ?? [])
        .child(label);
    const chips = [chip("sb-m-all", "All", this.machine === undefined, (cx) => this.pickMachine(undefined, cx))];
    known.forEach((x, i) => {
      const st = stats.get(x.key) ?? { agents: 0, working: 0, needs: 0 };
      const sel = this.machine === x.key;
      const el = chip("sb-m-" + i, x.online ? x.name : `${x.name} · offline`, sel, (cx) => this.pickMachine(x.key, cx), [
        div().flex_none().w(6).h(6).rounded(6).bg(x.online ? (sel ? k.bg : k.ok) : k.line),
      ])
        .when(x.online && st.agents > 0, (e) => e.child(div().text_color(sel ? k.bg : k.muted).child(String(st.agents))))
        .when(st.working > 0, (e) => e.child(this.spinner(k, sel, 12)))
        .when(st.needs > 0, (e) => e.child(this.badge(k, st.needs).h(16).min_w(16).px(4).text_size(10)));
      chips.push(el);
    });

    // Footer: the key hints, or while the sidebar has the keyboard, a Vim mode line.
    const footer = h_flex()
      .flex_none()
      .px(16)
      .py(10)
      .gap(12)
      .border_t(1)
      .border_color(vim ? k.brand : k.line)
      .text_size(11)
      .text_color(k.muted);
    if (this.searching) {
      footer.child(div().font_family(MONO).text_size(12).text_color(k.strong).child(`/${this.query}▏`)).child(div().flex_1()).child(this.hint(k, "⏎", "keep")).child(this.hint(k, "esc", "clear"));
    } else if (vim) {
      footer
        .child(div().font_family(MONO).font_weight(700).text_color(k.brand).child(q ? `/${this.query}` : "NORMAL"))
        .child(div().font_family(MONO).text_color(k.strong).child(pending(this.vim)))
        .child(div().flex_1())
        .child(this.hint(k, "⏎", "open"))
        .child(this.hint(k, "o", "peek"))
        .child(this.hint(k, "⌘K", "back"));
    } else {
      footer.child(this.hint(k, "⌘K", "vim keys")).child(this.hint(k, "⌥↑↓", "next")).child(this.hint(k, "⌥⇧↑↓", "needs you"));
    }

    const target = dnd.drag ? dropPlan(all, terminals(), dnd.drag, dnd.over) : null;
    return v_flex()
      .id("sb-root")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .relative()
      .on_mouse_move((e, cx) => {
        if (!dnd.press) return;
        // A press whose release we never saw (the row it was on re-rendered, or the
        // button came up elsewhere) must not turn into a drag on a plain hover.
        if (e.pressed_button !== "left") {
          const was = dnd.drag;
          endDrag();
          if (was) cx.notify();
          return;
        }
        if (!dnd.drag) {
          if (Math.hypot(e.position.x - dnd.press.x, e.position.y - dnd.press.y) < DRAG_PX) return;
          dnd.drag = dnd.press.drag;
          dnd.moved = true;
        }
        // Lines handle the move first (bubbling): off every line (header, chips, footer) there is no target.
        if (!dnd.onLine) dnd.over = null;
        dnd.onLine = false;
        dnd.x = e.local_position.x;
        dnd.y = e.local_position.y;
        cx.notify();
      })
      // Leaving the sidebar cancels the drag (the release would happen out of reach).
      .on_hover((h, cx) => {
        if (h || !dnd.press) return;
        endDrag();
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const { drag, over } = dnd;
        endDrag();
        if (!drag) return;
        const plan = dropPlan(this.model(), terminals(), drag, over);
        if (plan?.confirm) this.confirmDrop = plan;
        else if (plan) this.applyDrop(plan, cx);
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .bg(k.chrome)
      .font_family(SANS)
      .child(
        h_flex()
          .flex_none()
          .h(50)
          .px(16)
          .gap(8)
          .items_center()
          .child(div().text_size(18).font_weight(900).text_color(k.strong).child("Herdr"))
          .child(icon("chevron-down").w(12).h(12).text_color(k.strong))
          .child(div().flex_1()),
      )
      .child(h_flex().flex_none().flex_wrap().px(12).pb(8).gap(6).children(chips))
      .when(Boolean(this.confirmDrop), (el) => el.child(this.confirmBar(k, cx)))
      .child(v_flex().id("sb-list").flex_1().min_h(0).px(8).pb(12).gap(1).overflow_y_scrollbar().track_scroll(this.scroll).children(list))
      .child(footer)
      .when(Boolean(dnd.drag), (el) =>
        el.child(
          div()
            .absolute()
            // A fixed inset, not the pointer's x: the sidebar is narrow and clips anything past its edge.
            .left(24)
            .top(dnd.y + 14)
            .max_w(200)
            .px(10)
            .py(6)
            .rounded(8)
            .bg(k.raised)
            .border_1()
            .border_color(target ? k.brand : k.line)
            .shadow_lg()
            .text_size(12.5)
            .text_color(k.strong)
            .truncate()
            .child(target ? target.summary : String(dnd.drag.name ?? "")),
        ),
      );
  }
}
