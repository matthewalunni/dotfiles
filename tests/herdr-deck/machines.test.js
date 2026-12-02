import test from "node:test";
import assert from "node:assert/strict";
import { parseMachines, agentCounts, withAgentCounts } from "../../dot_config/herdr-app/mods/deck/lib/machines.js";

// Real `hc machine ls --json` with none added prints {"machines":[]}; entry fields below are assumed.
test("parses machines", () => {
  const out = JSON.stringify({ machines: [
    { name: "mac-mini", status: "online", agents: 2 },
    { name: "build-box", online: false } ] });
  assert.deepEqual(parseMachines(out, 0), [
    { name: "mac-mini", online: true, agents: 2 }, { name: "build-box", online: false, agents: 0 }]);
});
test("empty list", () => assert.deepEqual(parseMachines('{"machines":[]}', 0), []));
test("bad output means none", () => {
  assert.deepEqual(parseMachines("", 0), []);
  assert.deepEqual(parseMachines("not json", 0), []);
  assert.deepEqual(parseMachines('{"machines":[{"name":"mac-mini"}]}', 1), []);
  assert.deepEqual(parseMachines("null", 0), []);
  assert.deepEqual(parseMachines('{"machines":"x"}', 0), []);
});

// `hc machine ls` reports no agent count, so the panel counts live agents by address prefix.
test("counts agents per machine from their addresses", () => {
  const counts = agentCounts([
    { address: "dev/t1n" }, { address: "dev/t1t" }, { address: "mini/t2" }, { address: "t3b" }, null, {},
  ]);
  assert.equal(counts.get("dev"), 2);
  assert.equal(counts.get("mini"), 1);
  assert.equal(counts.get("nope") ?? 0, 0);
});
test("no agents list counts nothing", () => assert.equal(agentCounts(undefined).size, 0));

test("machine rows take their count from live agents", () => {
  const rows = withAgentCounts([{ name: "dev", online: true, agents: 0 }, { name: "mini", online: false, agents: 0 }],
    [{ address: "dev/t1" }, { address: "dev/t2" }, { address: "mini/t3" }]);
  assert.deepEqual(rows, [{ name: "dev", online: true, agents: 2 }, { name: "mini", online: false, agents: 1 }]);
});
