# grunt-work

Pokémon GO Rocket counter optimizer. Read `docs/decisions.md` first: it holds the owner's rulings (V1 is single-user, everything in git, risk-adjusted wall-clock objective, one moveset per Pokémon per season, no megas/weather). Add new rulings there.

## Commands

- `pnpm test`: vitest. `pnpm typecheck`: tsc.
- `pnpm sync:gamemaster`, `pnpm sync:lineups [--check]`: refresh upstream data (see README).
- `pnpm validate:inventory`: run after editing anything in `data/inventory/`.
- `pnpm sync:assets`: art for the site; run when lineups, inventory or results name a new species.
- `pnpm web:dev`, `pnpm web:build`: the static site in `web/` (Vite + React). It reads `data/` at build time through `src/site/site-data.ts`.

## Conventions

- Node 24 runs `.ts` files directly (type stripping): only erasable syntax (no enums, namespaces or constructor parameter properties), and relative imports include the `.ts` extension.
- Species and move IDs are pvpoke's (`weezing_galarian`, `DOUBLE_KICK`). Lineups and inventory store the non-shadow `speciesId`; shadow is a separate flag/variant and the engine applies the shadow modifiers.
- Never hand-edit `data/upstream/`; re-run the sync. JSON written by scripts goes through `formatJson` so git diffs stay readable.
- Mechanics constants belong in `data/mechanics/<version>.json` with a source and confidence for each value, never inline in engine code.

## Adding the owner's Pokémon from screenshots

Decode each screenshot into an entry in `data/inventory/mine.json`: species, variant (normal/shadow/purified), level, IVs, CP, fast move, charged moves (two entries only if the second move is unlocked). Include `cp` so validation can catch a misread level or IV, then run `pnpm validate:inventory` and fix every error.
