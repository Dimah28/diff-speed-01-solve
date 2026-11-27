// CANDIDATE (audit 28 Nov 2026, worker d6e818e2): exact Myers drop-in for
// makefun-diff 1.0.0, same search rule as the live entry, faster hot loop:
// - snapshots live in ONE flat Int32Array (row d at offset d*d, 2d+1 wide),
//   written directly by the search: no per-d allocation, no .set() copy.
// - bound checks via (x >>> 0) < bound: one unsigned compare each.
// - the k-loop runs on j = k + d (0..2d step 2): neighbours are S[pb+j-2]
//   (deletion, diagonal k-1) and S[pb+j] (insertion, diagonal k+1).
// - tokenize returns split parts as-is (no per-line '\n' concat); the bare
//   last line of a text gets a fresh id shared only with an equal bare last
//   line of the other text, so bare-vs-newline lines never compare equal.
// All other logic (prefix/suffix trim, deletion tie-break, backtrack,
// patch/hunk emission) is the live entry's, unchanged in meaning.

// Keep / delete / insert, as the patch writes them.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OP = ['=', '-', '+'];

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** A text's lines, cut after every "\n" (a "\r" is part of its line). The
 * last part is the bare last line when the text does not end in "\n". */
function tokenize(text) {
  const parts = text.split('\n');
  if (parts[parts.length - 1] === '') parts.length -= 1;
  return parts;
}

// Flat snapshot store, grown geometrically, reused across cases in a set.
// Row d occupies [d*d, d*d + 2d]; only even offsets of a row are written
// (j = k + d steps by 2), and reads always land on even offsets inside the
// previous row, so stale odd slots and other cases' rows are never read.
let S = new Int32Array(1024 * 1024);
let SCap = 1024; // rows 0..SCap-1 fit

function ensureRows(d) {
  if (d < SCap) return;
  let cap = SCap;
  while (d >= cap) cap *= 2;
  const ns = new Int32Array(cap * cap);
  ns.set(S.subarray(0, SCap * SCap));
  S = ns;
  SCap = cap;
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
  const A = ai.subarray(a0, a0 + N);
  const B = bi.subarray(b0, b0 + M);
  let SA = S;
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  SA[0] = x;
  if (x >= N && x >= M) return [[KEEP, x]];
  let D = -1;
  let K = 0;
  for (let d = 1; d <= maxD; d++) {
    ensureRows(d);
    SA = S;
    const rb = d * d; // row d base
    const pb = (d - 1) * (d - 1); // previous row base
    const insBoundBase = M - d + 1; // canIns: (xIns >>> 0) < insBoundBase + j
    let found = false;
    for (let j = 0; j <= 2 * d; j += 2) {
      const k = j - d;
      const xDel = SA[pb + j - 2]; // j===0 reads pb-2: out of range, handled below
      const xIns = SA[pb + j]; // j===2d reads pb+2d: out of range, handled below
      const canDel = j > 0 && (xDel >>> 0) < N;
      const canIns = j < 2 * d && (xIns >>> 0) < insBoundBase + j;
      if (!canDel && !canIns) {
        SA[rb + j] = -1;
        continue;
      }
      // Deletion's post-move x is xDel + 1, insertion's is xIns; the
      // deletion wins when both reach one point.
      let nx = canDel ? xDel + 1 : xIns;
      if (canDel && canIns && xIns > nx) nx = xIns;
      let ny = nx - k;
      while (nx < N && ny < M && A[nx] === B[ny]) {
        nx++;
        ny++;
      }
      SA[rb + j] = nx;
      if (nx >= N && ny >= M) {
        D = d;
        K = k;
        found = true;
        break;
      }
    }
    if (found) break;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N, M) on diagonal K, remaking each step's choice from
  // the snapshots with the forward rule, then walking the snake back.
  // Row d-1 has length 2d-1, indices 0..2d-2; diagonal k' sits at k'+d-1.
  const rev = [];
  let cx = N;
  let cy = M;
  let k = K;
  for (let d = D; d >= 1; d--) {
    const od = d - 1;
    const pb = od * od;
    const rowLen = 2 * od + 1;
    const jDel = k - 1 + od;
    const jIns = k + 1 + od;
    const xDel = jDel >= 0 && jDel < rowLen ? SA[pb + jDel] : -1;
    const xIns = jIns >= 0 && jIns < rowLen ? SA[pb + jIns] : -1;
    const canDel = (xDel >>> 0) < N;
    const canIns = (xIns >>> 0) < M + k + 1; // xIns >= 0 and xIns-(k+1) < M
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
    while (cx - s - 1 >= xMove && cy - s - 1 >= yMove && A[cx - s - 1] === B[cy - s - 1]) s++;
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
  const bareOld = n > 0 && !input.old.endsWith('\n');
  const bareNew = m > 0 && !input.new.endsWith('\n');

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
  // A bare last line (no trailing "\n") is a different line from the same
  // text with one: give the bare last lines fresh ids, the same one only
  // when both texts end bare on the same text.
  if (bareOld || bareNew) {
    if (bareOld && bareNew && a[n - 1] === b[m - 1]) {
      ai[n - 1] = next;
      bi[m - 1] = next;
      next++;
    } else {
      if (bareOld) ai[n - 1] = next++;
      if (bareNew) bi[m - 1] = next++;
    }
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
  // them, so no per-line string is built. A bare last line is written with
  // a newline, followed by a '%' line of its own.
  const emit = (op, line, bare) => {
    out.push(OP[op], line);
    out.push(bare ? '\n%\n' : '\n');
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
      for (; at < c.o; at++) emit(KEEP, a[at], bareOld && at === n - 1);
      for (let i = 0; i < c.dels; i++) emit(DELETE, a[c.o + i], bareOld && c.o + i === n - 1);
      for (let i = 0; i < c.ins; i++) emit(INSERT, b[c.p + i], bareNew && c.p + i === m - 1);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit(KEEP, a[at], bareOld && at === n - 1);
  }
  return out.join('');
}
