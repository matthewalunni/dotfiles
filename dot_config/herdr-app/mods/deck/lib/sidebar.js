// The Slack-style sidebar's model: terminals grouped into teams (an
// orchestrator plus its lanes, across spaces and machines) and solo spaces
// (agents you drive yourself). Pure; no herdr imports.
//
// A terminal joins a team by label, set by whoever launched it (race launch)
// or by hand with `hc label <t> deck.team=<slug> deck.role=orchestrator|lane`:
//   deck.team   the team's slug, e.g. "first-dollar-race"
//   deck.role   "orchestrator" (the team row opens it) or "lane"
//   deck.lane   the lane's short name (else its tab's name)
//   deck.asks   on the orchestrator: a shell command printing the team's ask
//               queue in `race queue` form, run on the orchestrator's machine
// Terminals without deck.team are solo.

export const TEAM = "deck.team";
export const ROLE = "deck.role";
export const LANE = "deck.lane";
export const ASKS = "deck.asks";

const STATUSES = new Set(["working", "blocked", "done", "idle"]);

/** The machine in a terminal address ("dev/t1n" -> "dev"), null for this computer. */
export function machineOf(address) {
  const s = String(address ?? "");
  const i = s.indexOf("/");
  return i > 0 ? s.slice(0, i) : null;
}

/** The status word, wherever this copy of terminals() put it. */
export function statusOf(t) {
  const raw = typeof t?.status === "string" ? t.status : t?.status?.state ?? t?.report?.state ?? null;
  return STATUSES.has(raw) ? raw : null;
}

/** The agent's own one-line report, or "". */
export function msgOf(t) {
  const m = t?.report?.msg ?? (typeof t?.status === "object" ? t?.status?.msg : null);
  return typeof m === "string" ? m.trim() : "";
}

/** A live terminal running an agent (one that reports a status). */
export function isAgent(t) {
  if (!t || (t.state && t.state !== "live")) return false;
  return Boolean(t.program?.agent) || statusOf(t) != null;
}

/** The spaces() id a terminal sits in: its herdr.space label, machine-qualified for a remote one. */
export function spaceIdOf(t) {
  const label = t?.labels?.["herdr.space"];
  if (!label) return null;
  const m = machineOf(t.address);
  return m && !String(label).startsWith(m + "/") ? `${m}/${label}` : String(label);
}

/** The tab id a terminal sits in (herdr.tab), machine-qualified for a remote one, like spaceIdOf. */
export function tabIdOf(t) {
  const label = t?.labels?.["herdr.tab"];
  if (!label) return null;
  const m = machineOf(t.address);
  return m && !String(label).startsWith(m + "/") ? `${m}/${label}` : String(label);
}

/** "Tab" of a `where` label ("Space / Tab"), or "". */
function tabOf(t) {
  const w = String(t?.labels?.where ?? "");
  const i = w.lastIndexOf(" / ");
  return i >= 0 ? w.slice(i + 3) : "";
}

/** A readable name for a slug: "first-dollar-race" -> "First dollar race". */
export function titleOf(slug) {
  const s = String(slug ?? "").replace(/[-_]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Team";
}

/**
 * `race queue` text -> its asks. A line opening an ask reads
 * "q12  URGENT templates  [blocker/account]  ~5.0min  open"; continuation lines are indented.
 * @param {string} text @returns {{ id: string, lane: string, urgent: boolean, minutes: number|null }[]}
 */
export function parseQueue(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = /^(q\d+)\s+(URGENT\s+)?(\S+)\s+\[[^\]]*\](?:\s+~([\d.]+)\s*min)?/.exec(line);
    if (m) out.push({ id: m[1], lane: m[3], urgent: Boolean(m[2]), minutes: m[4] != null ? Number(m[4]) : null });
  }
  return out;
}

/** Same lane name, loosely ("Paid gap" and "paid-gap" match). */
const laneKey = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * @typedef {{ address: string, name: string, status: string|null, msg: string, machine: string|null, asks: number, urgent: boolean, waits: boolean }} Row
 * @typedef {{ slug: string, name: string, orchestrator: Row|null, lanes: Row[], asks: number, urgent: boolean, minutes: number, working: number, askCmd: string|null }} Team
 * @typedef {{ id: string, name: string, machine: string|null, project: string, projectName: string, agents: Row[] }} Space
 */

/**
 * The sidebar: teams first (in the order their first terminal appears), then
 * every space that holds a solo agent or no team terminal at all, in spaces()
 * order except that spaces sharing a name (on one machine) are moved together.
 * @param {{ spaces: any[], terminals: any[], asks?: Record<string, ReturnType<typeof parseQueue>> }} input
 * @returns {{ teams: Team[], spaces: Space[] }}
 */
export function buildSidebar({ spaces, terminals, asks = {} }) {
  const sp = Array.isArray(spaces) ? spaces : [];
  const ts = (Array.isArray(terminals) ? terminals : []).filter(isAgent);
  const spaceName = new Map(sp.map((s) => [s.id, s.name]));
  const teams = new Map();
  const teamSpaces = new Set();
  const solo = new Map();

  for (const t of ts) {
    const slug = t.labels?.[TEAM];
    const status = statusOf(t);
    const base = { address: t.address, status, msg: msgOf(t), machine: machineOf(t.address), space: spaceIdOf(t), tab: tabIdOf(t), asks: 0, urgent: false };
    if (slug) {
      if (!teams.has(slug)) teams.set(slug, { slug, name: titleOf(slug), orchestrator: null, lanes: [], asks: 0, urgent: false, minutes: 0, working: 0, askCmd: null });
      const team = teams.get(slug);
      const sid = spaceIdOf(t);
      if (sid) teamSpaces.add(sid);
      if (t.labels?.[ROLE] === "orchestrator" && !team.orchestrator) {
        team.orchestrator = { ...base, name: "orchestrator", waits: status === "blocked" };
        team.askCmd = t.labels?.[ASKS] || null;
        const sname = sid ? spaceName.get(sid) : null;
        if (sname) team.name = String(sname).replace(/\s*·.*$/, "");
      } else {
        const name = t.labels?.[LANE] || tabOf(t) || t.title || t.address;
        team.lanes.push({ ...base, name, waits: status === "blocked" });
        if (status === "working") team.working++;
      }
    } else {
      const sid = spaceIdOf(t);
      if (!sid) continue;
      if (!solo.has(sid)) solo.set(sid, []);
      solo.get(sid).push({ ...base, name: t.title || tabOf(t) || t.address, waits: status === "blocked" || status === "done" });
    }
  }

  for (const team of teams.values()) {
    const q = asks[team.slug] ?? [];
    team.asks = q.length;
    team.urgent = q.some((a) => a.urgent);
    team.minutes = q.reduce((n, a) => n + (a.minutes ?? 0), 0);
    for (const lane of team.lanes) {
      const mine = q.filter((a) => laneKey(a.lane) === laneKey(lane.name));
      lane.asks = mine.length;
      lane.urgent = mine.some((a) => a.urgent);
      if (lane.asks) lane.waits = true;
    }
  }

  // Spaces with the same name (unnamed ones take their repo's) sit together, where the first one was.
  const byProject = new Map();
  for (const s of sp) {
    const agents = solo.get(s.id) ?? [];
    if (!agents.length && teamSpaces.has(s.id)) continue;
    const key = `${s.machine ?? ""}:${String(s.name ?? "").trim().toLowerCase()}`;
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push({ id: s.id, name: s.name, machine: s.machine ?? null, project: key, projectName: s.name, agents });
  }

  // A space name with two or more agents is a team too: no orchestrator (its row
  // opens the first agent), every agent a lane. Its spaces leave the space list.
  const spaceTeams = [];
  const spacesOut = [];
  for (const group of byProject.values()) {
    const agents = group.flatMap((s) => s.agents);
    if (agents.length < 2) {
      spacesOut.push(...group);
      continue;
    }
    const { name, machine } = group[0];
    const slug = machine ? `${name} · ${machine}` : String(name);
    if (teams.has(slug)) {
      spacesOut.push(...group);
      continue;
    }
    spaceTeams.push({ slug, name: String(name), orchestrator: null, lanes: agents, asks: 0, urgent: false, minutes: 0, working: agents.filter((a) => a.status === "working").length, askCmd: null });
  }
  return { teams: [...teams.values(), ...spaceTeams], spaces: spacesOut };
}

/**
 * Consecutive spaces of one project, in model order (buildSidebar keeps them adjacent).
 * @param {Space[]} spaces @returns {{ key: string, name: string, machine: string|null, spaces: Space[] }[]}
 */
export function projectGroups(spaces) {
  const out = [];
  for (const s of spaces) {
    const last = out[out.length - 1];
    const key = s.project ?? `space:${s.id}`;
    if (last && last.key === key) last.spaces.push(s);
    else out.push({ key, name: s.projectName ?? s.name, machine: s.machine ?? null, spaces: [s] });
  }
  return out;
}

/** Every terminal the sidebar lists, top to bottom (agent.next walks this order). */
export function agentOrder(model) {
  const out = [];
  for (const t of model.teams) {
    if (t.orchestrator) out.push(t.orchestrator.address);
    for (const l of t.lanes) out.push(l.address);
  }
  for (const s of model.spaces) for (const a of s.agents) out.push(a.address);
  return out;
}

/**
 * What needs you, most urgent first: lanes with an urgent ask, then lanes with
 * any ask, then blocked or finished solo agents. Addresses.
 */
export function needsList(model) {
  const urgent = [], asked = [], solo = [];
  for (const t of model.teams) {
    // Asks no lane row matches (an unlabelled or off-filter lane) belong to the team row.
    const lead = t.orchestrator ?? t.lanes[0] ?? null;
    if (t.orchestrator?.waits) urgent.push(t.orchestrator.address);
    else if (lead && unmatched(t) > 0) asked.push(lead.address);
    for (const l of t.lanes) (l.urgent ? urgent : l.waits ? asked : []).push(l.address);
  }
  for (const s of model.spaces) for (const a of s.agents) if (a.waits) solo.push(a.address);
  return [...urgent, ...asked, ...solo];
}

/** A team's asks that no lane row carries. */
const unmatched = (t) => Math.max(0, t.asks - t.lanes.reduce((n, l) => n + l.asks, 0));

/**
 * How many things need you, by the same rows needsList walks: each lane's asks
 * (or 1 for a blocked lane without one), the team's unmatched asks, a waiting
 * orchestrator, and each solo agent waiting.
 */
export function needsCount(model) {
  let n = 0;
  for (const t of model.teams) {
    n += unmatched(t) + (t.orchestrator?.waits ? 1 : 0);
    for (const l of t.lanes) n += l.asks || (l.waits ? 1 : 0);
  }
  for (const s of model.spaces) for (const a of s.agents) if (a.waits) n++;
  return n;
}

/** The next address in `list` after `current` (wrapping), or the first. */
export function nextAfter(list, current) {
  if (!list.length) return null;
  const i = list.indexOf(current);
  return list[(i + 1) % list.length] ?? list[0];
}

/** Whether a focused terminal (machine-qualified: qualifyTerminal) is this row's address. */
export function sameTerminal(focused, address) {
  return Boolean(focused && address) && String(focused) === String(address);
}

/**
 * focused()'s terminal, machine-qualified like terminals() addresses: a bare id
 * in a remote space ("dev/sp…") becomes "dev/t1n"; a local one stays "t1n".
 * @param {string|null|undefined} terminal @param {string|null|undefined} space
 */
export function qualifyTerminal(terminal, space) {
  if (!terminal) return null;
  const t = String(terminal);
  if (t.includes("/")) return t;
  const m = machineOf(space);
  return m ? `${m}/${t}` : t;
}

/** Every row in the model with the team it belongs to (null for solo agents). */
function rows(model) {
  const out = [];
  for (const t of model.teams) {
    if (t.orchestrator) out.push(t.orchestrator);
    out.push(...t.lanes);
  }
  for (const s of model.spaces) out.push(...s.agents);
  return out;
}

/**
 * Per machine (null: this computer): its agents, how many are working, and
 * how many things on it need you (a lane's asks, else 1 for a row that waits).
 * @returns {Map<string|null, { agents: number, working: number, needs: number }>}
 */
export function machineStats(model) {
  const out = new Map();
  for (const r of rows(model)) {
    const m = r.machine ?? null;
    if (!out.has(m)) out.set(m, { agents: 0, working: 0, needs: 0 });
    const s = out.get(m);
    s.agents++;
    if (r.status === "working") s.working++;
    if (r.asks) s.needs += r.asks;
    else if (r.waits) s.needs++;
  }
  return out;
}

/**
 * The model as seen from one machine (undefined: all of them). A team stays
 * while its orchestrator or any lane runs there; it keeps only those lanes,
 * and its asks become theirs. Spaces stay when they live there.
 */
export function filterByMachine(model, machine) {
  if (machine === undefined) return model;
  const here = (r) => (r?.machine ?? null) === machine;
  const teams = [];
  for (const t of model.teams) {
    const lanes = t.lanes.filter(here);
    const lead = here(t.orchestrator);
    if (!lanes.length && !lead) continue;
    // The orchestrator only when it runs there: off-machine, the team row opens a local lane.
    teams.push({ ...t, orchestrator: lead ? t.orchestrator : null, lanes, asks: lanes.reduce((n, l) => n + l.asks, 0), urgent: lanes.some((l) => l.urgent), working: lanes.filter((l) => l.status === "working").length });
  }
  return { teams, spaces: model.spaces.filter((s) => (s.machine ?? null) === machine) };
}

/** Where the Teams sidebar publishes what the conversation keys walk (views/sidebar.js writes, views/bar.js reads). */
export const NAV_KEY = "deck.sidebar.nav";
/** ⌘K (views/bar.js) sets this to a new value; the Teams sidebar takes the keyboard when it changes. */
export const FOCUS_ASK_KEY = "deck.sidebar.focusAsk";

/**
 * One step through `list` from the focused terminal: dir 1 down, -1 up, wrapping.
 * Not in the list: down starts at the top, up at the bottom. Null when empty.
 * @param {string[]} list @param {string|null} current @param {1|-1} dir
 */
export function step(list, current, dir) {
  if (!Array.isArray(list) || !list.length) return null;
  const i = list.findIndex((a) => sameTerminal(current, a));
  if (i < 0) return dir > 0 ? list[0] : list[list.length - 1];
  return list[(i + dir + list.length) % list.length];
}

/** A keys.json "deck.chat:<dir>" command -> { dir, needs }, or null. */
export function chatCommand(cmd) {
  const m = /^chat:(next|prev)(-needs)?$/.exec(String(cmd ?? "").trim());
  return m ? { dir: m[1] === "next" ? 1 : -1, needs: Boolean(m[2]) } : null;
}

// ---------- drag and drop (views/sidebar.js) ----------
// A drag carries what was picked up:
//   { kind: "space", id }                  a solo space: all its agents
//   { kind: "agent", address }             one solo agent
//   { kind: "lane", address, team }        a team's lane
//   { kind: "orchestrator", address, team }
// and lands on { kind: "team", slug } (a team's row or one of its lanes) or
// { kind: "spaces" } (any solo space row). Labels are the source of truth, so a
// drop only changes deck.* labels; buildSidebar regroups from them.

/** A lane's name for a terminal joining a team: its tab's name, or its title when the tab is unnamed ("1"). */
export function laneNameOf(t) {
  const tab = tabOf(t);
  if (tab && !/^\d+$/.test(tab)) return tab;
  return String(t?.title ?? "").trim() || tab || String(t?.address ?? "");
}

/** The labels that put a terminal in a team as a lane. */
export function joinLabels(slug, t) {
  return { [TEAM]: slug, [ROLE]: "lane", [LANE]: laneNameOf(t) };
}

/** The labels that take a terminal out of its team (an empty value clears a label). */
export function leaveLabels() {
  return { [TEAM]: "", [ROLE]: "", [LANE]: "" };
}

/** `hc` arguments that apply one label change: ["label", "dev/t1v", "deck.team=…", …]. */
export function labelArgs(change) {
  return ["label", change.terminal, ...Object.entries(change.labels).map(([k, v]) => `${k}=${v}`)];
}

/**
 * What dropping `drag` on `target` does: the label changes (one per terminal,
 * addresses machine-qualified as terminals() gives them) and, when it would take
 * an orchestrator out of its team, the question to confirm first. Null: nothing to do.
 * @param {{ teams: Team[], spaces: Space[] }} model  buildSidebar's (unfiltered) model
 * @param {any[]} terminals  terminals(), for tab names
 * @returns {{ changes: { terminal: string, labels: Record<string, string> }[], confirm: string|null, summary: string }|null}
 */
export function dropPlan(model, terminals, drag, target) {
  if (!drag || !target) return null;
  const all = Array.isArray(terminals) ? terminals : [];
  const byAddress = new Map(all.map((t) => [t.address, t]));
  // Only a labelled terminal can leave a team: one grouped some other way has no labels to clear.
  const labelled = (address) => Boolean(byAddress.get(address)?.labels?.[TEAM]);
  const team = target.kind === "team" ? model.teams.find((t) => t.slug === target.slug) : null;
  const teamName = team?.name ?? titleOf(target.slug);
  // A team grouped some other way (by space name) becomes a labelled one on its
  // first drop: every member not yet labelled into it is labelled along with the
  // newcomers, so the group stays whole instead of a one-lane team splitting off.
  // (Per member, not "does any terminal carry the slug": a finished shell can keep
  // an old label the sidebar ignores.) A labelled team's members already carry it.
  const unlabelled = target.kind === "team" && !all.some((t) => t.labels?.[TEAM] === target.slug);
  const members = team ? [team.orchestrator, ...team.lanes].filter(Boolean).map((r) => r.address).filter((a) => byAddress.get(a)?.labels?.[TEAM] !== target.slug) : [];
  const join = (slug, addresses) =>
    [...new Set([...members, ...addresses])].map((a) => ({ terminal: a, labels: joinLabels(slug, byAddress.get(a) ?? { address: a }) }));
  if (target.kind === "team") {
    if (!target.slug || (unlabelled && !team)) return null;
    if (drag.kind === "space") {
      const s = model.spaces.find((x) => x.id === drag.id);
      const addresses = (s?.agents ?? []).map((a) => a.address);
      if (!addresses.length) return null;
      return { changes: join(target.slug, addresses), confirm: null, summary: `${s.name} joined ${teamName}` };
    }
    if (drag.team === target.slug) return null;
    if (drag.kind === "agent" || drag.kind === "lane") return { changes: join(target.slug, [drag.address]), confirm: null, summary: `Moved to ${teamName}` };
    if (drag.kind === "orchestrator") {
      return { changes: join(target.slug, [drag.address]), confirm: `Move ${titleOf(drag.team)}'s orchestrator into ${teamName} as a lane?`, summary: `Orchestrator moved to ${teamName}` };
    }
    return null;
  }
  if (target.kind === "spaces") {
    if (!labelled(drag.address)) return null;
    if (drag.kind === "lane") return { changes: [{ terminal: drag.address, labels: leaveLabels() }], confirm: null, summary: `Left ${titleOf(drag.team)}` };
    if (drag.kind === "orchestrator") {
      return { changes: [{ terminal: drag.address, labels: leaveLabels() }], confirm: `Take the orchestrator out of ${titleOf(drag.team)}? The team loses its asks queue.`, summary: `Orchestrator left ${titleOf(drag.team)}` };
    }
  }
  return null;
}
