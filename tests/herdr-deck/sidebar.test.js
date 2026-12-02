import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSidebar, parseQueue, agentOrder, needsList, needsCount, nextAfter, sameTerminal, machineOf, spaceIdOf, statusOf, msgOf, isAgent,
} from "../../dot_config/herdr-app/mods/deck/lib/sidebar.js";

const term = (address, space, where, extra = {}, labels = {}) => ({
  address, state: "live", status: "status" in extra ? extra.status : "done", report: { msg: extra.msg ?? "" }, title: extra.title ?? where,
  program: { agent: extra.agent ?? true }, labels: { "herdr.space": space, where, ...labels },
});

const SPACES = [
  { id: "dev/spRace", name: "First Dollar Race", machine: "dev" },
  { id: "spMac", name: "First Dollar Race · Mac", machine: null },
  { id: "spChains", name: "chains", machine: null },
  { id: "spMaps", name: "maps", machine: null },
  { id: "spEmpty", name: "scratch", machine: null },
];
const TEAM = { "deck.team": "first-dollar-race" };
const TERMS = [
  term("dev/t1n", "spRace", "First Dollar Race / Orchestrator", { msg: "you post to HN" }, { ...TEAM, "deck.role": "orchestrator", "deck.asks": "race queue" }),
  term("dev/t1v", "spRace", "First Dollar Race / Templates", {}, { ...TEAM, "deck.role": "lane", "deck.lane": "templates" }),
  term("dev/t2g", "spRace", "First Dollar Race / Feed", { agent: false, status: null }),
  term("t6w", "spMac", "First Dollar Race · Mac / Readflow", { status: "working" }, { ...TEAM, "deck.role": "lane" }),
  term("t6z", "spMac", "First Dollar Race · Mac / vimos", {}, { ...TEAM, "deck.role": "lane", "deck.lane": "vimos" }),
  term("t3f", "spChains", "chains / 1", { title: "Train tab redesign", msg: "awaiting your OK" }),
  term("t9x", "spMaps", "maps / 1", { status: "working", title: "Map labels" }),
];
const QUEUE = `q12  URGENT templates  [blocker/account]  ~5.0min  open
    [browser handoff] Connect a Gumroad payout method
    why: q5-q7 listings are approved

q47  vimos  [blocker/account]  ~7.0min  open
    ONE SITTING
q25  paid-gap  [approval/other]  ~1min  open

decide with: race decide <id> approve|reject|edit`;

test("parseQueue reads each ask's id, lane, urgency and minutes and skips its detail lines", () => {
  assert.deepEqual(parseQueue(QUEUE), [
    { id: "q12", lane: "templates", urgent: true, minutes: 5 },
    { id: "q47", lane: "vimos", urgent: false, minutes: 7 },
    { id: "q25", lane: "paid-gap", urgent: false, minutes: 1 },
  ]);
  assert.deepEqual(parseQueue(""), []);
  assert.deepEqual(parseQueue("no asks"), []);
});

test("a team gathers its orchestrator and lanes across machines and takes the orchestrator's space name", () => {
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS, asks: { "first-dollar-race": parseQueue(QUEUE) } });
  assert.equal(m.teams.length, 1);
  const t = m.teams[0];
  assert.equal(t.name, "First Dollar Race");
  assert.equal(t.orchestrator.address, "dev/t1n");
  assert.equal(t.orchestrator.msg, "you post to HN");
  assert.equal(t.askCmd, "race queue");
  assert.deepEqual(t.lanes.map((l) => [l.name, l.machine, l.asks]), [["templates", "dev", 1], ["Readflow", null, 0], ["vimos", null, 1]]);
  assert.equal(t.asks, 3);
  assert.equal(t.urgent, true);
  assert.equal(t.minutes, 13);
  assert.equal(t.working, 1);
});

test("team spaces drop out of the space list; solo spaces keep their agents, empty ones stay", () => {
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  assert.deepEqual(m.spaces.map((s) => [s.name, s.agents.map((a) => a.name)]), [["chains", ["Train tab redesign"]], ["maps", ["Map labels"]], ["scratch", []]]);
  const [done] = m.spaces[0].agents;
  const [working] = m.spaces[1].agents;
  assert.equal(done.waits, true);
  assert.equal(working.waits, false);
});

test("a space with a solo agent beside team terminals still shows, with only the solo one", () => {
  const extra = [...TERMS, term("t99", "spMac", "First Dollar Race · Mac / scratch", { title: "Side quest" })];
  const m = buildSidebar({ spaces: SPACES, terminals: extra });
  assert.deepEqual(m.spaces.find((s) => s.id === "spMac").agents.map((a) => a.address), ["t99"]);
});

test("a team with no orchestrator yet is named from its slug", () => {
  const m = buildSidebar({ spaces: [], terminals: [term("t1", "s", "x / y", {}, { "deck.team": "night-shift", "deck.role": "lane" })] });
  assert.equal(m.teams[0].name, "Night shift");
  assert.equal(m.teams[0].orchestrator, null);
});

test("finished terminals and plain shells are not agents", () => {
  assert.equal(isAgent({ state: "finished", status: "done", program: { agent: true } }), false);
  assert.equal(isAgent({ state: "live", status: null, program: { agent: false } }), false);
  assert.equal(isAgent({ state: "live", status: "idle", program: {} }), true);
});

test("order, needs and counts follow the sidebar top to bottom", () => {
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS, asks: { "first-dollar-race": parseQueue(QUEUE) } });
  assert.deepEqual(agentOrder(m), ["dev/t1n", "dev/t1v", "t6w", "t6z", "t3f", "t9x"]);
  // q25 (paid-gap) matches no lane row, so it sends you to the team row (the orchestrator).
  assert.deepEqual(needsList(m), ["dev/t1v", "dev/t1n", "t6z", "t3f"]);
  assert.equal(needsCount(m), 4);
  assert.equal(nextAfter(needsList(m), "dev/t1v"), "dev/t1n");
  assert.equal(nextAfter(needsList(m), "t3f"), "dev/t1v");
  assert.equal(nextAfter(needsList(m), null), "dev/t1v");
  assert.equal(nextAfter([], "x"), null);
});

test("addresses, spaces and status read the shapes terminals() and hc give", () => {
  assert.equal(machineOf("dev/t1n"), "dev");
  assert.equal(machineOf("t3f"), null);
  assert.equal(spaceIdOf({ address: "dev/t1n", labels: { "herdr.space": "sp1" } }), "dev/sp1");
  assert.equal(spaceIdOf({ address: "t3f", labels: { "herdr.space": "sp1" } }), "sp1");
  assert.equal(statusOf({ status: { state: "working", msg: "x" } }), "working");
  assert.equal(statusOf({ status: "nonsense" }), null);
  assert.equal(msgOf({ status: { state: "done", msg: " hi " } }), "hi");
  assert.equal(sameTerminal("dev/t1n", "dev/t1n"), true);
  assert.equal(sameTerminal("t1n", "dev/t1n"), false, "a local t1n is not dev's t1n");
  assert.equal(sameTerminal("t2", "dev/t1n"), false);
});

test("machineStats counts each machine's agents, working and what needs you", async () => {
  const { machineStats } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS, asks: { "first-dollar-race": parseQueue(QUEUE) } });
  const s = machineStats(m);
  assert.deepEqual(s.get("dev"), { agents: 2, working: 0, needs: 1 });
  assert.deepEqual(s.get(null), { agents: 4, working: 2, needs: 2 });
});

test("filterByMachine keeps a team's lanes on that machine, recounts its asks, and only that machine's spaces", async () => {
  const { filterByMachine } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS, asks: { "first-dollar-race": parseQueue(QUEUE) } });
  assert.equal(filterByMachine(m, undefined), m);
  const dev = filterByMachine(m, "dev");
  assert.deepEqual(dev.teams[0].lanes.map((l) => l.name), ["templates"]);
  assert.equal(dev.teams[0].asks, 1);
  assert.deepEqual(dev.spaces, []);
  const mac = filterByMachine(m, null);
  assert.deepEqual(mac.teams[0].lanes.map((l) => l.name), ["Readflow", "vimos"]);
  assert.equal(mac.teams[0].asks, 1);
  assert.equal(mac.teams[0].working, 1);
  assert.deepEqual(mac.spaces.map((s) => s.name), ["chains", "maps", "scratch"]);
  const none = filterByMachine({ teams: [{ ...m.teams[0], orchestrator: null, lanes: [] }], spaces: [] }, "dev");
  assert.deepEqual(none.teams, []);
});

test("step walks the sidebar both ways, wrapping, from wherever the focus is", async () => {
  const { step } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const list = ["dev/t1n", "t6w", "t3f"];
  assert.equal(step(list, "t6w", 1), "t3f");
  assert.equal(step(list, "t3f", 1), "dev/t1n");
  assert.equal(step(list, "dev/t1n", -1), "t3f");
  assert.equal(step(list, "elsewhere", 1), "dev/t1n");
  assert.equal(step(list, "elsewhere", -1), "t3f");
  assert.equal(step([], "t6w", 1), null);
});

test("chatCommand reads the conversation keys", async () => {
  const { chatCommand } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  assert.deepEqual(chatCommand("chat:next"), { dir: 1, needs: false });
  assert.deepEqual(chatCommand("chat:prev-needs"), { dir: -1, needs: true });
  assert.equal(chatCommand("agent:3"), null);
});

test("keys: ⌥↑/⌥↓ walk conversations and ⌥⇧↑/⌥⇧↓ walk what needs you, on the deck layout", async () => {
  const fs = await import("node:fs");
  const keys = JSON.parse(fs.readFileSync(new URL("../../dot_config/herdr-app/keys.json", import.meta.url), "utf8"));
  const d = keys["layout:deck"];
  assert.equal(d["alt-down"], "deck.chat:next");
  assert.equal(d["alt-up"], "deck.chat:prev");
  assert.equal(d["alt-shift-down"], "deck.chat:next-needs");
  assert.equal(d["alt-shift-up"], "deck.chat:prev-needs");
});

test("keys: ⌘K gives the Teams sidebar the keyboard", async () => {
  const fs = await import("node:fs");
  const keys = JSON.parse(fs.readFileSync(new URL("../../dot_config/herdr-app/keys.json", import.meta.url), "utf8"));
  assert.equal(keys["layout:deck"]["cmd-k"], "deck.sidebar");
});

test("keys: the deck binds no ctrl-a chord, so ctrl-a h / j / k / l stay the global pane moves; ctrl-w stays the terminals'", async () => {
  const fs = await import("node:fs");
  const keys = JSON.parse(fs.readFileSync(new URL("../../dot_config/herdr-app/keys.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(keys["layout:deck"]).filter((k) => k.startsWith("ctrl-a")), []);
  assert.equal(keys.global["ctrl-a h"], "pane.go:left");
  assert.equal(keys.global["ctrl-a l"], "pane.go:right");
  for (const scope of Object.values(keys)) assert.ok(!Object.keys(scope).some((k) => k.startsWith("ctrl-w")), "no ctrl-w binding");
});

test("qualifyTerminal machine-qualifies focused()'s terminal from its space", async () => {
  const { qualifyTerminal } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  assert.equal(qualifyTerminal("t1n", "dev/sp6c"), "dev/t1n");
  assert.equal(qualifyTerminal("t1n", "sp6c"), "t1n");
  assert.equal(qualifyTerminal("dev/t1n", "dev/sp6c"), "dev/t1n");
  assert.equal(qualifyTerminal(null, "dev/sp6c"), null);
});

test("needsCount and needsList agree: a blocked lane with no ask counts once, an unmatched ask goes to the team row", async () => {
  const { needsList, needsCount } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const row = (address, o = {}) => ({ address, asks: 0, urgent: false, waits: false, status: "done", ...o });
  const model = { teams: [{ orchestrator: row("o"), lanes: [row("a", { waits: true }), row("b", { asks: 2, waits: true })], asks: 3 }], spaces: [] };
  assert.deepEqual(needsList(model), ["o", "a", "b"]);
  assert.equal(needsCount(model), 4); // a: 1, b: 2, unmatched: 1
});

test("dropping a solo space on a team labels each of its agents a lane, named by tab (title when the tab is unnamed)", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const terms = [...TERMS, term("mini/t5", "spPrint", "Print shop / Listings", { title: "Etsy listings" }), term("mini/t6", "spPrint", "Print shop / 2", { title: "Shipping" })];
  const model = { teams: [], spaces: [{ id: "mini/spPrint", name: "Print shop", machine: "mini", agents: [{ address: "mini/t5" }, { address: "mini/t6" }] }, { id: "spEmpty", name: "scratch", machine: null, agents: [] }] };
  const plan = dropPlan(model, terms, { kind: "space", id: "mini/spPrint" }, { kind: "team", slug: "first-dollar-race" });
  assert.equal(plan.confirm, null);
  assert.deepEqual(plan.changes.map(labelArgs), [
    ["label", "mini/t5", "deck.team=first-dollar-race", "deck.role=lane", "deck.lane=Listings"],
    ["label", "mini/t6", "deck.team=first-dollar-race", "deck.role=lane", "deck.lane=Shipping"],
  ]);
  assert.equal(dropPlan(model, terms, { kind: "space", id: "spEmpty" }, { kind: "team", slug: "first-dollar-race" }), null);
});

test("once a joined space's labels land, its agent is a lane and the space leaves the list", async () => {
  const { dropPlan } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const spaces = [...SPACES, { id: "mini/spPrint", name: "Print shop", machine: "mini" }];
  const terms = [...TERMS, term("mini/t5", "spPrint", "Print shop / Listings")];
  const m = buildSidebar({ spaces, terminals: terms });
  const plan = dropPlan(m, terms, { kind: "space", id: "mini/spPrint" }, { kind: "team", slug: "first-dollar-race" });
  const relabel = terms.map((t) => {
    const c = plan.changes.find((x) => x.terminal === t.address);
    return c ? { ...t, labels: { ...t.labels, ...c.labels } } : t;
  });
  const after = buildSidebar({ spaces, terminals: relabel });
  assert.deepEqual(after.teams[0].lanes.map((l) => l.name), ["templates", "Readflow", "vimos", "Listings"]);
  assert.ok(!after.spaces.some((s) => s.id === "mini/spPrint"));
});

test("dropping a solo agent on a team labels just that agent", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  const plan = dropPlan(m, TERMS, { kind: "agent", address: "t3f" }, { kind: "team", slug: "first-dollar-race" });
  assert.deepEqual(plan.changes.map(labelArgs), [["label", "t3f", "deck.team=first-dollar-race", "deck.role=lane", "deck.lane=Train tab redesign"]]);
  assert.equal(plan.confirm, null);
  // A solo agent or space dropped back among the spaces does nothing.
  assert.equal(dropPlan(m, TERMS, { kind: "agent", address: "t3f" }, { kind: "spaces" }), null);
  assert.equal(dropPlan(m, TERMS, { kind: "space", id: "spChains" }, { kind: "spaces" }), null);
});

test("dropping a lane among the spaces clears its three team labels, and it returns to its space", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  const plan = dropPlan(m, TERMS, { kind: "lane", address: "dev/t1v", team: "first-dollar-race" }, { kind: "spaces" });
  assert.equal(plan.confirm, null);
  assert.deepEqual(plan.changes.map(labelArgs), [["label", "dev/t1v", "deck.team=", "deck.role=", "deck.lane="]]);
  // hc label treats "k=" as removing k: model that.
  const relabel = TERMS.map((t) => (t.address === "dev/t1v" ? { ...t, labels: Object.fromEntries(Object.entries(t.labels).filter(([k]) => !k.startsWith("deck."))) } : t));
  const after = buildSidebar({ spaces: SPACES, terminals: relabel });
  assert.deepEqual(after.teams[0].lanes.map((l) => l.address), ["t6w", "t6z"]);
  assert.deepEqual(after.spaces.find((s) => s.id === "dev/spRace").agents.map((a) => a.address), ["dev/t1v"]);
});

test("a lane dropped on its own team does nothing; on another team it moves there", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  const lane = { kind: "lane", address: "t6z", team: "first-dollar-race" };
  const terms = [...TERMS, term("t8s", "spChains", "chains / 3", {}, { "deck.team": "side-bets", "deck.role": "lane" })];
  assert.equal(dropPlan(m, terms, lane, { kind: "team", slug: "first-dollar-race" }), null);
  assert.deepEqual(dropPlan(m, terms, lane, { kind: "team", slug: "side-bets" }).changes.map(labelArgs), [["label", "t6z", "deck.team=side-bets", "deck.role=lane", "deck.lane=vimos"]]);
});

test("taking the orchestrator out of its team always asks first", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  const orch = { kind: "orchestrator", address: "dev/t1n", team: "first-dollar-race" };
  const out = dropPlan(m, TERMS, orch, { kind: "spaces" });
  assert.match(out.confirm, /orchestrator out of First dollar race/);
  assert.deepEqual(out.changes.map(labelArgs), [["label", "dev/t1n", "deck.team=", "deck.role=", "deck.lane="]]);
  const terms = [...TERMS, term("t8s", "spChains", "chains / 3", {}, { "deck.team": "side-bets", "deck.role": "lane" })];
  const moved = dropPlan(m, terms, orch, { kind: "team", slug: "side-bets" });
  assert.ok(moved.confirm);
  assert.equal(dropPlan(m, TERMS, orch, { kind: "team", slug: "first-dollar-race" }), null);
});

test("a drop on a team grouped by space name labels the whole group, so it stays together and gains the newcomer", async () => {
  const { dropPlan, labelArgs } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const unlabelled = [term("t1", "spA", "chezmoi / 1", { title: "Mac mini" }), term("t2", "spB", "chezmoi / 1", { title: "Sidebar" })];
  const model = { teams: [{ slug: "chezmoi", name: "chezmoi", orchestrator: null, lanes: [{ address: "t1" }, { address: "t2" }] }], spaces: [{ id: "spC", name: "Deck drag teams", agents: [{ address: "t84" }] }] };
  const terms = [...TERMS, ...unlabelled, term("t84", "spC", "Deck drag teams / 1", { title: "Deck sidebar drag-to-team" })];
  const plan = dropPlan(model, terms, { kind: "agent", address: "t84" }, { kind: "team", slug: "chezmoi" });
  assert.equal(plan.confirm, null);
  assert.deepEqual(plan.changes.map(labelArgs), [
    ["label", "t1", "deck.team=chezmoi", "deck.role=lane", "deck.lane=Mac mini"],
    ["label", "t2", "deck.team=chezmoi", "deck.role=lane", "deck.lane=Sidebar"],
    ["label", "t84", "deck.team=chezmoi", "deck.role=lane", "deck.lane=Deck sidebar drag-to-team"],
  ]);
  // A whole space too; a member dropped back on its own group does nothing.
  assert.deepEqual(dropPlan(model, terms, { kind: "space", id: "spC" }, { kind: "team", slug: "chezmoi" }).changes.map((c) => c.terminal), ["t1", "t2", "t84"]);
  assert.equal(dropPlan(model, terms, { kind: "lane", address: "t1", team: "chezmoi" }, { kind: "team", slug: "chezmoi" }), null);
  // A team in neither the labels nor the model takes nothing.
  assert.equal(dropPlan(model, terms, { kind: "agent", address: "t84" }, { kind: "team", slug: "nowhere" }), null);
});

test("a leftover label on a finished terminal doesn't stop the group's members being labelled with the newcomer", async () => {
  const { dropPlan } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  // t0 is an exited agent's shell that kept deck.team=chezmoi from an earlier drop; the sidebar ignores it.
  const stale = { ...term("t0", "spA", "chezmoi / 2", { agent: false, status: null }, { "deck.team": "chezmoi", "deck.role": "lane" }), state: "exited" };
  const terms = [...TERMS, stale, term("t1", "spA", "chezmoi / 1", { title: "Mac mini" }), term("t2", "spB", "chezmoi / 1", { title: "Sidebar" }), term("t84", "spC", "Deck drag teams / 1", { title: "Deck chat" })];
  const model = { teams: [{ slug: "chezmoi", name: "chezmoi", orchestrator: null, lanes: [{ address: "t1" }, { address: "t2" }] }], spaces: [{ id: "spC", name: "Deck drag teams", agents: [{ address: "t84" }] }] };
  const plan = dropPlan(model, terms, { kind: "agent", address: "t84" }, { kind: "team", slug: "chezmoi" });
  assert.deepEqual(plan.changes.map((c) => c.terminal), ["t1", "t2", "t84"]);
  // A labelled team's lanes already carry the label: only the newcomer changes.
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS });
  assert.deepEqual(dropPlan(m, TERMS, { kind: "agent", address: "t3f" }, { kind: "team", slug: "first-dollar-race" }).changes.map((c) => c.terminal), ["t3f"]);
});

test("a lane of a team grouped by space name has no labels to clear, so dropping it among the spaces does nothing", async () => {
  const { dropPlan } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const unlabelled = [term("t1", "spA", "chezmoi / 1", { title: "Mac mini" })];
  const model = { teams: [{ slug: "chezmoi", name: "chezmoi", orchestrator: null, lanes: [{ address: "t1" }] }], spaces: [] };
  const terms = [...TERMS, ...unlabelled];
  assert.equal(dropPlan(model, terms, { kind: "lane", address: "t1", team: "chezmoi" }, { kind: "spaces" }), null);
  // It can still join a labelled team.
  assert.equal(dropPlan(model, terms, { kind: "lane", address: "t1", team: "chezmoi" }, { kind: "team", slug: "first-dollar-race" }).changes[0].labels["deck.team"], "first-dollar-race");
});

test("filterByMachine drops an orchestrator on another machine, so the team row opens a local lane", async () => {
  const { filterByMachine } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const m = buildSidebar({ spaces: SPACES, terminals: TERMS, asks: { "first-dollar-race": parseQueue(QUEUE) } });
  const mac = filterByMachine(m, null);
  assert.equal(mac.teams[0].orchestrator, null);
  assert.equal(filterByMachine(m, "dev").teams[0].orchestrator.address, "dev/t1n");
});

test("a space name with two or more agents becomes a team; the rest stay spaces, grouped by name", async () => {
  const { projectGroups } = await import("../../dot_config/herdr-app/mods/deck/lib/sidebar.js");
  const spaces = [
    { id: "a", name: "chezmoi", machine: null },
    { id: "b", name: "chains", machine: null },
    { id: "c", name: "chezmoi", machine: null },
    { id: "d", name: "scratch", machine: null },
    { id: "e", name: "scratch", machine: null },
    { id: "f", name: "chezmoi", machine: "dev" },
  ];
  const terms = [term("t1", "a", "chezmoi / 1", { title: "Mac mini" }), term("t2", "b", "chains / 1"), term("t3", "c", "chezmoi / 1", { title: "Sidebar", status: "working" })];
  const m = buildSidebar({ spaces, terminals: terms });
  assert.deepEqual(m.teams.map((t) => [t.slug, t.orchestrator, t.lanes.map((l) => l.name), t.working]), [["chezmoi", null, ["Mac mini", "Sidebar"], 1]]);
  assert.deepEqual(m.spaces.map((s) => s.id), ["b", "d", "e", "f"]);
  assert.deepEqual(projectGroups(m.spaces).map((g) => [g.name, g.machine, g.spaces.map((s) => s.id)]), [
    ["chains", null, ["b"]], ["scratch", null, ["d", "e"]], ["chezmoi", "dev", ["f"]],
  ]);
  assert.deepEqual(agentOrder(m), ["t1", "t3", "t2"]);
  assert.deepEqual(needsList(m), ["t1", "t2"]);
});
