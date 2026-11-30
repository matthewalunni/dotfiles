// Neovim-style keys for the Teams sidebar (views/sidebar.js). Pure: a key and
// the lines on screen in, the new cursor state and what to do out.
//
// Lines are what the sidebar draws, top to bottom:
//   { kind, address?, fold?, parent?, waits?, working?, match? }
// kind: "needs" | "working" | "section" | "team" | "lanes" | "lane" | "space" | "agent" | "open" | "add"
// fold: the fold key the line opens/closes (section heads, a team's lanes row)
// parent: the index of the line above it in the tree (lane -> team, agent -> space)

/** @typedef {{ cursor: number, count: string, prefix: string }} VimState */
/** @typedef {{ key: string, shift?: boolean, ctrl?: boolean }} VimInput */

export const initialVim = () => ({ cursor: 0, count: "", prefix: "" });

const clamp = (i, n) => Math.max(0, Math.min(n - 1, i));

/** The next line after (dir 1) or before (dir -1) `from` that passes `test`, or `from`. */
function seek(lines, from, dir, test) {
  for (let i = from + dir; i >= 0 && i < lines.length; i += dir) if (test(lines[i])) return i;
  return from;
}

/** The fold a line controls: its own, else its parent's (a lane folds its team's lanes; an agent its space). */
export function foldOf(lines, i) {
  const l = lines[i];
  if (!l) return null;
  if (l.fold) return l.fold;
  if (l.parent != null) return lines[l.parent]?.fold ?? lines[l.parent + 1]?.fold ?? null;
  return null;
}

/**
 * One key in normal mode.
 * @param {VimState} st @param {VimInput} input @param {any[]} lines @param {number} [page] lines on screen
 * @returns {{ state: VimState, action: null | { type: string, [k: string]: any } }}
 */
export function vimKey(st, input, lines, page = 20) {
  const n = lines.length;
  const key = String(input?.key ?? "");
  const shift = Boolean(input?.shift);
  const ctrl = Boolean(input?.ctrl);
  const cursor = clamp(st.cursor, Math.max(n, 1));
  const done = (next, action = null) => ({ state: { cursor: clamp(next, Math.max(n, 1)), count: "", prefix: "" }, action });
  const times = Math.max(1, Number(st.count) || 1);

  // A count: 1-9 start one, 0 only continues it.
  if (!ctrl && !st.prefix && /^[0-9]$/.test(key) && !(key === "0" && !st.count)) {
    return { state: { cursor, count: st.count + key, prefix: "" }, action: null };
  }

  // Two-key commands.
  if (st.prefix === "g") {
    if (key === "g" && !shift) return done(st.count ? Number(st.count) - 1 : 0);
    return done(cursor);
  }
  if (st.prefix === "z") {
    const fold = foldOf(lines, cursor);
    if (key === "m" && shift) return done(cursor, { type: "foldAll", open: false });
    if (key === "r" && shift) return done(cursor, { type: "foldAll", open: true });
    if (key === "a" && fold) return done(cursor, { type: "fold", key: fold, open: null });
    if (key === "c" && fold) return done(cursor, { type: "fold", key: fold, open: false });
    if (key === "o" && fold) return done(cursor, { type: "fold", key: fold, open: true });
    return done(cursor);
  }
  if (st.prefix === "]" || st.prefix === "[") {
    const dir = st.prefix === "]" ? 1 : -1;
    const test = key === "n" ? (l) => l.waits : key === "w" ? (l) => l.working : null;
    if (!test) return done(cursor);
    let at = cursor;
    for (let i = 0; i < times; i++) at = seek(lines, at, dir, test);
    return done(at);
  }

  if (ctrl && key === "d") return done(cursor + Math.max(1, Math.floor(page / 2)) * times);
  if (ctrl && key === "u") return done(cursor - Math.max(1, Math.floor(page / 2)) * times);
  if (ctrl) return done(cursor);

  switch (key) {
    case "j":
    case "down":
      return done(cursor + times);
    case "k":
    case "up":
      return done(cursor - times);
    case "g":
      if (shift) return done(st.count ? Number(st.count) - 1 : n - 1);
      return { state: { cursor, count: st.count, prefix: "g" }, action: null };
    case "z":
    case "]":
    case "[":
      return { state: { cursor, count: st.count, prefix: key }, action: null };
    case "enter":
    case "l":
      return done(cursor, { type: "open", index: cursor });
    case "o":
      return done(cursor, { type: "preview", index: cursor });
    case "h": {
      const l = lines[cursor];
      if (l?.parent != null) return done(l.parent);
      if (l?.fold) return done(cursor, { type: "fold", key: l.fold, open: false });
      return done(cursor);
    }
    case "n": {
      let at = cursor;
      for (let i = 0; i < times; i++) at = seek(lines, at, shift ? -1 : 1, (l) => l.match);
      return done(at);
    }
    case "/":
      return done(cursor, { type: "search" });
    case "m":
      return done(cursor, { type: "machine", n: st.count ? Number(st.count) : null });
    case "escape":
    case "q":
      return done(cursor, { type: "leave" });
    default:
      return done(cursor);
  }
}

/** What the footer shows while a command is half typed (Vim's showcmd), e.g. "3", "g", "2]". */
export const pending = (st) => `${st.count}${st.prefix}`;

/**
 * The gutter number for line i: the distance from the cursor (relativenumber),
 * and on the cursor line its own number, counted from 1 (number).
 */
export const gutter = (i, cursor) => (i === cursor ? String(i + 1) : String(Math.abs(i - cursor)));
