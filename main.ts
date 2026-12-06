// Two-phase (Kociemba-style) Rubik's Cube solver, written from scratch.
//
// Phase 1 drives the cube into the subgroup <U,D,R2,F2,L2,B2>: corner and
// edge orientations zero and the four UD-slice edges (FR,FL,BL,BR) inside the
// slice. Phase 2 solves inside that subgroup with its ten moves. Coordinates
// (twist, flip, slice, corner permutation, UD-edge permutation, slice-edge
// permutation), their move tables and the BFS pruning tables are all generated
// at startup from the six basic face turns below; nothing is shipped as data.
//
// Search is budgeted by a fixed node count per cube, never by the clock, so
// repeated runs produce byte-identical output. For each phase-1 depth (from
// the pruning lower bound upward) every phase-1 solution is enumerated and
// phase 2 is solved optimally (IDA*) under a bound derived from the best
// total found so far, keeping the shortest complete solution. The search is
// run in six directions: the three choices of subgroup axis (whole-cube
// rotations) and, for each, the inverse cube. Adjacent/commuting moves are
// merged at the end.
//
// Input:  /input/i001..i010/cube.txt  (54-letter facelet string, U,R,F,D,L,B)
// Output: /output/<id>/solution.txt   (space-separated moves)
// Local practice runs may override the directories with MAKEFUN_INPUT_DIR /
// MAKEFUN_OUTPUT_DIR, exactly as the kit starter does.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
// The six clockwise quarter turns as cubie permutations + orientation deltas
// (the move definitions of the kit's cube.mjs). cp[to] = cubie that moves into
// position `to`, and its orientation grows by co[to] (likewise ep/eo).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Facelet indices of each corner/edge position (Kociemba order U,R,F,D,L,B).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Move number m = face*3 + power, power 0 = quarter, 1 = half, 2 = counter-quarter.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2

function parseFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c = s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === c);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    eo[i] = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); eo[i] = 1; }
    ep[i] = j;
  }
  return { cp, co, ep, eo };
}

function applyMove(cube, m) {
  const face = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 8; to++) { const f = face.cp[to]; cp[to] = cube.cp[f]; co[to] = (cube.co[f] + face.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = face.ep[to]; ep[to] = cube.ep[f]; eo[to] = (cube.eo[f] + face.eo[to]) & 1; }
    cube.cp = cp; cube.co = co; cube.ep = ep; cube.eo = eo;
  }
  return cube;
}
const cloneCube = (c) => ({ cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() });

function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
const C = [];
for (let n = 0; n <= 12; n++) { C[n] = [1]; for (let k = 1; k <= n; k++) C[n][k] = (C[n - 1][k - 1] || 0) + (C[n - 1][k] || 0); }
const binom = (n, k) => (k < 0 || k > n ? 0 : C[n][k]);

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; }
function sliceOf(ep) {
  // Rank of the set of positions holding slice edges (8..11), combinatorial number system.
  let rank = 0, seen = 0;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) { seen++; rank += binom(p, seen); }
  return rank;
}
const SLICE_GOAL = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 494
function permRank(p) {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank = rank * (p.length - i) + smaller;
  }
  return rank;
}
function permUnrank(rank, n) {
  const avail = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  const fact = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
  for (let i = 0; i < n; i++) {
    const f = fact[n - 1 - i];
    const idx = (rank / f) | 0;
    rank -= idx * f;
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}

// ---------- move tables ----------
function buildOrientationTable(size, decode, encode, isCorner) {
  const table = new Uint16Array(size * 18);
  for (let coord = 0; coord < size; coord++) {
    const ori = decode(coord);
    for (let face = 0; face < 6; face++) {
      let cur = ori;
      for (let power = 0; power < 3; power++) {
        const mv = BASIC[face];
        const next = new Array(cur.length);
        if (isCorner) for (let to = 0; to < 8; to++) next[to] = (cur[mv.cp[to]] + mv.co[to]) % 3;
        else for (let to = 0; to < 12; to++) next[to] = (cur[mv.ep[to]] + mv.eo[to]) & 1;
        cur = next;
        table[coord * 18 + face * 3 + power] = encode(cur);
      }
    }
  }
  return table;
}
const twistMove = buildOrientationTable(2187, (coord) => {
  const co = new Array(8); let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = coord % 3; coord = (coord / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}, twistOf, true);
const flipMove = buildOrientationTable(2048, (coord) => {
  const eo = new Array(12); let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = coord & 1; coord >>= 1; sum += eo[i]; }
  eo[11] = sum & 1;
  return eo;
}, flipOf, false);

const sliceMove = new Uint16Array(495 * 18);
for (let coord = 0; coord < 495; coord++) {
  // Decode combination rank to the four slice-edge positions.
  const pos = [];
  let r = coord;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= r) p++;
    pos.unshift(p);
    r -= binom(p, k);
  }
  const ep = new Array(12).fill(0);
  for (const p of pos) ep[p] = 8;
  for (let face = 0; face < 6; face++) {
    let cur = ep;
    for (let power = 0; power < 3; power++) {
      const mv = BASIC[face];
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = cur[mv.ep[to]];
      cur = next;
      sliceMove[coord * 18 + face * 3 + power] = sliceOf(cur);
    }
  }
}

function buildPermTable(size, n, extract, applyPerm) {
  const table = new Uint16Array(size * 10);
  for (let coord = 0; coord < size; coord++) {
    const perm = permUnrank(coord, n);
    for (let k = 0; k < 10; k++) {
      table[coord * 10 + k] = permRank(applyPerm(perm, P2_MOVES[k]));
    }
  }
  return table;
}
const cornerMove = buildPermTable(40320, 8, null, (perm, m) => {
  let cur = perm;
  const mv = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) { const next = new Array(8); for (let to = 0; to < 8; to++) next[to] = cur[mv.cp[to]]; cur = next; }
  return cur;
});
// Edge permutation tables must be built on the full 12-edge array: a phase-2
// half turn such as R2 is two quarter turns, and the intermediate state has
// UD edges in slice positions (and vice versa), so the 8- or 4-element
// permutation alone is not closed under the first quarter turn.
function applyEdgeMove(ep, m) {
  let cur = ep;
  const mv = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) { const next = new Array(12); for (let to = 0; to < 12; to++) next[to] = cur[mv.ep[to]]; cur = next; }
  return cur;
}
const udEdgeMove = buildPermTable(40320, 8, null, (perm, m) =>
  applyEdgeMove(perm.concat([8, 9, 10, 11]), m).slice(0, 8));
const slicePermMove = buildPermTable(24, 4, null, (perm, m) =>
  applyEdgeMove([0, 1, 2, 3, 4, 5, 6, 7].concat(perm.map((x) => x + 8)), m).slice(8).map((x) => x - 8));

// ---------- pruning tables (BFS from the goal coordinate pair) ----------
function buildPruning(sizeA, sizeB, moveA, movesA, moveB, movesB, goalA, goalB, moveList) {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = goalA * sizeB + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const state = queue[head++];
    const a = (state / sizeB) | 0, b = state - a * sizeB;
    const d = dist[state] + 1;
    for (const m of moveList) {
      const na = moveA[a * movesA + m];
      const nb = moveB[b * movesB + m];
      const ns = na * sizeB + nb;
      if (dist[ns] < 0) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
const ALL18 = Array.from({ length: 18 }, (_, i) => i);
const P2_IDX = Array.from({ length: 10 }, (_, i) => i);
const pruneTwistSlice = buildPruning(2187, 495, twistMove, 18, sliceMove, 18, 0, SLICE_GOAL, ALL18);
const pruneFlipSlice = buildPruning(2048, 495, flipMove, 18, sliceMove, 18, 0, SLICE_GOAL, ALL18);
const pruneCornerSlice = buildPruning(40320, 24, cornerMove, 10, slicePermMove, 10, 0, 0, P2_IDX);
const pruneEdgeSlice = buildPruning(40320, 24, udEdgeMove, 10, slicePermMove, 10, 0, 0, P2_IDX);

// ---------- search ----------
const NODE_BUDGET = 40000000; // per cube, all directions together; work, not clock
let nodes = 0;
let nodeCap = NODE_BUDGET;
let aborted = false;
let initialCap = 20; // first solutions are only sought up to this total length
let best = null; // array of move numbers

function shorten(moves) {
  let cur = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of cur) {
      const face = (m / 3) | 0, power = m % 3 + 1; // quarter turns 1..3
      if (out.length && ((out[out.length - 1] / 3) | 0) === face) {
        const merged = (out[out.length - 1] % 3 + 1 + power) % 4;
        out.pop();
        if (merged) out.push(face * 3 + merged - 1);
        changed = true;
      } else if (
        out.length >= 2 &&
        ((out[out.length - 2] / 3) | 0) === face &&
        ((out[out.length - 1] / 3) | 0) % 3 === face % 3
      ) {
        // Same face separated by its opposite (commuting) face: merge across.
        const merged = (out[out.length - 2] % 3 + 1 + power) % 4;
        const middle = out.pop();
        out.pop();
        if (merged) out.push(face * 3 + merged - 1);
        out.push(middle);
        changed = true;
      } else {
        out.push(m);
      }
    }
    cur = out;
  }
  return cur;
}

// Phase 2 IDA*: returns move list (move numbers) of length <= limit, or null.
function solvePhase2(corner, udEdge, slicePerm, limit) {
  const h = Math.max(pruneCornerSlice[corner * 24 + slicePerm], pruneEdgeSlice[udEdge * 24 + slicePerm]);
  if (h > limit) return null;
  const path = [];
  let found = null;
  function dfs(c, e, s, rem, prevFace) {
    if (found || aborted) return;
    if (++nodes > nodeCap) { aborted = true; return; }
    if (rem === 0) {
      if (c === 0 && e === 0 && s === 0) found = path.slice();
      return;
    }
    const hh = Math.max(pruneCornerSlice[c * 24 + s], pruneEdgeSlice[e * 24 + s]);
    if (hh > rem) return;
    for (const k of ALLOWED_P2[prevFace + 1]) {
      const m = P2_MOVES[k];
      const face = (m / 3) | 0;
      path.push(m);
      dfs(cornerMove[c * 10 + k], udEdgeMove[e * 10 + k], slicePermMove[s * 10 + k], rem - 1, face);
      path.pop();
      if (found || aborted) return;
    }
  }
  for (let depth = h; depth <= limit && !found && !aborted; depth++) dfs(corner, udEdge, slicePerm, depth, -1);
  return found;
}

function searchDirection(cube, transform) {
  const twist0 = twistOf(cube.co), flip0 = flipOf(cube.eo), slice0 = sliceOf(cube.ep);
  const lb1 = Math.max(pruneTwistSlice[twist0 * 495 + slice0], pruneFlipSlice[flip0 * 495 + slice0]);
  const path1 = [];

  function atSubgroup() {
    // Phase 2 from the cube reached by path1; keep the total if it improves.
    const reached = cloneCube(cube);
    for (const m of path1) applyMove(reached, m);
    const corner = permRank(reached.cp);
    const udEdge = permRank(reached.ep.slice(0, 8));
    const slicePerm = permRank(reached.ep.slice(8).map((x) => x - 8));
    const limit = (best ? best.length - 1 : initialCap) - path1.length;
    if (limit < 0) return;
    const sol2 = solvePhase2(corner, udEdge, slicePerm, limit);
    if (!sol2) return;
    const total = shorten(transform(path1.concat(sol2)));
    if (!best || total.length < best.length) best = total;
  }

  function dfs1(twist, flip, slice, rem, prevFace) {
    if (aborted) return;
    if (++nodes > nodeCap) { aborted = true; return; }
    if (rem === 0) {
      if (twist === 0 && flip === 0 && slice === SLICE_GOAL) atSubgroup();
      return;
    }
    const h = Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
    if (h > rem) return;
    // Even reaching the subgroup in h moves cannot beat the incumbent.
    if (best && path1.length + h >= best.length) return;
    for (const face of ALLOWED_FACES[prevFace + 1]) {
      for (let power = 0; power < 3; power++) {
        const m = face * 3 + power;
        path1.push(m);
        dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], rem - 1, face);
        path1.pop();
        if (aborted) return;
        if (best && best.length <= 16) return;
      }
    }
  }

  for (let d1 = lb1; d1 <= 12 && !aborted; d1++) {
    if (best && d1 >= best.length) break;
    if (best && best.length <= 16) break;
    dfs1(twist0, flip0, slice0, d1, -1);
  }
}

// Whole-cube rotation cycling the axes (x,y,z)->(z,x,y): faces map
// R->U, U->F, F->R, L->D, D->B, B->L. Rotating the facelet string (sticker
// positions and colours) gives a cube whose UD subgroup is the original RL
// subgroup; rotating twice gives the FB subgroup. Solutions map back by the
// inverse face mapping, so one cube gets three different two-phase
// decompositions. Each is also searched on the inverse cube (solution
// reversed with each power inverted), for six directions in all; they reach
// short solutions through different phase-1 endpoints, so splitting the node
// budget across them beats spending it all one way.
const ROT_FACE = { R: 'U', U: 'F', F: 'R', L: 'D', D: 'B', B: 'L' };
const ROT_FACE_INV = { U: 'R', F: 'U', R: 'F', D: 'L', B: 'D', L: 'B' };
function faceletGeom(idx) {
  const face = FACES[(idx / 9) | 0], i = idx % 9, r = (i / 3) | 0, c = i % 3;
  switch (face) {
    case 'U': return [[c - 1, 1, r - 1], [0, 1, 0]];
    case 'D': return [[c - 1, -1, 1 - r], [0, -1, 0]];
    case 'R': return [[1, 1 - r, 1 - c], [1, 0, 0]];
    case 'L': return [[-1, 1 - r, c - 1], [-1, 0, 0]];
    case 'F': return [[c - 1, 1 - r, 1], [0, 0, 1]];
    default: return [[1 - c, 1 - r, -1], [0, 0, -1]];
  }
}
const ROT_PERM = (() => {
  const indexOf = new Map();
  for (let i = 0; i < 54; i++) { const [p, n] = faceletGeom(i); indexOf.set(p.join(',') + '|' + n.join(','), i); }
  const rot = (v) => [v[2], v[0], v[1]];
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) { const [p, n] = faceletGeom(i); perm[i] = indexOf.get(rot(p).join(',') + '|' + rot(n).join(',')); }
  return perm;
})();
function rotateFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[ROT_PERM[i]] = ROT_FACE[s[i]];
  return out.join('');
}
function mapMoveFaces(moves, rotations) {
  let map = { U: 'U', R: 'R', F: 'F', D: 'D', L: 'L', B: 'B' };
  for (let i = 0; i < rotations; i++) {
    const next = {};
    for (const f of FACES) next[f] = ROT_FACE_INV[map[f]];
    map = next;
  }
  return moves.map((m) => FACES.indexOf(map[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

function solveCube(facelets) {
  nodes = 0;
  aborted = false;
  best = null;
  initialCap = 20;
  const directions = [];
  let rotated = facelets;
  for (let r = 0; r < 3; r++) {
    const cube = parseFacelets(rotated);
    directions.push([cube, (moves) => mapMoveFaces(moves, r)]);
    directions.push([invertCube(cube), (moves) => mapMoveFaces(
      moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3))), r)]);
    rotated = rotateFacelets(rotated);
  }
  // Reserve the last slice of the budget for a fallback pass (below).
  const mainBudget = NODE_BUDGET * 0.92;
  directions.forEach(([cube, transform], i) => {
    if (best && best.length <= 16) return;
    aborted = false;
    nodeCap = (mainBudget * (i + 1)) / directions.length;
    searchDirection(cube, transform);
  });
  if (!best) {
    // No solution of at most initialCap moves was found: spend the reserved
    // budget on the first direction with a generous cap, so the cube still
    // gets a (longer) solution rather than none.
    initialCap = 26;
    aborted = false;
    nodeCap = NODE_BUDGET;
    searchDirection(directions[0][0], directions[0][1]);
  }
  return best || [];
}

// Faces allowed after a given previous face (index prevFace+1, -1 = none):
// never the same face twice, and opposite faces only in canonical order
// (they commute, so no solution is lost). Precomputed to keep the inner
// search loops free of these checks; likewise for phase-2 move indices.
const ALLOWED_FACES = [];
for (let prev = -1; prev < 6; prev++) {
  const list = [];
  for (let face = 0; face < 6; face++) {
    if (face === prev) continue;
    if (prev >= 0 && face % 3 === prev % 3 && face < prev) continue;
    list.push(face);
  }
  ALLOWED_FACES.push(list);
}
const ALLOWED_P2 = [];
for (let prev = -1; prev < 6; prev++) {
  const list = [];
  for (let k = 0; k < 10; k++) {
    const face = (P2_MOVES[k] / 3) | 0;
    if (face === prev) continue;
    if (prev >= 0 && face % 3 === prev % 3 && face < prev) continue;
    list.push(k);
  }
  ALLOWED_P2.push(list);
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const solution = solveCube(text);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solution.map(moveName).join(' ') + '\n');
}
