import test from "node:test";
import assert from "node:assert/strict";
import { vimKey, initialVim, foldOf, pending, gutter } from "../../dot_config/herdr-app/mods/deck/lib/sidebarkeys.js";

// needs, working, Teams head, team, lanes row, 3 lanes, space head, 2 agents, add
const LINES = [
  { kind: "needs" },
  { kind: "working" },
  { kind: "section", fold: "teams" },
  { kind: "team", address: "dev/t1n" },
  { kind: "lanes", fold: "lanes:race", parent: 3 },
  { kind: "lane", address: "dev/t1v", parent: 3, waits: true },
  { kind: "lane", address: "t6w", parent: 3, working: true, match: true },
  { kind: "lane", address: "t6z", parent: 3, waits: true },
  { kind: "space", fold: "space:chains" },
  { kind: "agent", address: "t3f", parent: 8, waits: true, match: true },
  { kind: "agent", address: "t9x", parent: 8, working: true },
  { kind: "add" },
];
const press = (keys, st = initialVim()) => {
  let action = null;
  for (const k of keys) ({ state: st, action } = vimKey(st, typeof k === "string" ? { key: k } : k, LINES, 10));
  return { st, action };
};

test("j / k move by one, with a count, and stop at the ends", () => {
  assert.equal(press(["j"]).st.cursor, 1);
  assert.equal(press(["5", "j"]).st.cursor, 5);
  assert.equal(press(["1", "2", "j"]).st.cursor, 11);
  assert.equal(press(["9", "9", "j"]).st.cursor, 11);
  assert.equal(press(["k"]).st.cursor, 0);
  assert.equal(press(["down", "down", "up"]).st.cursor, 1);
  assert.equal(press(["5", "j", "2", "k"]).st.cursor, 3);
});

test("gg, G and a count before them jump to a line by number", () => {
  assert.equal(press(["G"].map((k) => ({ key: "g", shift: true }))).st.cursor, 11);
  assert.equal(press(["5", "j", "g", "g"]).st.cursor, 0);
  assert.equal(press(["4", { key: "g", shift: true }]).st.cursor, 3);
  assert.equal(press(["7", "g", "g"]).st.cursor, 6);
});

test("ctrl-d / ctrl-u move half a page", () => {
  assert.equal(press([{ key: "d", ctrl: true }]).st.cursor, 5);
  assert.equal(press([{ key: "d", ctrl: true }, { key: "u", ctrl: true }]).st.cursor, 0);
});

test("0 alone is not a count; after a digit it is", () => {
  assert.equal(press(["0"]).st.count, "");
  assert.equal(press(["1", "0", "j"]).st.cursor, 10);
});

test("enter / l open, o previews, / searches, m picks a machine, esc and q leave", () => {
  assert.deepEqual(press(["3", "j", "enter"]).action, { type: "open", index: 3 });
  assert.deepEqual(press(["l"]).action, { type: "open", index: 0 });
  assert.deepEqual(press(["o"]).action, { type: "preview", index: 0 });
  assert.deepEqual(press(["/"]).action, { type: "search" });
  assert.deepEqual(press(["m"]).action, { type: "machine", n: null });
  assert.deepEqual(press(["3", "m"]).action, { type: "machine", n: 3 });
  assert.deepEqual(press(["escape"]).action, { type: "leave" });
  assert.deepEqual(press(["q"]).action, { type: "leave" });
});

test("h goes to the parent, and on a head folds it", () => {
  assert.equal(press(["6", "j", "h"]).st.cursor, 3); // lane -> team
  assert.equal(press(["1", "0", "j", "h"]).st.cursor, 8); // agent -> space
  assert.deepEqual(press(["8", "j", "h"]).action, { type: "fold", key: "space:chains", open: false });
});

test("za / zc / zo fold the line's own fold or its parent's; zM / zR fold everything", () => {
  assert.deepEqual(press(["8", "j", "z", "a"]).action, { type: "fold", key: "space:chains", open: null });
  assert.deepEqual(press(["9", "j", "z", "c"]).action, { type: "fold", key: "space:chains", open: false });
  assert.deepEqual(press(["5", "j", "z", "o"]).action, { type: "fold", key: "lanes:race", open: true });
  assert.deepEqual(press(["3", "j", "z", "a"]).action, null); // a team row folds nothing itself
  assert.deepEqual(press(["z", { key: "m", shift: true }]).action, { type: "foldAll", open: false });
  assert.deepEqual(press(["z", { key: "r", shift: true }]).action, { type: "foldAll", open: true });
  assert.equal(foldOf(LINES, 6), "lanes:race");
});

test("]n / [n jump between what needs you, ]w / [w between working; counts repeat", () => {
  assert.equal(press(["]", "n"]).st.cursor, 5);
  assert.equal(press(["]", "n", "]", "n"]).st.cursor, 7);
  assert.equal(press(["2", "]", "n"]).st.cursor, 7);
  assert.equal(press(["G"].map(() => ({ key: "g", shift: true })).concat(["[", "n"])).st.cursor, 9);
  assert.equal(press(["]", "w"]).st.cursor, 6);
  assert.equal(press(["]", "w", "]", "w"]).st.cursor, 10);
  assert.equal(press(["]", "x"]).st.cursor, 0);
});

test("n / N step between search matches", () => {
  assert.equal(press(["n"]).st.cursor, 6);
  assert.equal(press(["n", "n"]).st.cursor, 9);
  assert.equal(press(["n", "n", { key: "n", shift: true }]).st.cursor, 6);
});

test("showcmd and the relative number gutter", () => {
  assert.equal(pending(press(["3"]).st), "3");
  assert.equal(pending(press(["2", "]"]).st), "2]");
  assert.equal(pending(press(["j"]).st), "");
  assert.equal(gutter(4, 4), "5");
  assert.equal(gutter(1, 4), "3");
  assert.equal(gutter(7, 4), "3");
});
