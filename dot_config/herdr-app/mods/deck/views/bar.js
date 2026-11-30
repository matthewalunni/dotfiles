// The top bar: brand, Terminal / Chat / Issues / Goals nav, the holding chip, "? keys"
// and the clock. The collector and the chat source run in this copy; main.js starts and stops them
// (close() only reaches the root view). This copy also runs the keys.json
// command loop (deck.go:*, deck.agent:<n>, deck.next-holding, deck.agent-issue, deck.new-task, deck.review-sort). The holding
// chip, ⌘⇧J and ⌘⇧I open the issue page (views/issuepage.js).
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, setShared, theme, nextCommand, notify, run, agents, focused } from "herdr";
import { REVIEW_SORT_KEY } from "../lib/review.js";
import { deckTokens } from "../lib/tokens.js";
import { currentStore, VIEW_KEY, ISSUE_FROM_KEY } from "../data.js";
import { nextHolding } from "../lib/board.js";
import { navChild, agentNumber, shownChild } from "../lib/views.js";
import { chatCommand, step, NAV_KEY, FOCUS_ASK_KEY, SIDEBAR_FOCUSED_KEY, LEAVE_ASK_KEY, paneMove } from "../lib/sidebar.js";
import { keyChip } from "./ui.js";
import { openKeys } from "./keys.js";
import { openNewTask } from "./newtask.js";
import { goTo, focusedAgent, openIssue, keepFresh, drew } from "./focus.js";
import { backTarget } from "../lib/issuepage.js";
import { clockTime } from "../lib/present.js";

const SANS = "SF Pro Text";
const MONO = "JetBrains Mono";
const NAV = [
  { label: "Terminal", key: "⌥⌘1", child: "deck-terminal" },
  { label: "Teams", key: "⌥⌘2", child: "deck-teams" },
  { label: "Issues", key: "⌥⌘3", child: "deck-issues" },
  { label: "Goals", key: "⌥⌘4", child: "deck-goals" },
];
// macOS draws the traffic lights over the bar's left edge.
const LEFT_ROOM = 84;

/** Letter-spaced uppercase: a hair space between letters (no tracking in gpui). */
const spaced = (s) => [...s.toUpperCase()].join(" ");

/** A press on a control inside the window_drag bar belongs to the control. */
const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());

/** The issue the focused agent's terminal belongs to, or null. */
function focusedIssue(issues) {
  const t = focusedAgent();
  return t ? issues.find((i) => i.terminal === t && i.observed !== false) ?? null : null;
}

const GO = { teams: "deck-teams", issues: "deck-issues", terminal: "deck-terminal", goals: "deck-goals" };

/**
 * One keys.json command: "go:<view>", "agent:<n>" (⌘1–9: agent n, in the
 * agent.next order, on the Terminal view), "next-holding", "agent-issue", "back", "new-task"
 * (the New task dialog, as N; nothing while another Deck dialog is open) or
 * "review-sort" (unattended cards first in Issues, or back, as ⇧U).
 * @param {string} c
 */
export function runCommand(c) {
  const cmd = String(c ?? "").trim();
  const go = /^go:(teams|issues|terminal|goals)$/.exec(cmd);
  if (go) return goTo(GO[go[1]]);
  const n = agentNumber(cmd);
  if (n) return showAgent(n);
  const chat = chatCommand(cmd);
  if (chat) return stepChat(chat);
  // ⌘K: Neovim keys in the Teams sidebar (showing Teams first). The sidebar
  // takes the keyboard on its next tick (mods have no setTimeout to wait for its draw).
  const pane = /^pane:(left|right)$/.exec(cmd);
  if (pane) return movePane(/** @type {"left"|"right"} */ (pane[1]));
  if (cmd === "sidebar") {
    if (shownChild(shared("layout"), shared(VIEW_KEY)) !== GO.teams) goTo(GO.teams, { agent: false });
    return void setShared(FOCUS_ASK_KEY, Date.now());
  }
  if (cmd === "new-task") return void openNewTask();
  if (cmd === "review-sort") return void setShared(REVIEW_SORT_KEY, shared(REVIEW_SORT_KEY) !== true);
  // ⌘Esc: back out of the issue page (even from its terminal, where Esc is the agent's).
  if (cmd === "back") {
    if (shared(VIEW_KEY) !== "deck-issue") return;
    const b = backTarget(shared(ISSUE_FROM_KEY));
    return goTo(b.child, { agent: b.focus });
  }
  const issues = currentStore().issues;
  if (cmd === "next-holding") {
    // Nothing holding: stay put (the bar already says "0 holding").
    const next = nextHolding(issues, focusedIssue(issues)?.key ?? null);
    if (next) openHere(next);
    return;
  }
  if (cmd === "agent-issue") {
    const issue = focusedIssue(issues);
    if (!issue) {
      notify({ title: "No Deck issue for the focused agent", level: "info" });
      return;
    }
    // From the page's own terminal this is "back to overview": openIssue
    // keeps where the page came from and puts the keyboard on the overview.
    openHere(issue);
  }
}

/** ⌘<n>: the Terminal view with agent n in it and the keyboard on it. */
function showAgent(n) {
  // Fewer than n agents: stay put. (A failed run() doesn't throw; Herdr only toasts.)
  if ((agents() ?? []).length < n) return void notify({ title: `No agent ${n}`, level: "info" });
  // Not goTo's own agent focus: it would put back the agent focused before.
  // On Teams, stay there: its sidebar set the order agent.select counts in.
  if (shownChild(shared("layout"), shared(VIEW_KEY)) !== GO.teams) goTo(GO.terminal, { agent: false });
  run("agent.select", { index: n });
}

/**
 * ⌥↑/⌥↓: the previous / next conversation in the Teams sidebar (outside Teams,
 * the previous / next agent). ⌥⇧↑/⌥⇧↓: the previous / next one that needs you.
 * @param {{ dir: 1|-1, needs: boolean }} c
 */
function stepChat({ dir, needs }) {
  const onTeams = shownChild(shared("layout"), shared(VIEW_KEY)) === GO.teams;
  if (!needs && !onTeams) return void run(dir > 0 ? "agent.next" : "agent.prev");
  const nav = /** @type {any} */ (shared(NAV_KEY)) ?? {};
  const target = step(needs ? nav.needs ?? [] : nav.rows ?? [], focused()?.terminal ?? null, dir);
  if (!target) return void notify({ title: needs ? "Nothing needs you" : "No conversations", level: "info" });
  run("agent.focus", { terminal: target });
}

/**
 * Ctrl-a h / l: the pane to the left / right, as everywhere; on Teams the
 * sidebar counts as the pane left of the terminal (lib/sidebar.js paneMove).
 * @param {"left"|"right"} dir
 */
function movePane(dir) {
  const onTeams = shownChild(shared("layout"), shared(VIEW_KEY)) === GO.teams;
  const what = paneMove(dir, { onTeams, inSidebar: shared(SIDEBAR_FOCUSED_KEY) === true });
  if (what === "stay") return;
  if (what === "leave") return void setShared(LEAVE_ASK_KEY, Date.now());
  const before = focused()?.pane ?? null;
  run("pane.go", { direction: dir });
  // Nothing further left (pane.go applies at once): step into the sidebar.
  if (what === "left-or-sidebar" && (focused()?.pane ?? null) === before) setShared(FOCUS_ASK_KEY, Date.now());
}

/** Opens `issue`'s page; j / k there use the default order (none handed over). */
function openHere(issue) {
  if (shared(VIEW_KEY) !== "deck-issue") globalThis.__deckIssueOrder = null;
  openIssue(issue);
}

/** "N holding · next <ID>  ⌘⇧J": opens that issue's page. "0 holding" muted. */
function holdingChip(k, holding, next) {
  const base = h_flex()
    .id("deck-holding")
    .items_center()
    .gap(7)
    .px(10)
    .h(24)
    .rounded(12)
    .font_family(SANS)
    .text_size(12);
  if (!holding || !next) {
    return base.bg(k.wash).text_color(k.muted).child(`${holding} holding`);
  }
  return own(
    base
      .bg(k.holdWash)
      .font_weight(500)
      .text_color(k.hold)
      .cursor_pointer()
      .hover((s) => s.opacity(0.85))
      .on_click(() => openHere(next))
      .child(div().flex_none().w(6).h(6).rounded(6).bg(k.hold))
      .child(`${holding} holding · next ${next.id}`)
      .child(keyChip("⌘⇧J")),
  );
}

export default class BarView extends View {
  init(_p, cx) {
    keepFresh(this, cx, null);
    // keys.json "deck.<command>" lands here (the bar is shown in every Deck view).
    // A rejected nextCommand() logs and the loop goes on; two rejections in a
    // row wait a tick first, so a broken channel can't spin.
    cx.spawn(async (cx) => {
      let rejected = 0;
      for (;;) {
        let c;
        try {
          c = await nextCommand();
          rejected = 0;
        } catch (e) {
          console.log("deck: nextCommand failed: " + String(e?.message ?? e));
          if (++rejected >= 2) await cx.sleep(1000);
          continue;
        }
        try {
          runCommand(c);
        } catch (e) {
          notify({ title: "Deck key failed", body: String(e?.message ?? e), level: "error" });
        }
        cx.notify();
      }
    });
    // Redraw on the minute, then every minute.
    const now = new Date();
    const toMinute = 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50;
    cx.timer.after(toMinute, (cx) => {
      cx.notify();
      cx.timer.every(60_000, (cx) => cx.notify());
    });
  }

  render(cx) {
    drew(this);
    const k = deckTokens(theme());
    // A stale or unknown view (e.g. "deck-chat", which Teams replaced) counts as Teams.
    // The issue page underlines Issues (lib/views.js navChild).
    const active = navChild(shared(VIEW_KEY));
    const issues = currentStore().issues;
    const holding = issues.filter((i) => i.stage === "holding" && !i.dismissed).length;
    // "next" is the holding issue after the focused agent's (wrapping).
    const next = nextHolding(issues, focusedIssue(issues)?.key ?? null);
    const clock = clockTime(new Date());

    const nav = NAV.map(({ label, key, child }) => {
      const on = active === child;
      return own(
        div()
          .id("deck-nav-" + child)
          .h(28)
          .flex()
          .items_center()
          .gap(8)
          .px(11)
          .rounded(8)
          .bg(on ? k.raised : "#00000000")
          .cursor_pointer()
          .font_family(SANS)
          .font_weight(on ? 600 : 500)
          .text_size(13)
          .text_color(on ? k.strong : k.muted)
          .hover((s) => (on ? s : s.bg(k.wash).text_color(k.strong)))
          .on_click(() => goTo(child))
          .child(label)
          .when(on, (el) => el.child(keyChip(key))),
      );
    });

    const right = h_flex()
      .items_center()
      .gap(12)
      .child(holdingChip(k, holding, next))
      .child(
        own(
          h_flex()
            .id("deck-keys-open")
            .items_center()
            .gap(6)
            .font_family(MONO)
            .text_size(11)
            .text_color(k.muted)
            .cursor_pointer()
            .hover((s) => s.text_color(k.strong))
            .on_click(() => openKeys())
            .child(keyChip("?"))
            .child(div().font_family(SANS).child("Shortcuts")),
        ),
      )
      .child(div().font_family(SANS).text_size(12).text_color(k.muted).child(clock));

    return h_flex()
      .size_full()
      .bg(k.chrome)
      .pl(LEFT_ROOM)
      .pr(16)
      .items_center()
      .justify_between()
      .child(
        h_flex()
          .h_full()
          .items_center()
          .gap(20)
          .child(div().font_family(SANS).font_weight(700).text_size(14).text_color(k.strong).child("herdr"))
          .child(h_flex().h_full().items_center().gap(2).children(nav)),
      )
      .child(right);
  }
}
