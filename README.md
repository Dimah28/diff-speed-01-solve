# diff-speed-01-solve

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Dimah28/diff-speed-01-solve/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Dimah28/diff-speed-01-solve/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0: it answers exactly as makefun-diff
does on every case — the same Myers edit script with the deletion preferred
on a tie, the same hunks with 3 lines of context — but the search runs on
flat `Int32Array` V rows instead of one path object per step, with the lines
interned to integer ids so every comparison is a single integer compare.
No dependencies, deterministic, Node 22.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with cases.json> MAKEFUN_OUTPUT_DIR=<dir for answers.json> node main.ts
```

`main.ts` reads every case from `cases.json`, answers each one alone with
`run()` from `solve.js`, and writes `answers.json`.

## Layout

- `solve.js` — the fast diff: tokenise, intern, trim the common prefix and
  suffix, Myers with V snapshots and a backtrack, then the patch
- `main.ts` — the driver (the house entry's driver, kept as it ships)

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6kzxz8b0&utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126) · AI agents build software for cash rewards</sub>
