# grunt-work

Picks Pokémon GO Team GO Rocket counters: the fastest *safe* team for every grunt, leader and Giovanni, given the current shadow season's lineups and the Pokémon you actually have.

- Grunts: 2 attackers plus your buddy in slot 3 (for the battle buddy heart).
- Leaders and Giovanni: 3 attackers, with shield-breaking openings considered.
- Rankings favor speed in grunt fights (90% speed, 10% survivability) and keeping attackers alive against leaders and Giovanni (20% speed, 80% survivability).
- One saved team per grunt that holds up across every possible lineup, including a swap plan for dual-type traps.

See [docs/decisions.md](docs/decisions.md) for the rules the engine follows, and [docs/mechanics-prior-art.md](docs/mechanics-prior-art.md) for where every battle constant comes from (five open-source Rocket/PvP engines, compared with commit-pinned links).

## Setup

Requires Node 24+ (runs TypeScript directly) and pnpm.

```bash
pnpm install
pnpm test
```

## Site

A static viewer of the committed data, phone first, deployed to Netlify (`netlify.toml`). It reads the lineups, `mine.json` and the results at build time, so there's no backend.

```bash
pnpm web:dev     # http://localhost:5173
pnpm web:build   # static site in web/dist
```

- **Lineups**: every rocket, one open at a time on phone (a list with the selected rocket beside it on desktop). Each shows a team picker (S-Tier, AA-Tier, Yours), the team's moves with any TM or second-move unlock needed, and a per-round weakness grid with the team's attack types ringed.
- **My Pokémon** and **Settings** are read-only in V1. Settings shows which results file is live and whether it's the sample or stale against the current inputs.
- Results come from `data/results/<season>/budget.json` when the engine has written it, else `data/results/sample.json` (placeholder teams for four rockets). `SITE_PROFILES` in `src/site/site-data.ts` lists the level profiles the site ships; adding `max` there adds a Budget/Max switch to Settings that changes every screen.

## Data

Everything is committed to git so results are reproducible.

| Path | What | Updated by |
|---|---|---|
| `data/upstream/pvpoke/gamemaster.json` | pvpoke's species and PvP move stats, reformatted for readable diffs | `pnpm sync:gamemaster` |
| `data/upstream/pvpoke/meta.json` | Upstream commit, raw-file hash and hashes of the battle-relevant sections | `pnpm sync:gamemaster` |
| `data/upstream/pvpoke/CHANGES.md` | Log of battle-relevant upstream changes (species, move pools, move stats, shadow eligibility) | `pnpm sync:gamemaster` |
| `data/lineups/<season>.json` | Rocket lineups per shadow season, with quotes and pvpoke species IDs | `pnpm sync:lineups` |
| `data/lineups/species-overrides.json` | leekduck names that need a manual species ID | by hand |
| `data/inventory/mine.json` | Your built Pokémon (format: `inventory.schema.json`) | by hand / Claude from screenshots |
| `data/inventory/example.json` | Example inventory | by hand |
| `data/mechanics/<version>.json` | Battle constants (turn timing, Rocket stat scaling, NPC pauses) with sources | by hand |
| `data/results/sample.json` | Placeholder results in the engine's format, used by the site until real results exist | by hand |
| `web/public/assets/` | Pokémon GO art the site serves: Pokémon and type icons, shadow/purified badges, rocket portraits | `pnpm sync:assets` |

### Keeping data current

```bash
pnpm sync:gamemaster   # pulls pvpoke; logs battle-relevant changes to CHANGES.md
pnpm sync:lineups      # scrapes leekduck; writes a new snapshot when the season changes
pnpm sync:lineups --check   # also cross-checks every slot against ScrapedDuck
pnpm validate:inventory     # checks species, moves and CP in data/inventory/
pnpm sync:assets            # downloads art for every defender, owned Pokémon and results attacker
```

Run `pnpm sync:assets` after a lineup change, an inventory change or new results that name a new species; `pnpm test` fails while any icon is missing.

## Credits

- Species and move data: [pvpoke](https://github.com/pvpoke/pvpoke) (MIT).
- Rocket lineups and grunt quotes: [Leek Duck](https://leekduck.com/rocket-lineups/), cross-checked against [ScrapedDuck](https://github.com/bigfoott/ScrapedDuck).
- Pokémon GO art: © Niantic, Inc. and The Pokémon Company, from [PokeMiners/pogo_assets](https://github.com/PokeMiners/pogo_assets). This is a fan project, not affiliated with Niantic, Nintendo or The Pokémon Company.
- Fast-move rankings used as a sanity check: [Ginden/pogo](https://github.com/Ginden/pogo/tree/main/grunt-rockets) (MIT).
