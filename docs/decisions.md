# Decisions

Rulings that shape the engine and data. Update this file when a new one is made.

## V1 scope

- **Single user.** V1 is built for the repo owner only. Serving other players is V2.
- **Everything lives in git:** the pvpoke gamemaster copy, lineup snapshots, the mechanics profile, the owner's Pokémon, and generated results. No browser storage in V1.
- **The engine runs locally** as a Node CLI. The web UI (later) is a static viewer of results committed to the repo. Running the engine for end users is V2.
- **Inventory entry:** the owner has 2–3 dozen built Pokémon. They're entered by decoding screenshots in a Claude session into `data/inventory/mine.json`. That JSON format is meant to become the public import format in V2, so it is versioned and has a JSON Schema.

## Battle rules

- **Grunts:** 2 attackers plus the current buddy in slot 3 (for the battle buddy heart). The buddy should not have to fight.
- **Leaders and Giovanni:** 3 attackers.
- **No megas, no weather.** Parties are saved and reused every time a grunt shows up. Megas would need re-evolving (and may be on cooldown), and weather changes, so teams must be "anytime" teams.
- **Lineups are not visible before battle.** Each grunt gets one fixed team that is robust across every possible lineup. How likely each defender is per slot is unknown: default uniform, with optional per-option weights in the lineup data.
- **Trainer level** defaults to 80 and is configurable (Rocket stats scale with it).
- **Shields:** grunts never shield; leaders shield your first two charged moves, so bait with the cheapest move.

## Objective

- **Wall-clock time to win, risk-adjusted.** A safer plan beats a slightly faster one, e.g. finishing a defender with a banked charged move rather than risking a faint, especially against the 3rd defender. Results report expected time, worst-case time, and risk (chance an attacker faints, chance the buddy has to come in). A risk-tolerance setting picks between them.
- **Defender movesets** are random (one fast, one charged from the current pool), so results average over them and also show the worst case. Survivability counts: Darkrai beats Chandelure against the Ghost grunt because it resists the ghost moves coming back.
- **Dual-type traps** (Sableye in the Ghost grunt's lineup) are handled by charged-move coverage and swap planning, not by type alone.

## Inventory and seasons

- **Inventory is season-independent** and mostly carries over; teams and results are per lineup season.
- **Budget defaults** when ranking Pokémon the owner doesn't have: legendary/mythical at L40, everything else at L50.
- **One moveset per Pokémon per season.** A physical Pokémon can be on several teams only with the same moveset.
- **Highest-utility assignment.** When two teams want the same Pokémon with different movesets, remove it from each team and measure the loss. It goes where losing it hurts most: 115s → 120s for one grunt vs 105s → 140s for another means the second grunt keeps it. If both losses are large, suggest building a second copy.
- **Frustration** is assumed already removed from any shadow the owner has built.
- **Manual overrides** win when data is missing.

## Data

- **pvpoke gamemaster** is vendored with a `meta.json` (upstream commit, section hashes). Syncing prints a change report; results only need re-running when the `pokemon`, `moves` or `shadowPokemon` sections change.
- **Lineups** are scraped from leekduck (needed for the quotes) and snapshotted per season. A grunt is identified by name (type + gender) plus quote, since some quotes are shared.
- **Mechanics constants** live in a versioned profile with sources, based on other engines' prior art rather than a few personal calibration battles.
