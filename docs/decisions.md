# Decisions

Rulings that shape the engine and data. Update this file when a new one is made.

## V1 scope

- **Single user.** V1 is built for the repo owner only. Serving other players is V2.
- **Everything lives in git:** the pvpoke gamemaster copy, lineup snapshots, the mechanics profile, the owner's Pokémon, and generated results. No browser storage in V1.
- **The engine runs locally** as a Node CLI. The web UI is a static viewer of results committed to the repo. Running the engine for end users is V2.
- **Hosting:** a public Netlify site. Publishing `mine.json` is fine.
- **Level profiles.** Ideal teams are computed per level profile: `budget` (legendary/mythical at L40, everything else at L50) and `max` (everything at L50). Results are keyed by profile so a settings toggle can switch the whole UI and its recommendations. V1 ships one profile (`budget`); the toggle and the second profile come later.
- **Inventory entry:** the owner has 2–3 dozen built Pokémon. They're entered by decoding screenshots in a Claude session into `data/inventory/mine.json`. That JSON format is meant to become the public import format in V2, so it is versioned and has a JSON Schema.

## Battle rules

- **Grunts:** 2 attackers plus the current buddy in slot 3 (for the battle buddy heart). The buddy should not have to fight.
- **Leaders and Giovanni:** 3 attackers.
- **No megas, no weather.** Parties are saved and reused every time a grunt shows up. Megas would need re-evolving (and may be on cooldown), and weather changes, so teams must be "anytime" teams.
- **Lineups are not visible before battle.** Each grunt gets one fixed team that is robust across every possible lineup. How likely each defender is per slot is unknown: default uniform, with optional per-option weights in the lineup data.
- **Trainer level** defaults to 80 and is configurable (Rocket stats scale with it).
- **Shields:** grunts never shield. Leaders and Giovanni shield your first two charged moves. The search also tries keeping a durable lead in to use a cheap or guaranteed stat-boosting Charged Attack until the shields are gone.

## Objective

- **Grunts weigh speed 90% and survivability 10%. Leaders and Giovanni weigh speed 20% and survivability 80%.** Speed uses wall-clock time including charge animations, slower lineups and the time cost of losing. Survivability uses the expected share of the attacking party that faints. The comparison scales one minute of battle time against a full party fainting. The `--risk` multiplier scales the survivability term and the extra weight on the slowest lineup.
- **Close grunt finishes.** At or below 25% HP, the simulator uses a banked Charged Attack that will finish the defender if the fast-move race has a margin of at most one opposing hit. The simulation counts the animation time.
- **Defender movesets** are random (one fast, one charged from the current pool), so results average over them and also show the worst case. Survivability counts: Darkrai beats Chandelure against the Ghost grunt because it resists the ghost moves coming back.
- **Dual-type traps** (Sableye in the Ghost grunt's lineup) are handled by charged-move coverage and swap planning, not by type alone.

## Display

- **Show matchups and the simulated opening.** Screens highlight the team's attack types against each defender and group defenders with shared weaknesses. The team card calls out an immediate switch or the lead's shield-bait move when the simulation uses one.
- **Grunt teams are shown as 2 attackers.** The buddy slot isn't displayed.
- **Use real Pokémon GO art** (Pokémon icons, type icons, shadow treatment) so lineups read at a glance.

## Inventory and seasons

- **Inventory is season-independent** and mostly carries over; teams and results are per lineup season.
- **Budget defaults** when ranking Pokémon the owner doesn't have: legendary/mythical at L40, everything else at L50.
- **One moveset per Pokémon per season.** A physical Pokémon can be on several teams only with the same moveset.
- **Keep learned Elite TM and legacy moves.** An owned Pokémon can change its other moves with regular TMs. My Pokémon ranks missing forms by the number of distinct Rockets whose ideal teams use them.
- **No per-grunt priority setting.** Every grunt counts equally; contested Pokémon are settled by the highest-utility rule below, not by a user-set weight.
- **Highest-utility assignment.** When two teams want the same Pokémon with different movesets, remove it from each team and measure the loss. It goes where losing it hurts most: 115s → 120s for one grunt vs 105s → 140s for another means the second grunt keeps it. When a moveset serves several rockets, their losses are **summed**: the Pokémon goes to the moveset whose rockets lose the most seconds in total, not the single rocket that loses most (every grunt counts equally). If both losses are large, suggest building a second copy.
- **Additional builds.** My Pokémon lists an alternate moveset and its Rockets when settling on the first moveset costs those Rockets at least 10 combined risk-adjusted seconds after re-solving with the available substitutes. A second copy is suggested when the movesets require different Fast Attacks or more than two Charged Attacks between them.
- **Frustration** is assumed already removed from any shadow the owner has built.
- **Manual overrides** win when data is missing.

## Data

- **pvpoke gamemaster** is vendored with a `meta.json` (upstream commit, section hashes). Syncing prints a change report; results only need re-running when the `pokemon`, `moves` or `shadowPokemon` sections change.
- **Lineups** are scraped from leekduck (needed for the quotes) and snapshotted per season. A grunt is identified by name (type + gender) plus quote, since some quotes are shared.
- **Mechanics constants** live in a versioned profile with sources, based on other engines' prior art rather than a few personal calibration battles.
- **Results contract** (`src/data/results.ts`): the engine writes `data/results/<season>/<levelProfile>.json`; the site reads it at build time and falls back to `data/results/sample.json`. Each file records the inputs it was computed from (gamemaster hash, lineup season, inventory sha256, mechanics profile, trainer level) so stale results can be flagged. Change it additively, or update engine and site together.
