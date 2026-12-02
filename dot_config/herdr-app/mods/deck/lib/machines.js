// Parse `hc machine ls --json`. Real output with no machines: {"machines":[]}.
// Entry fields are not observable on this host, so be tolerant of name/online/agents spellings.

/** @returns {{name:string, online:boolean, agents:number}[]} */
export function parseMachines(stdout, code) {
  if (code !== 0 || !String(stdout ?? "").trim()) return [];
  let j;
  try { j = JSON.parse(stdout); } catch { return []; }
  const list = Array.isArray(j) ? j : Array.isArray(j?.machines) ? j.machines : [];
  return list.filter((m) => m && typeof m === "object").map((m) => {
    const name = String(m.name ?? m.host ?? m.alias ?? "");
    const st = String(m.status ?? m.state ?? "").toLowerCase();
    const online = typeof m.online === "boolean" ? m.online
      : typeof m.connected === "boolean" ? m.connected
      : st ? ["online", "connected", "ok", "up", "ready"].includes(st) : false;
    const a = m.agents ?? m.terminals ?? m.agent_count ?? 0;
    return { name, online, agents: Array.isArray(a) ? a.length : Number(a) || 0 };
  }).filter((m) => m.name);
}

/**
 * Live agents per machine, from their addresses ("dev/t1n" -> "dev"); this computer's are skipped.
 * `hc machine ls` reports no count, so this is where the panel's numbers come from.
 * @returns {Map<string, number>}
 */
export function agentCounts(list) {
  const out = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    const s = String(a?.address ?? "");
    const i = s.indexOf("/");
    if (i > 0) out.set(s.slice(0, i), (out.get(s.slice(0, i)) ?? 0) + 1);
  }
  return out;
}

/** The machine rows with `agents` replaced by the live count. */
export function withAgentCounts(machines, list) {
  const counts = agentCounts(list);
  return machines.map((m) => ({ ...m, agents: counts.get(m.name) ?? 0 }));
}
