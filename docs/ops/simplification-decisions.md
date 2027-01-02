# Simplification decisions

The owner's decisions on the optional subsystems listed in #384. Sizes are the estimates from that issue, measured on `0f12eb4` with related tests included.

| Subsystem | Approx. lines | Decision | Reason |
|---|---:|---|---|
| One-time migration tooling (`import-legacy-export.ts`, `d1-load.ts`, `legacy-postgres-export.sh`, `scripts/d1-rehearsal/`) | 1,000–1,800 | Keep | Still needed until the cutover is finished and the rollback window has closed. |
| Node runtime beside Workers | 1,500–2,500 | Keep | Both runtimes may be in use. Local development and tests also run on Node. |
| MiniMax and Anthropic providers | 600–900 | Keep | Either provider may still be configured. |
| Generate templates | 800–1,100 | Finish | #376 connects them to the Generate page. |
| Old QA scripts | part of 600–2,300 | Retire `qa-phase1-smoke.ts`; keep the rest for now | `qa:phase1 -- --count 5` replaces the smoke script, which read a legacy `option_a` field. #386 replaces or marks `qa:phase1` and `qa:samples`. |
| Curriculum extraction tooling | about 1,800 | Keep | #216 may need the extractor, and `docs/pdf-parse/README.md` documents the scripts. |

No stored user data is affected by these decisions.

## Scripts checked and kept

- `apps/api/scripts/bench-generation.ts` is the only generation performance benchmark.
- `apps/api/scripts/r2-smoke.ts` is the only live check of R2 credentials.
- `apps/api/scripts/ai-provider-smoke.ts` checks a configured provider.
- `apps/web/scripts/generate-brand-assets.mjs` regenerates the favicons and the Open Graph image.

## Revisit later

- Migration tooling can go once the rollback window in `docs/ops/SQLITE-CUTOVER.md` and `docs/ops/CLOUDFLARE.md` has closed.
- The Node runtime and the extra AI providers can go once production confirms they are unused.
- `docs/superpowers/plans/` and `docs/qa/reports/` are historical. They stay in place for now.

## Finding unused code

`pnpm check:unused` lists exports that nothing imports. Add `--ignore-tests` to include exports used only by tests, `--include-local` to include exports used only inside their own file, or a path prefix to narrow the search. The check is manual and exits with status 1 when it finds anything.
