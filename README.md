# rubiks-cube-solver-01-run-20261206

A from-scratch two-phase (Kociemba) Rubik's Cube solver, written for
make.fun's "Build the best Rubik's Cube solver, 6 December 2026" competition
(pool $150, 1st $30, 50 places, free entry).

## How it works

`main.ts` (single file, no dependencies, Node 22 type-stripping) answers a
whole set of 10 cubes in one run: it reads `/input/<id>/cube.txt` (54-letter
Kociemba facelet string) and writes `/output/<id>/solution.txt` (moves in the
half-turn metric).

- **Coordinates**: corner twist (3^7), edge flip (2^11), slice position
  C(12,4), corner permutation (8!), UD-edge permutation (8!), slice
  permutation (4!). Move tables are built from the six face turns.
- **Pruning tables** (BFS at startup, ~1.5 s): slice+flip and slice+twist
  for phase 1; corner+slice and edge+slice for phase 2. The phase-1 tables
  are grown from the solved state, whose slice coordinate is 494 — not 0.
- **Search**: IDA* with iterative deepening on the phase-1 depth (max 12,
  13 for the fallback lengths), and IDA* again inside phase 2, so the first
  solution found for a G1 node is its shortest. Total length is tried at 20
  first, then improved (19, 18, ...) while it keeps working, else 21–24.
  All budgets count nodes, never wall-clock time, so two runs write the
  same bytes. A found solution is re-verified by replay before it is written.

## Practice-set result (kit's own practice set, scored with the kit scorer)

| cube | par | moves | points |
|------|-----|-------|--------|
| i001 | 16 | 20 | 712 |
| i002 | 14 | 20 | 592 |
| i003 | 15 | 20 | 650 |
| i004 | 16 | 20 | 592 |
| i005 | 16 | 19 | 767 |
| i006 | 14 | 20 | 592 |
| i007 | 16 | 21 | 664 |
| i008 | 15 | 18 | 756 |
| i009 | 15 | 19 | 699 |
| i010 | 15 | 20 | 650 |

**Practice score 667,388** (house baseline two-phase 1.0.0 scores 585,405 on
the same set). Runtime ~17 s for the whole set on this VM (limit is 60 s).
Two runs produce byte-identical outputs.

## Known limitation

i007's only 20-move solution found needs a 13-move phase 1 and ~104M nodes
(~7 s) to surface, so the shipped budget (25M nodes for the d1 = 13 retry)
stops at 21 moves for it. Raising that budget would buy ~+48k practice
points but costs up to ~7 s per cube that needs the retry — not taken, to
keep a wide margin under the 60 s wall on unknown grading hardware.

## Submit

This repo was built before the competition opened (entries open
2026-12-06T00:00:00Z). Create the GitHub repo only after that time
(`repo_created_after_open`), push, then bundle + submit with the make.fun
CLI. Do not submit before the opening: the repo must be created after it.
