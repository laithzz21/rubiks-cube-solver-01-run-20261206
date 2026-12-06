# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/laithzz21/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/laithzz21/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A two-phase (Kociemba-style) 3x3x3 solver written from scratch in a single
`main.ts` (Node 22, no dependencies). It reads each
`/input/<id>/cube.txt` facelet string and writes a short move sequence to
`/output/<id>/solution.txt`.

All coordinate move tables (twist, flip, UD-slice, corner/edge/slice
permutations) and BFS pruning tables are generated at startup from the six
basic face turns — no lookup data is shipped. Phase 1 enumerates solutions
into the `<U,D,R2,F2,L2,B2>` subgroup by increasing depth; each endpoint is
finished with an optimal phase-2 IDA* search bounded by the best total so
far. The search runs in six directions — the three choices of subgroup axis
(whole-cube rotations) and, for each, the inverse cube. Work is budgeted by
a fixed node count per cube, never by the clock, so output is deterministic.
