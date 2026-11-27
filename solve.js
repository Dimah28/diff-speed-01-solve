// Fast drop-in for makefun-diff 1.0.0: returns exactly makefun-diff's patch of
// { old, new } as one string. Same rule as the reference (vendor/makefun-diff
// index.js header): lines cut after every "\n"; common prefix, then common
// suffix, kept; between them Myers's greedy search from the first lines, the
// deletion preferred when a deletion and an insertion reach the same point,
// never past either text's end, no edge-diagonal pruning, every run of equal
// lines followed as far as it goes; the first path to reach both ends is the
// script. Patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
// then each hunk "@ os ol ns nl" with "=" / "-" / "+" lines, 3 kept lines of
// context, runs at most 6 kept lines apart sharing a hunk, deletions before
// insertions in each run, and a line with no trailing newline written with one
// followed by "%".
//
// Speed: the reference keeps a path object (a linked list of components) per
// (d, k) step. This keeps the same search on flat Int32Array V rows instead:
// one integer per diagonal, a snapshot of each d's row for the backtrack, and
// the lines interned to integer ids so every comparison is one int compare.
// No allocation happens inside the search loop.

// Keep / delete / insert, as the patch writes them.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OP = ['=', '-', '+'];

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + 1);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
}

/**
 * The edit script's runs for ai[a0 .. a0+N) into bi[b0 .. b0+M), as
 * [kind, count] pairs in order (kind 0 keep, 1 delete, 2 insert). The
 * forward search is the reference's, step for step: d = 0, 1, 2, ...; k from
 * -d to d in steps of 2; on k the deletion from k-1 or the insertion from
 * k+1, whichever reaches further into the old text, the deletion when both
 * reach one point; a move past the end of either text is no candidate; from
 * the move, every line equal in both is followed as far as it goes; the
 * first (d, k) to reach both ends, smallest k first, is the script.
 */
function diffRuns(ai, bi, a0, b0, N, M) {
  if (N === 0 && M === 0) return [];
  const maxD = N + M;
  const width = 2 * maxD + 3;
  const off = maxD + 1;
  // V holds the previous d's row (x = old lines consumed, -1 = no path).
  // A buffer's slots outside the row it was last written for were never
  // written, so they still hold the initial -1: reads past the row's ends
  // correctly see "no path", as the reference's undefined entries do.
  let V = new Int32Array(width).fill(-1);
  let Vn = new Int32Array(width).fill(-1);
  // snaps[d] is d's row, snap[j] holding diagonal k = j - d.
  const snaps = new Array(maxD + 1);
  let x = 0;
  while (x < N && x < M && ai[a0 + x] === bi[b0 + x]) x++;
  V[off] = x;
  const s0 = new Int32Array(1).fill(-1);
  s0[0] = x;
  snaps[0] = s0;
  if (x >= N && x >= M) return [[KEEP, x]];
  let D = -1;
  let K = 0;
  for (let d = 1; d <= maxD; d++) {
    let found = false;
    for (let k = -d; k <= d; k += 2) {
      const xDel = V[off + k - 1];
      const xIns = V[off + k + 1];
      const canDel = xDel >= 0 && xDel < N;
      const canIns = xIns >= 0 && xIns - (k + 1) < M;
      if (!canDel && !canIns) {
        Vn[off + k] = -1;
        continue;
      }
      // Deletion's post-move x is xDel + 1, insertion's is xIns; the
      // deletion wins when both reach one point.
      let nx = canDel && (!canIns || xDel >= xIns - 1) ? xDel + 1 : xIns;
      let ny = nx - k;
      while (nx < N && ny < M && ai[a0 + nx] === bi[b0 + ny]) {
        nx++;
        ny++;
      }
      Vn[off + k] = nx;
      if (nx >= N && ny >= M) {
        D = d;
        K = k;
        found = true;
        break;
      }
    }
    const snap = new Int32Array(2 * d + 1);
    snap.set(Vn.subarray(off - d, off + d + 1));
    snaps[d] = snap;
    const tmp = V;
    V = Vn;
    Vn = tmp;
    if (found) break;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N, M) on diagonal K, remaking each step's choice from
  // the snapshots with the forward rule, then walking the snake back.
  const rev = [];
  let cx = N;
  let cy = M;
  let k = K;
  for (let d = D; d >= 1; d--) {
    const snap = snaps[d - 1];
    const od = d - 1;
    const jDel = k - 1 + od;
    const jIns = k + 1 + od;
    const xDel = jDel >= 0 && jDel < snap.length ? snap[jDel] : -1;
    const xIns = jIns >= 0 && jIns < snap.length ? snap[jIns] : -1;
    const canDel = xDel >= 0 && xDel < N;
    const canIns = xIns >= 0 && xIns - (k + 1) < M;
    let del;
    if (canDel && (!canIns || xDel >= xIns - 1)) del = true;
    else if (canIns) del = false;
    else throw new Error('makefun-diff: backtrack found no predecessor');
    let xPrev;
    let xMove;
    let kPrev;
    if (del) {
      xPrev = xDel;
      xMove = xDel + 1;
      kPrev = k - 1;
    } else {
      xPrev = xIns;
      xMove = xIns;
      kPrev = k + 1;
    }
    const yMove = xMove - k;
    let s = 0;
    while (cx - s - 1 >= xMove && cy - s - 1 >= yMove && ai[a0 + cx - s - 1] === bi[b0 + cy - s - 1]) s++;
    if (s > 0) rev.push(KEEP, s);
    rev.push(del ? DELETE : INSERT, 1);
    cx = xPrev;
    cy = xPrev - kPrev;
    k = kPrev;
  }
  if (cx > 0) rev.push(KEEP, cx);

  // Reverse, merging runs of one kind that touch.
  const runs = [];
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    const kind = rev[i];
    const count = rev[i + 1];
    const last = runs.length - 1;
    if (last >= 0 && runs[last][0] === kind) runs[last][1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new (the header). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern the lines to integer ids (one table for both texts) so the
  // search compares integers, not strings.
  const ids = new Map();
  const ai = new Int32Array(n);
  const bi = new Int32Array(m);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const s = a[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    ai[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const s = b[i];
    let id = ids.get(s);
    if (id === undefined) {
      id = next++;
      ids.set(s, id);
    }
    bi[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && ai[prefix] === bi[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && ai[n - 1 - suffix] === bi[m - 1 - suffix]) suffix++;
  const N = n - prefix - suffix;
  const M = m - prefix - suffix;
  const middle = diffRuns(ai, bi, prefix, prefix, N, M);

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (let i = 0; i < middle.length; i++) {
    const r = middle[i];
    const last = runs.length - 1;
    if (last >= 0 && runs[last][0] === r[0]) runs[last][1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  if (suffix > 0) {
    const last = runs.length - 1;
    if (last >= 0 && runs[last][0] === KEEP) runs[last][1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  // Push each line's op and text as separate entries: the final join fuses
  // them, so no per-line string is built. A line with no trailing newline
  // is written with one, followed by a '%' line of its own.
  const emit = (op, line) => {
    out.push(OP[op], line);
    if (!line.endsWith('\n')) out.push('\n%\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) emit(KEEP, a[at]);
      for (let i = 0; i < c.dels; i++) emit(DELETE, a[c.o + i]);
      for (let i = 0; i < c.ins; i++) emit(INSERT, b[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit(KEEP, a[at]);
  }
  return out.join('');
}
