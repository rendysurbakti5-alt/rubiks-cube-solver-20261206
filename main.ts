// rubiks-cube-solver-01-run-20261206 — a two-phase (Kociemba) solver written from scratch.
//
// One program answers a whole set of 10 scrambled cubes (cube.txt each, Kociemba
// facelet order U R F D L B) with a move string per cube, as short as possible in
// the half-turn metric. Phase 1 reaches the subgroup G1 (oriented corners/edges,
// slice edges in the middle layer); phase 2 solves inside G1. All search budgets
// are counted in nodes, never in wall-clock time, so two runs write the same bytes.
//
// Coordinates: twist (3^7), flip (2^11), slice (C(12,4)), corner permutation (8!),
// UD-edge permutation (8!), slice permutation (4!). Pruning tables are built by
// breadth-first search at startup: slice+flip, slice+twist for phase 1;
// corner+slice and edge+slice for phase 2. The search is iterative deepening on
// the total length: 20 first, then shorter while cheap, else 21, 22, ... .
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEBUG = false;
const log = (...a: unknown[]) => { if (DEBUG) console.error('[solver]', ...a); };

// ---------------------------------------------------------------------------
// The six face turns: the problem's move definition (cube.mjs's BASIC tables).
// A move is a cubie transform { cp, co, ep, eo }; applying move m to a cube C:
//   C'.cp[to] = C.cp[m.cp[to]],  C'.co[to] = (C.co[m.cp[to]] + m.co[to]) % 3
//   C'.ep[to] = C.ep[m.ep[to]],  C'.eo[to] = (C.eo[m.ep[to]] + m.eo[to]) % 2
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
// ---------------------------------------------------------------------------
const B_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const B_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const B_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const B_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
// MV_CP[m * 8 + to], MV_CO, MV_EP[m * 12 + to], MV_EO — flat arrays.
const MV_CP = new Int8Array(18 * 8);
const MV_CO = new Int8Array(18 * 8);
const MV_EP = new Int8Array(18 * 12);
const MV_EO = new Int8Array(18 * 12);
function buildMoves(): void {
  for (let f = 0; f < 6; f++) {
    // start from the identity transform, apply the face turn 1..3 times.
    let cp = [0, 1, 2, 3, 4, 5, 6, 7];
    let co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let p = 0; p < 3; p++) {
      // compose current transform with the face turn (apply current, then face).
      const ncp = new Array<number>(8);
      const nco = new Array<number>(8);
      const nep = new Array<number>(12);
      const neo = new Array<number>(12);
      for (let to = 0; to < 8; to++) {
        ncp[to] = cp[B_CP[f][to]];
        nco[to] = (co[B_CP[f][to]] + B_CO[f][to]) % 3;
      }
      for (let to = 0; to < 12; to++) {
        nep[to] = ep[B_EP[f][to]];
        neo[to] = (eo[B_EP[f][to]] + B_EO[f][to]) % 2;
      }
      cp = ncp; co = nco; ep = nep; eo = neo;
      const m = f * 3 + p;
      for (let i = 0; i < 8; i++) { MV_CP[m * 8 + i] = cp[i]; MV_CO[m * 8 + i] = co[i]; }
      for (let i = 0; i < 12; i++) { MV_EP[m * 12 + i] = ep[i]; MV_EO[m * 12 + i] = eo[i]; }
    }
  }
}

// ---------------------------------------------------------------------------
// Small combinatorics.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) BINOM[n][k] = k === 0 || k === n ? 1 : k > n ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
}
const Cnk = (n: number, k: number): number => (k < 0 || k > n ? 0 : BINOM[n][k]);

// ---------------------------------------------------------------------------
// Coordinate encode / decode. Scratch arrays are reused (single-threaded).
// ---------------------------------------------------------------------------
const _co = new Array<number>(8);
const _eo = new Array<number>(12);
const _cp = new Array<number>(8);
const _ep = new Array<number>(12);
const _pos = new Array<number>(4);

function encodeTwist(co: number[]): number {
  let x = 0;
  for (let i = 6; i >= 0; i--) x = x * 3 + co[i];
  return x;
}
function decodeTwist(idx: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = idx % 3; s += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
}
function encodeFlip(eo: number[]): number {
  let x = 0;
  for (let i = 10; i >= 0; i--) x = (x << 1) | eo[i];
  return x;
}
function decodeFlip(idx: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = idx & 1; s += eo[i]; idx >>= 1; }
  eo[11] = s & 1;
}
// Slice coordinate: positions of the four middle-layer edges (ids 8..11).
function encodeSlice(ep: number[]): number {
  let n = 0;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) _pos[n++] = p;
  return Cnk(_pos[0], 1) + Cnk(_pos[1], 2) + Cnk(_pos[2], 3) + Cnk(_pos[3], 4);
}
function decodeSlice(idx: number, ep: number[]): void {
  let rem = idx;
  for (let k = 3; k >= 0; k--) {
    let c = k;
    while (c < 12 && Cnk(c + 1, k + 1) <= rem) c++;
    _pos[k] = c;
    rem -= Cnk(c, k + 1);
  }
  let u = 0;
  for (let p = 0; p < 12; p++) {
    if (p === _pos[0] || p === _pos[1] || p === _pos[2] || p === _pos[3]) {
      ep[p] = 8 + (p === _pos[0] ? 0 : p === _pos[1] ? 1 : p === _pos[2] ? 2 : 3);
    } else {
      ep[p] = u++;
    }
  }
}
function encodePerm(a: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function decodePerm(idx: number, n: number, out: number[]): void {
  const used = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let d = (idx / f) | 0;
    idx %= f;
    for (let v = 0; v < n; v++) {
      if (!used[v]) {
        if (d === 0) { out[i] = v; used[v] = true; break; }
        d--;
      }
    }
  }
}
const encodeCPerm = (cp: number[]): number => encodePerm(cp, 8);
function decodeCPerm(idx: number, cp: number[]): void { decodePerm(idx, 8, cp); }
// UD-edge permutation: the eight edges with ids 0..7, in position order.
function encodeEPerm8(ep: number[]): number {
  const r = new Array<number>(8);
  let n = 0;
  for (let p = 0; p < 12; p++) if (ep[p] < 8) r[n++] = ep[p];
  return encodePerm(r, 8);
}
function decodeEPerm8(idx: number, ep: number[]): void {
  const r = new Array<number>(8);
  decodePerm(idx, 8, r);
  for (let p = 0; p < 8; p++) ep[p] = r[p];
  for (let p = 8; p < 12; p++) ep[p] = p;
}
// Slice-edge permutation: the four edges with ids 8..11, in position order.
function encodeSPerm(ep: number[]): number {
  const r = new Array<number>(4);
  let n = 0;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) r[n++] = ep[p] - 8;
  return encodePerm(r, 4);
}
function decodeSPerm(idx: number, ep: number[]): void {
  const r = new Array<number>(4);
  decodePerm(idx, 4, r);
  for (let p = 0; p < 8; p++) ep[p] = p;
  for (let p = 8; p < 12; p++) ep[p] = 8 + r[p - 8];
}

// Apply move m to cubie arrays (in place, via scratch).
const _tcp = new Array<number>(8);
const _tco = new Array<number>(8);
const _tep = new Array<number>(12);
const _teo = new Array<number>(12);
function applyMove(cp: number[], co: number[], ep: number[], eo: number[], m: number): void {
  const o8 = m * 8;
  const o12 = m * 12;
  for (let to = 0; to < 8; to++) {
    _tcp[to] = cp[MV_CP[o8 + to]];
    _tco[to] = (co[MV_CP[o8 + to]] + MV_CO[o8 + to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    _tep[to] = ep[MV_EP[o12 + to]];
    _teo[to] = (eo[MV_EP[o12 + to]] + MV_EO[o12 + to]) % 2;
  }
  for (let i = 0; i < 8; i++) { cp[i] = _tcp[i]; co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = _tep[i]; eo[i] = _teo[i]; }
}

// ---------------------------------------------------------------------------
// Coordinate move tables.
// ---------------------------------------------------------------------------
const TW = new Uint16Array(2187 * 18);
const FL = new Uint16Array(2048 * 18);
const SL = new Uint16Array(495 * 18);
const P2M = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
const CPM2 = new Uint16Array(40320 * 10);
const EPM2 = new Uint16Array(40320 * 10);
const SPM2 = new Uint16Array(24 * 10);

function buildCoordTables(): void {
  for (let idx = 0; idx < 2187; idx++) {
    decodeTwist(idx, _co);
    for (let m = 0; m < 18; m++) {
      const o8 = m * 8;
      for (let to = 0; to < 7; to++) _tco[to] = (_co[MV_CP[o8 + to]] + MV_CO[o8 + to]) % 3;
      TW[idx * 18 + m] = encodeTwist(_tco);
    }
  }
  for (let idx = 0; idx < 2048; idx++) {
    decodeFlip(idx, _eo);
    for (let m = 0; m < 18; m++) {
      const o12 = m * 12;
      for (let to = 0; to < 11; to++) _teo[to] = (_eo[MV_EP[o12 + to]] + MV_EO[o12 + to]) % 2;
      FL[idx * 18 + m] = encodeFlip(_teo);
    }
  }
  for (let idx = 0; idx < 495; idx++) {
    decodeSlice(idx, _ep);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 12; i++) _tep[i] = _ep[i];
      for (let i = 0; i < 12; i++) _teo[i] = 0;
      // apply the edge permutation of the move (orientation irrelevant here)
      const o12 = m * 12;
      for (let to = 0; to < 12; to++) _tep[to] = _ep[MV_EP[o12 + to]];
      SL[idx * 18 + m] = encodeSlice(_tep);
    }
  }
  for (let idx = 0; idx < 40320; idx++) {
    decodeCPerm(idx, _cp);
    for (let s = 0; s < 10; s++) {
      const m = P2M[s];
      const o8 = m * 8;
      for (let to = 0; to < 8; to++) _tcp[to] = _cp[MV_CP[o8 + to]];
      CPM2[idx * 10 + s] = encodeCPerm(_tcp);
    }
  }
  for (let idx = 0; idx < 40320; idx++) {
    decodeEPerm8(idx, _ep);
    for (let s = 0; s < 10; s++) {
      const m = P2M[s];
      const o12 = m * 12;
      for (let to = 0; to < 12; to++) _tep[to] = _ep[MV_EP[o12 + to]];
      EPM2[idx * 10 + s] = encodeEPerm8(_tep);
    }
  }
  for (let idx = 0; idx < 24; idx++) {
    decodeSPerm(idx, _ep);
    for (let s = 0; s < 10; s++) {
      const m = P2M[s];
      const o12 = m * 12;
      for (let to = 0; to < 12; to++) _tep[to] = _ep[MV_EP[o12 + to]];
      SPM2[idx * 10 + s] = encodeSPerm(_tep);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables by breadth-first search (Int8, -1 = unreached).
// ---------------------------------------------------------------------------
function bfs2(a: Uint16Array, na: number, b: Uint16Array, nb: number, moves: number[], nm: number, x0: number, y0: number): Int8Array {
  const N = na * nb;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  const start = x0 * nb + y0;
  dist[start] = 0;
  q[tail++] = start;
  while (head < tail) {
    const s = q[head++];
    const x = (s / nb) | 0;
    const y = s % nb;
    const d = dist[s] + 1;
    for (let i = 0; i < nm; i++) {
      const m = moves[i];
      const ns = a[x * 18 + m] * nb + b[y * 18 + m];
      if (dist[ns] < 0) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}
function bfs2p2(a: Uint16Array, na: number, b: Uint16Array, nb: number): Int8Array {
  // phase-2 tables: move tables are already indexed by phase-2 slot 0..9.
  const N = na * nb;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const x = (s / nb) | 0;
    const y = s % nb;
    const d = dist[s] + 1;
    for (let i = 0; i < 10; i++) {
      const ns = a[x * 10 + i] * nb + b[y * 10 + i];
      if (dist[ns] < 0) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
let PF_SL_FL!: Int8Array;
let PF_SL_TW!: Int8Array;
let P2_CP_SL!: Int8Array;
let P2_EP_SL!: Int8Array;

function buildPruningTables(): void {
  // The solved cube's slice coordinate is 494 (slice edges at positions 8..11),
  // not 0 — the phase-1 tables must be grown from the solved state.
  const SOLVED_SLICE = 494;
  PF_SL_FL = bfs2(SL, 495, FL, 2048, ALL18, 18, SOLVED_SLICE, 0);
  PF_SL_TW = bfs2(SL, 495, TW, 2187, ALL18, 18, SOLVED_SLICE, 0);
  P2_CP_SL = bfs2p2(CPM2, 40320, SPM2, 24);
  P2_EP_SL = bfs2p2(EPM2, 40320, SPM2, 24);
}

// ---------------------------------------------------------------------------
// Facelet string -> cubie cube (the input format's definition).
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

const MOVE_NAME = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Search. Globals per cube; budgets count nodes only (deterministic).
// ---------------------------------------------------------------------------
const OPP_FACE = [3, 4, 5, 0, 1, 2];
const path = new Array<number>(48);
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
let foundTotal = -1;

// The cube being solved (initial cubie state, for replay at G1 leaves).
let gCp: number[] = [];
let gCo: number[] = [];
let gEp: number[] = [];
let gEo: number[] = [];
let initTw = 0;
let initFl = 0;
let initSl = 0;

const _rcp = new Array<number>(8);
const _rco = new Array<number>(8);
const _rep = new Array<number>(12);
const _reo = new Array<number>(12);

function replayPhase2Coords(depth: number): [number, number, number] {
  for (let i = 0; i < 8; i++) { _rcp[i] = gCp[i]; _rco[i] = gCo[i]; }
  for (let i = 0; i < 12; i++) { _rep[i] = gEp[i]; _reo[i] = gEo[i]; }
  for (let k = 0; k < depth; k++) applyMove(_rcp, _rco, _rep, _reo, path[k]);
  return [encodeCPerm(_rcp), encodeEPerm8(_rep), encodeSPerm(_rep)];
}

function dfs2(cp: number, ep: number, sp: number, depth: number, maxD: number, base: number, prevFace: number): boolean {
  if ((++nodes & 1023) === 0 && nodes > nodeLimit) { aborted = true; return false; }
  const h = Math.max(P2_CP_SL[cp * 24 + sp], P2_EP_SL[ep * 24 + sp]);
  if (h === 0) { foundTotal = base + depth; return true; }
  if (depth === maxD) return false;
  if (depth + h > maxD) return false;
  for (let i = 0; i < 10; i++) {
    const m = P2M[i];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP_FACE[f] === prevFace && f < prevFace) continue;
    path[base + depth] = m;
    if (dfs2(CPM2[cp * 10 + i], EPM2[ep * 10 + i], SPM2[sp * 10 + i], depth + 1, maxD, base, f)) return true;
    if (aborted) return false;
  }
  return false;
}

// Phase 2 as IDA*: deepen the phase-2 limit from its lower bound, so the first
// solution found for a G1 node is its shortest (a plain DFS to the limit dives
// deep first and returns a long solution).
function dfs2ID(cp: number, ep: number, sp: number, limit: number, base: number, prevFace: number): boolean {
  const h2 = Math.max(P2_CP_SL[cp * 24 + sp], P2_EP_SL[ep * 24 + sp]);
  for (let d2 = h2; d2 <= limit; d2++) {
    if (dfs2(cp, ep, sp, 0, d2, base, prevFace)) return true;
    if (aborted) return false;
  }
  return false;
}

function dfs1(tw: number, fl: number, sl: number, depth: number, maxD1: number, totalL: number, prevFace: number): boolean {
  if ((++nodes & 1023) === 0 && nodes > nodeLimit) { aborted = true; return false; }
  const h1 = Math.max(PF_SL_FL[sl * 2048 + fl], PF_SL_TW[sl * 2187 + tw]);
  if (h1 === 0 && depth === maxD1) {
    // A G1 node at exactly this iteration's target depth: shallower G1 nodes
    // were already tried (and failed) in earlier iterations with the same
    // phase-2 limit, so only the depth-d1 ones are new.
    const [cp, ep, sp] = replayPhase2Coords(depth);
    const h2 = Math.max(P2_CP_SL[cp * 24 + sp], P2_EP_SL[ep * 24 + sp]);
    if (depth + h2 <= totalL) {
      const pf = depth > 0 ? (path[depth - 1] / 3) | 0 : -1;
      if (dfs2ID(cp, ep, sp, totalL - depth, depth, pf)) return true;
      if (aborted) return false;
    }
  }
  if (depth >= maxD1) return false;
  if (depth + h1 > maxD1) return false;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && OPP_FACE[f] === prevFace && f < prevFace) continue;
    path[depth] = m;
    if (dfs1(TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m], depth + 1, maxD1, totalL, f)) return true;
    if (aborted) return false;
  }
  return false;
}

let lastAborted = false;

function attempt(totalL: number, budget: number, d1lo: number, d1hi: number): number[] | null {
  nodes = 0;
  nodeLimit = budget;
  aborted = false;
  foundTotal = -1;
  // Iterative deepening on the PHASE-1 depth: a plain DFS to the total length
  // is unpruned until depth ~11 (h1 <= 9 always) and burns the whole budget in
  // the first branch. Phase 1 needs at most 12 moves, so deepen d1 from its
  // lower bound to 12 (13 for the longer fallbacks); at each G1 node phase 2
  // gets whatever the total length leaves.
  const h1init = Math.max(PF_SL_FL[initSl * 2048 + initFl], PF_SL_TW[initSl * 2187 + initTw]);
  log('  attempt L=' + totalL + ' d1 ' + d1lo + '..' + d1hi + ' h1init=' + h1init);
  for (let d1 = Math.max(d1lo, h1init); d1 <= d1hi; d1++) {
    const n0 = nodes;
    if (dfs1(initTw, initFl, initSl, 0, d1, totalL, -1)) { log('    d1=' + d1 + ' FOUND total=' + foundTotal + ' (d2=' + (foundTotal - d1) + ') nodes=' + nodes); lastAborted = aborted; return path.slice(0, foundTotal); }
    log('    d1=' + d1 + ' no, nodes used this iter=' + (nodes - n0) + ' total=' + nodes + ' aborted=' + aborted);
    if (aborted) { lastAborted = true; return null; }
  }
  lastAborted = false;
  return null;
}

// Try d1 <= 12 first; if that search space is EXHAUSTED (not budget-aborted),
// a solution may still exist with a 13-move phase 1, so try d1 = 13 alone.
function attemptSmart(totalL: number, budget: number, budget13: number): number[] | null {
  const s = attempt(totalL, budget, 0, 12);
  if (s !== null) return s;
  if (!lastAborted) return attempt(totalL, budget13, 13, 13);
  return null;
}

function verifySolution(cube: Cubie, moves: number[]): boolean {
  const cp = cube.cp.slice();
  const co = cube.co.slice();
  const ep = cube.ep.slice();
  const eo = cube.eo.slice();
  for (const m of moves) applyMove(cp, co, ep, eo, m);
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// Node budgets per total length (tuned on the practice set; see notes).
// BUDGET13 is the extra budget for a d1 = 13 retry when the d1 <= 12 search
// space was exhausted (a solution may still hide behind a 13-move phase 1).
const BUDGET: Record<number, number> = {
  20: 40000000, 19: 25000000, 18: 20000000, 17: 12000000, 16: 8000000,
  21: 20000000, 22: 30000000, 23: 20000000, 24: 30000000,
};
const BUDGET13 = 25000000;

function solveCube(facelets: string): number[] | null {
  const cube = fromFacelets(facelets);
  if (cube === null) return null;
  gCp = cube.cp; gCo = cube.co; gEp = cube.ep; gEo = cube.eo;
  initTw = encodeTwist(cube.co);
  initFl = encodeFlip(cube.eo);
  initSl = encodeSlice(cube.ep);
  let best: number[] | null = null;
  const first = attemptSmart(20, BUDGET[20], BUDGET13);
  if (first !== null) {
    if (!verifySolution(cube, first)) { log('WARNING: 20-move solution failed verification'); return null; }
    best = first;
    log('  found 20 in', nodes, 'nodes');
    // Improve while it keeps working: a success at L is cheap (the short
    // solution is found fast), the first failure stops the loop, so reaching
    // down costs nothing for ordinary cubes and finds very short solutions
    // for easy ones. Only ever keep a strictly shorter solution. (No d1 = 13
    // retry here: it burned a full budget per L for no gain on the practice
    // set; the d1 = 13 retry is kept only for the first L = 20 attempt.)
    for (let L = 19; L >= 1; L--) {
      const s = attempt(L, BUDGET[L] ?? 500000, 0, 12);
      if (s === null) { log('  no', L, 'within budget (nodes used:', nodes, ')'); break; }
      if (!verifySolution(cube, s)) { log('WARNING:', L, '-move solution failed verification'); break; }
      if (s.length < best.length) best = s;
      log('  improved to', L, '(len', s.length, ') in', nodes, 'nodes');
    }
  } else {
    log('  no 20 within budget (nodes used:', nodes, ')');
    for (let L = 21; L <= 24; L++) {
      const s = attempt(L, BUDGET[L], 0, 13);
      if (s !== null) {
        if (!verifySolution(cube, s)) { log('WARNING:', L, '-move solution failed verification'); continue; }
        best = s;
        log('  fallback', L, 'in', nodes, 'nodes');
        break;
      }
      log('  no', L, 'within budget (nodes used:', nodes, ')');
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Driver: /input/<id>/cube.txt -> /output/<id>/solution.txt
// ---------------------------------------------------------------------------
function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoves();
  buildCoordTables();
  buildPruningTables();
  for (const id of readdirSync(I).sort()) {
    const cubeText = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(cubeText);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(MOVE_NAME).join(' ') + '\n');
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('main.ts')) main();

export { fromFacelets, toFacelets, verifySolution, buildMoves, buildCoordTables, buildPruningTables, solveCube, MOVE_NAME, encodeTwist, encodeFlip, encodeSlice, encodeCPerm, encodeEPerm8, encodeSPerm, applyMove, TW, FL, SL, CPM2, EPM2, SPM2, PF_SL_FL, PF_SL_TW, P2_CP_SL, P2_EP_SL, P2M };
