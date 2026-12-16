# grunt-work

Picks Pokémon GO Team GO Rocket counters: the fastest *safe* team for every grunt, leader and Giovanni, given the current shadow season's lineups and the Pokémon you actually have.

- Grunts: 2 attackers plus your buddy in slot 3 (for the battle buddy heart).
- Leaders and Giovanni: 3 attackers, with shield-bait moves first.
- One saved team per grunt that holds up across every possible lineup, including a swap plan for dual-type traps.

See [docs/decisions.md](docs/decisions.md) for the rules the engine follows, and [docs/mechanics-prior-art.md](docs/mechanics-prior-art.md) for where every battle constant comes from (five open-source Rocket/PvP engines, compared with commit-pinned links).

## Setup

Requires Node 24+ (runs TypeScript directly) and pnpm.

```bash
pnpm install
pnpm test
```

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

### Keeping data current

```bash
pnpm sync:gamemaster   # pulls pvpoke; logs battle-relevant changes to CHANGES.md
pnpm sync:lineups      # scrapes leekduck; writes a new snapshot when the season changes
pnpm sync:lineups --check   # also cross-checks every slot against ScrapedDuck
pnpm validate:inventory     # checks species, moves and CP in data/inventory/
```

## Credits

- Species and move data: [pvpoke](https://github.com/pvpoke/pvpoke) (MIT).
- Rocket lineups and grunt quotes: [Leek Duck](https://leekduck.com/rocket-lineups/), cross-checked against [ScrapedDuck](https://github.com/bigfoott/ScrapedDuck).
- Fast-move rankings used as a sanity check: [Ginden/pogo](https://github.com/Ginden/pogo/tree/main/grunt-rockets) (MIT).
