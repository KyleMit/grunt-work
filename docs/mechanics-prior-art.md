# Rocket battle mechanics: what existing engines encode (prior art)

Researched 2026-12-16. Every value below cites source code (or a data file the code reads), pinned to a commit.
"Turn" = 0.5 s battle turn throughout.

## Engines read

| Key | Repo (commit) | What it is | Weight |
|---|---|---|---|
| **SB** | [danshestak/shadow-battler](https://github.com/danshestak/shadow-battler) @ `1919fe8` (pushed 2026-11-30) | Java. Live site shadowbattler.com. Exhaustive search for fastest player win vs. a deterministic NPC, averaged over every lineup × moveset. Models wall-clock time. | High (only engine that optimises clock time) |
| **HH** | [hestonhamilton/pokemon_go_analyzer](https://github.com/hestonhamilton/pokemon_go_analyzer) @ `f10076f` (pushed 2026-12-16) | Python. PvPoke turn core ported line-by-line + Rocket layer with **dated eras** and an evidence-graded ledger. Turn counts only, no animation time. | High (best-sourced; tracks history) |
| **PP** | [pvpoke/pvpoke](https://github.com/pvpoke/pvpoke) @ `e19c056` | JS. Canonical PvP engine. No Rocket mode, but the turn/damage core everyone ports. | High for turn/damage rules |
| **TT** | [tncbbthositg/poke-trainer-teams](https://github.com/tncbbthositg/poke-trainer-teams) @ `039fe8b` (pushed 2026-08-03) | TS. "Rocket Pair Lab", experimental proxy sim; mechanics in a JSON config with provenance labels. | Medium (stats good; pauses outdated) |
| **EP** | [EmilyPerry0/BestRocketCounters](https://github.com/EmilyPerry0/BestRocketCounters) @ `911f3ff` (pushed 2026-10-04) | Python. Early-stage 1v1 sim. | Low for battle rules (omits 1.3 and shadow on Rocket side); useful for its measured-float rCPM table |
| **PB** | Pokebattler `https://fight.pokebattler.com/rocket` (closed source) | Public JSON only. | Low (publishes stale 2019 tier block) |

Searched and skipped (no real Rocket sim code): s1ghn/GO-Rocket-Rankings (fast-move DPT ranker with a 2019 `0.63251*2` rCPM), alex-ameen/cpoke (C PvP sim; "Rocket Grunt" only appears as the name of its naive AI), tommay/pokemon-go, biowpn/GoBattleSim, AMindJoke/PoGoPVPSimulator, timendum/pygopvp. GitHub search for `"rocket grunt"`, `"go rocket pokemon"`, `rocketCPM`, `rocket_cpm`, `rocketCpMultiplier`, `"rocket stun"` found nothing else.

Link prefixes used below:
- SB = `https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model`
- HH = `https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290`
- PP = `https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e`
- TT = `https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb`
- EP = `https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f`

(Full URLs are written out below so they're clickable.)

---

## 1. Damage formula, rounding, multipliers

**Formula (all serious engines agree):**
`damage = floor(power × STAB × (atk_eff / def_eff) × effectiveness × 0.5 × 1.3) + 1`
where `atk_eff = atk × stageMult × (1.2 if shadow)` and `def_eff = def × stageMult × (0.8333333 if shadow)`. A shielded charged move does **1** damage.

| Item | PP | HH | SB | TT | EP |
|---|---|---|---|---|---|
| Formula + `floor()+1` | [DamageCalculator.js#L68](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L68) | [damage.py#L143-L153](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L143-L153) (exact PP op order) | [BattleContext.java#L116-L154](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L116-L154) + `(short)(1 + x)` truncation [#L234-L250](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L234-L250) (computed in Java `float`) | [docs/team-go-rocket-math.md](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/docs/team-go-rocket-math.md) | [engine.py#L198-L208](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L198-L208) — **no 1.3 bonus** |
| 1.3 trainer-battle bonus | `1.2999999523162842` (float32) [#L3](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L3) | same literal [damage.py#L26](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L26) | `1.3f` [#L10](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L10) | 1.3 | absent (bug) |
| STAB | `1.2000000476837158` [#L7](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L7) | same [#L30](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L30) | `1.2f` [#L11](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L11) | 1.2 | 1.2 |
| Effectiveness | 1.6000000238 / 0.625 / 0.390625, multiplied per defending type [#L4-L6](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L4-L6), [#L140-L158](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L140-L158) | same [#L27-L29](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L27-L29) | `Math.pow(1.6, n)`, n∈{-2..1} [Type.java#L24-L53](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Type.java#L24-L53) (immunity = 1.6^-2 = 0.390625) | 1.6/2.56/0.625/0.390625 | GM table |
| Shadow atk / def | `1.2` / `0.83333331` [#L8-L9](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L8-L9), applied in [Pokemon.js#L2091-L2110](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/pokemon/Pokemon.js#L2091-L2110) | same [stats.py#L23-L24](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/stats.py#L23-L24) | `6/5f`, `5/6f` [#L12-L13](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L12-L13) | 1.2, 5/6 | 1.2 / GM value (player only) |
| Stat stages | `(4+s)/4` up, `4/(4-s)` down, ±4, divisor 4 [Pokemon.js#L2113-L2130](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/pokemon/Pokemon.js#L2113-L2130) | same [damage.py#L82-L86](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L82-L86) | same table [#L14-L24](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L14-L24) | same | — |
| Shielded charged damage | 1 [Battle.js#L1194-L1200](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L1194-L1200) | 1 [damage.py#L153](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/damage.py#L153) | **0** (`// TODO: add shield damage`) [BattleState.java#L222-L228](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L222-L228) | 1 | 1 [#L380-L396](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L380-L396) |
| Charge-minigame multiplier | AI forced to 1.0 [#L26-L29](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/DamageCalculator.js#L26-L29) | 1.0; optional Rocket charged scale `0.5625` (2019 single measurement, "outdated") [rocket.py#L59](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L59), [#L300-L305](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L300-L305) | 1.0 | 1.0, configurable `rocket_ai_charged_attack_quality` [mechanics.json#L111-L117](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/public/data/mechanics.json#L111-L117) | 1.0 |

**Do Rocket defenders get the shadow bonus? Yes** (both directions: they hit 1.2× harder and take 1.2× more).
- HH forces shadow on the Rocket side and rejects a flag that says otherwise: [rocket.py#L233-L246](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L233-L246), [battle.py#L303-L304](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L303-L304). Evidence: Venonic 2023 (stats fitting damage only matched CP when shadow terms were included); a TL76 video from July 2026 (Mega Mewtwo Y 3 Confusions vs Shadow Mewtwo 4) only fits with both the 1.3 bonus and the Rocket shadow defence penalty ([docs/rocket-pokemon.md#L72-L80](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-pokemon.md#L72-L80), [#L112-L117](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-pokemon.md#L112-L117)).
- SB: opponents are `*_shadow` species ([opponent_data.json](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/resources/json/prod/opponent_data.json)), and `isShadow()` feeds both multipliers ([BattleContext.java#L116-L133](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L116-L133)).
- TT: "Rocket Pokemon count as Shadow Pokemon for incoming and outgoing damage" ([team-go-rocket-math.md](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/docs/team-go-rocket-math.md)).
- PB models every defender as `*_SHADOW_FORM`.
- **EP disagrees**: Rocket stats skip the shadow multipliers ([engine.py#L322-L334](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L322-L334)) and the damage has no 1.3. That's a bug, not a different reading.

Precision notes: PP uses float32-valued literals in double arithmetic, and HH copies them on purpose. SB computes damage in Java `float`, which can flip knife-edge breakpoints. **Recommendation:** copy PP's literals and its left-to-right order.

---

## 2. Rocket defender stats, rank, rCPM

**Formula (SB, HH, TT, EP all agree; Venonic, Mar 2023, [r/TheSilphRoad 122pfk8](https://www.reddit.com/r/TheSilphRoad/comments/122pfk8/)):**
```
attackIV  = floor(2/3 × baseAtk + 25)        // Rocket-only, can be ≫ 15
ATK       = (baseAtk + attackIV) × rCPM × rank
DEF       = (baseDef + 15)        × rCPM × rank
HP_exact  = floor(0.6 × (baseSta + 15)) × rCPM × rank
HP        = floor(HP_exact)        // CP uses HP_exact
rank      = 1.00 grunt (and decoy/Jessie/James), 1.05 leader, 1.15 Giovanni
```
- HH: [stats.py#L145-L175](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/stats.py#L145-L175), ranks [#L25](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/stats.py#L25).
- SB: [Creature.java#L245-L270](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Creature.java#L245-L270). It writes ATK as `floor((base+15)×5/3)`, which is the same thing for integer bases, and HP as `floor((base+15)×3/5)`. It also applies `max(10, HP)`.
- TT: [rocketStats.ts#L39-L50](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/rocketStats.ts#L39-L50).
- EP: [engine.py#L63-L65](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L63-L65), [#L161-L179](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L161-L179).

Outdated models, kept for history (HH [docs/rocket-npc-stats.md](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-npc-stats.md)):
- 2019: Pokebattler L27/L30 CPM with ×3 atk / ×2 def. PB's `/rocket` endpoint still publishes this: `info.attackMultiplier 3.0`, `defenseMultiplier 2.0`, `staminaMultiplier 1.0`, `combatTimeMs 180000`.
- Nov 2019: GamePress ×4 / ×2 with ranks 1.2 / 1.25.
- 2021: ×2 / ×0.8 / ×1.1.
Don't use any of them.

**rCPM table.** The current table (Dec 2025, Flyfunner, [1puc05x](https://www.reddit.com/r/TheSilphRoad/comments/1puc05x/)) runs TL8–80 to 3 decimals and is read as float32, so apply `Math.fround`. The study states that precision, and HH ([rcpm.json#L326](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rcpm.json#L326)) and TT ([rocketStats.ts#L71](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/rocketStats.ts#L71)) cast it. SB's frontend casts with `fround`, but its Java backend uses doubles.
- **Encoded in this repo** as `rcpmByTrainerLevel` in `data/mechanics/rocket-2026-03.json` (levels 8–80; Rocket battles unlock at TL8, and every engine throws below 8).
- Encoded in: SB [Creature.java#L131-L223](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Creature.java#L131-L223), HH [rcpm.json#L326](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rcpm.json#L326), TT [rocketStats.ts#L16-L24](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/rocketStats.ts#L16-L24), EP [engine.py#L71-L145](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L71-L145) (measured floats from u/eli5questions' spreadsheet).
- All four agree at every level **except TL18**:
  - **0.712:** HH [rcpm.json#L374](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rcpm.json#L374) and TT [rocketStats.ts#L17](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/rocketStats.ts#L17), both transcribed from the post.
  - **0.72:** SB [Creature.java#L152](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Creature.java#L152) and EP `0.719999731` [engine.py#L82](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L82).
  - EP's measured floats match the 3-decimal table within 5×10⁻⁶ (relative) at all 72 other levels. 0.72 also keeps the level-to-level step smooth (+0.037, +0.035), while 0.712 gives +0.029, +0.043.
  - **I used 0.72.** I could not re-read the Reddit post because the fetch was blocked.
- Dated variant: the pre-Oct-2025 table (fugerappi 2023, TL8–50, [HH rcpm.json#L26](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rcpm.json#L26)) is not carried into this repo. In the level-80 update the values moved down the table: old TL40 ≈ new TL70, and old TL50 (1.315) = new TL80.

---

## 3. NPC pause ("stun") turns

**Dated history (HH, the only engine that tracks it):** [rocket_rules.json#L17-L75](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rocket_rules.json#L17-L75). Source: the [9db.jp table](https://9db.jp/pokemongo/data/24341), cross-checked by cwizz1 ([r/TheSilphArena 1vyspr1](https://www.reddit.com/r/TheSilphArena/comments/1vyspr1/), Aug 2026; [#L77-L95](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rocket_rules.json#L77-L95)).

| Pause after… | ≤ 2025-12-10 | 2025-12-10 → 2026-03-12 | **≥ 2026-03-12 (current)** | cwizz1 (Aug 2026) |
|---|---|---|---|---|
| any charged move (either side) | 5 | 8 | **7** (measured-reproduced) | 7 |
| faint + replacement (either side) | 7 | 12 | **7** (measured-reproduced) | 7 |
| player manual swap | 7 | 12 | **9** (conflicting) | "functionally 6" |
| fast move slips in after an opposing charged move starts | no | yes | yes | |
| simultaneous charged moves both fire | no (first only) | yes | yes | |
| leader timeout = loss | yes | no | no | |

How HH composes these ([rocket.py#L294-L314](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L294-L314), [#L358-L366](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L358-L366)):
- A pause blocks only **new** Rocket inputs. A fast move already in flight still lands.
- **Charged move resolving on turn t:** PvPoke's post-charge no-input turn (t+1) comes first, then the pause covers t+2 … t+N+1. The Rocket resumes on t+N+2, so it's idle 8 turns with N = 7. Grade: "practitioner-reproduced". cwizz1 and Jason2890 say 6 fast-move turns between your charged moves is the safe maximum.
- **Faint pause:** starts at the replacement's arrival and lasts t+1 … t+N.
- **A replacement's pause overrides** any charged-move pause already running (owner in-game test, 16 Nov 2026). Otherwise overlapping pauses take the later end.
- **Triggers:** by default any charged move (either side) and any replacement (either side). Narrower options exist (`player_charged`, `rocket_replacement`); [rocket.py#L45-L67](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L45-L67).

**SB** (single, undated): `STUN_TURNS = 8` [BattleContext.java#L41](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L41). A stun is queued with `fulfills = now + STUN_TURNS − 1` ([BattleState.java#L164-L176](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L164-L176)), so the NPC is effectively idle for **7 turns**.
- **Triggered by:** any charged move from either side ([#L288](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L288)) and any switch, player or NPC, including replacements after a faint ([#L317](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L317)).
- **A fast move already in progress finishes before the stun starts** ([#L479-L490](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L479-L490)). A new trigger during a stun restarts it ([#L484-L486](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L484-L486)).
- **Quirk:** if the NPC has the energy when the stun would start, it throws its charged move *instead of* stunning ([#L470-L476](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L470-L476)). HH blocks every input during a pause.
- SB has no separate post-charge no-input turn, so it counts **one turn fewer** than HH (7 vs 8 idle turns after a charged move).

**TT:** 4 turns after the player's charged move ([engine.ts#L873-L874](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/engine.ts#L873-L874)) and 4 turns after a player switch-in ([#L971-L972](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/engine.ts#L971-L972)). Configured in [mechanics.json#L23-L37](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/public/data/mechanics.json#L23-L37) from the older Bulbapedia/GamePress "2 s / 4 turns". **Outdated.**

**EP / PP:** no pauses. PP is PvP and only has the one no-input turn after a charged move ([Battle.js#L341-L343](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L341-L343)).

**Recommendation:** use the current era as `profile.pauses = { afterCharged: 7, afterFaintReplacement: 7, afterPlayerSwap: 9 (alt 6) }`, added on top of the 1-turn post-charge lock, with triggers from either side and a switch-in pause that overrides a running one. Keep the Dec-2025 and pre-Dec-2025 eras as alternate profiles. Expose a ±1 turn sensitivity band; HH's site tests 6–8.

---

## 4. NPC behaviour policy

- **Charged moves:** every engine fires **as soon as energy ≥ cost** (and the NPC isn't paused).
  - SB [BattleState.java#L469-L472](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L469-L472), HH `ChargedWhenReady` [rocket.py#L431](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L431) / [battle.py#L144-L153](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L144-L153), EP [engine.py#L233-L243](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L233-L243), TT (sourced energy).
  - HH grades this "assumed, unmeasured" (ledger l, [docs/rocket-pokemon.md#L201-L207](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-pokemon.md#L201-L207)). No engine randomises or holds energy.
- **Fast-move cadence:** back-to-back fast moves; the move's turn count is its duration, and energy is capped at 100.
- **Moveset:** each Rocket Pokémon has **one fast + one charged** move (SB, HH, EP, TT).
  - **SB:** fast × charged from the species pool **minus elite and legacy moves**. Frustration is tagged legacy, so it's excluded ([Species.java#L136-L139](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Species.java#L136-L139), [#L158-L176](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Species.java#L158-L176)). It enumerates every lineup combination × every moveset ([OpponentBattleSolver.java#L35-L52](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/OpponentBattleSolver.java#L35-L52)) and takes a **uniform average** ([BattleResult.java#L89-L131](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleResult.java#L89-L131)). Losses are excluded from the time average and counted in win%. Score = `1e8 / time × win%` ([#L155-L158](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleResult.java#L155-L158)).
  - **HH:** all fast × charged pairs, uniform ([winrate.py#L50-L62](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/winrate.py#L50-L62), [#L166-L167](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/winrate.py#L166-L167)). Elite and legacy moves are *included* unless you pass `--exclude-elite-legacy`. Characters get equal weight: "no encounter-rate source exists" ([topn.py#L34-L37](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/topn.py#L34-L37)).
  - **TT:** deterministic: first fast move + highest-damage charged move.
  - **PB:** averages every moveset (`aggregation=AVERAGE`).
  - **Slot probabilities:** no engine has encounter weights; all use uniform weights within a slot.
- **NPC order / switching:** fixed slot order, and the NPC never switches voluntarily (all).

---

## 5. Player swaps and the time limit

- **Swap cooldown:** 45 s (PP [Player.js#L22](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/pokemon/Player.js#L22); SB declares `SWITCH_COOLDOWN = 45000` but comments it out because it simulates no voluntary swaps, [BattleContext.java#L29](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L29); HH docs cite the GM value of 45 s).
- **Free swap after a faint:** yes. PP starts the switch timer only when the outgoing Pokémon has HP > 0 ([Battle.js#L991-L1007](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L991-L1007)). SB branches over every surviving replacement at no turn cost ([BattleState.java#L440-L467](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L440-L467)). Replacements reset buffs, clear queued actions and reset cooldowns (PP [#L573-L577](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L573-L577), [#L608-L610](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L608-L610); HH [battle.py#L471-L483](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L471-L483)). The game gives 12 s to pick a replacement (HH docs); PP's emulator force-switches after 13 s ([Battle.js#L569](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L569)).
- **Battle time limit:** the engines disagree.

  | Engine | Limit |
  |---|---|
  | HH | **1440 turns (720 s) + 14 turns (7 s) per resolved charged move, either side, shields included** ([rocket_rules.json#L96-L108](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/data/rocket_rules.json#L96-L108), [rocket.py#L286-L287](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L286-L287), [#L309-L310](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L309-L310)). Measured once from 2 videos ([1q13cga](https://www.reddit.com/r/TheSilphRoad/comments/1q13cga/)). Timeout decided like GBL: more Pokémon left wins, then HP% ([#L334-L352](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L334-L352)). Before Dec 2025, a leader timeout counted as a loss. |
  | SB | `timeElapsed > 720000` ms, wall clock including its charge animation times ([BattleState.java#L398-L401](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L398-L401)) |
  | PP (PvP) | 240 s ([Battle.js#L636](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L636)) |
  | PB | `combatTimeMs: 180000` |
  | EP | 600 turns ([engine.py#L309](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L309)) |
  | TT | 240 turns ([engine.ts#L534](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/src/domain/battle/engine.ts#L534)) |

  **Recommendation:** ~720 s of game clock + ~7 s per charged move. In practice it never binds for grunts.

---

## 6. Wall-clock overheads (time-to-win in seconds)

| Event | SB | PP | HH | TT |
|---|---|---|---|---|
| Turn | 500 ms ([#L27](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L27)) | 500 ms ([Battle.js#L38](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L38)) | 0.5 s ([battle.py#L21](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L21)) | 0.5 s |
| Player charged move | **10 s** incl. minigame + animation ([#L31](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L31)) | 10 s `chargedMinigameTime` ([#L58](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L58), [#L506-L516](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L506-L516)); emulator: 6 s minigame, damage at 8 s, neutral at 10 s ([#L946-L968](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L946-L968)); "instant" moves 1 s / 3 s ([#L913-L924](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L913-L924)) | not modelled; the game timer extends 7 s per charged move | 10 s, "unverified", unused ([mechanics.json#L38-L45](https://github.com/tncbbthositg/poke-trainer-teams/blob/039fe8b574082593e5a2123a9290efed87a3a6fb/public/data/mechanics.json#L38-L45)) |
| NPC charged move | **7 s** ("animations + how quickly a player can shield", [#L37](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L37)) | 10 s | — | — |
| Faint → next Pokémon | **1 s**, counted once even if both faint ([#L39](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L39), [BattleState.java#L354-L357](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L354-L357)) | AI replacement 0.5 s ([#L583](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L583)) | — | — |
| Intro / outro, reward screens | not modelled | not modelled | not modelled | not modelled |

Reading: the only measured anchor is HH's "+7 s per charged move" timer extension, which matches SB's 7 s NPC charged move. SB's 10 s for the player's move includes the swipe minigame. Nobody models intro/outro, so if you want those, they're a constant per battle.

---

## 7. Charged-move ties (CMP) and same-turn ordering

- **PP:**
  - Priority: charged moves +10, then +1 to the side whose **unmodified** `stats.atk` is higher; switches +20; fast moves 0 ([Battle.js#L777-L790](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L777-L790)).
  - If attacks are equal, priority is off and both charged moves fire even if the first KOs ([#L259-L265](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L259-L265), [#L479](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L479)).
  - A fast move resolving on the same turn as a charged move comes after it, and is void if the charged move KO'd its user ([#L451-L460](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L451-L460)).
- **HH:** PP's ordering ([battle.py#L353](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L353)), but in the current era `both_charged_fire = true`: the loser's simultaneous charged move **still fires even if the winner KO'd it** ([battle.py#L385-L395](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L385-L395)). Before Dec 2025, only the first fired.
- **SB:** higher raw attack wins and a tie goes to the NPC ([BattleState.java#L366-L371](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L366-L371)). The second move is cancelled if the first KOs ([#L380-L384](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L380-L384)). It explicitly does *not* give a lethal fast move priority over a charged move ([#L372-L374](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L372-L374)).
- **EP:** higher attack first, ties to the player ([engine.py#L400-L450](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L400-L450)). It also encodes an old "charged cancels the opposing fast move; freeze if that fast move would have been lethal" rule.
- **Recommendation:** use PP ordering with raw-attack CMP. For the current era, let the CMP loser's charged move still fire (HH/9db). Rocket attack is usually far above the player's, so the NPC almost always wins CMP.

---

## 8. Leader / Giovanni shields

Grunts: 0 shields (or "has 2, never uses them"). Leaders and Giovanni: block the **player's first two charged moves**, no decision logic.
- SB [Opponent.java#L34-L36](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/Opponent.java#L34-L36) + "enemy AI always shields if they have them" [BattleState.java#L215-L228](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L215-L228). SB also makes the *player* always shield the NPC's first two charged moves.
- HH [rocket.py#L249-L280](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L249-L280). Player shield policy: `first_two` by default, or `never` / `threshold`.
- EP [engine.py#L503](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L503); TT mechanics.json.
- Shields carry across the whole 3-Pokémon battle (not per Pokémon) in SB and HH.
- **Disagreement:** a shielded hit does 1 damage everywhere except SB (0).

---

## 9. Other things that move time-to-win or survival

1. **Fast-move timing.**
   - PP: cooldown starts at submission, and damage registers `turns − 1` turns later, i.e. on the move's last turn. Fast moves still in flight when a charged move resolves ("floating") land right after it ([Battle.js#L367](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L367), [#L405-L409](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L405-L409)). HH ports this ([battle.py#L360-L369](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L360-L369)).
   - SB: damage at `start + turns`; floating fast moves processed inside the charged move ([BattleState.java#L280-L283](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L280-L283)).
   - HH current era: the opposing fast move "slips in". Pre-Dec-2025 it was voided ([rocket.py#L316-L323](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/rocket.py#L316-L323)).
2. **After a charged move:** neither side may start an attack the next turn, and both cooldowns reset to 1 turn (PP [#L341-L343](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L341-L343), [#L546-L550](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L546-L550); HH [battle.py#L460-L461](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L460-L461)). Energy is paid on resolution.
3. **Energy cap 100** (PP [#L1339](https://github.com/pvpoke/pvpoke/blob/e19c05632673bfa9b5f4ea6e4516fb76e1c5297e/src/js/battle/Battle.js#L1339); HH [battle.py#L22](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L22); SB [BattleState.java#L209-L213](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleState.java#L209-L213); EP [#L27](https://github.com/EmilyPerry0/BestRocketCounters/blob/911f3ff5373bfc681df9230c9228e01508f9fb6f/battle/engine.py#L27)). Everyone starts at 0 energy and each new Rocket Pokémon starts at 0. In a 3v3, the player's energy and HP carry over to the next opponent.
4. **Buffs/debuffs:** ±4 stages, reset on switch.
   - SB applies only effects with chance > 0.8 ([BattleContext.java#L44](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L44), [#L79](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/BattleContext.java#L79)).
   - HH applies guaranteed effects plus PP's deterministic "meter" for chance effects ([battle.py#L212-L225](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L212-L225), [#L443-L453](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L443-L453)).
   - TT applies guaranteed effects only.
   - The real game rolls chance effects.
5. **Player policy (matters for the "safe" vs "fastest" choice):**
   - SB searches every player choice (charged move 0/1/fast each turn, every replacement order) for the **minimum wall-clock win**, pruning dominated states ([TeamBattleSolver.java#L76-L134](https://github.com/danshestak/shadow-battler/blob/1919fe84d855007944d28508c53ab6ddcc7b22b9/backend/src/main/java/com/shadowbattler/simulator/model/battle/TeamBattleSolver.java#L76-L134)). That is optimal play, not a "safe" policy.
   - HH uses "first affordable charged move" (or a bait-then-best policy, [battle.py#L104-L134](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/src/pogo_analyzer/sim/battle.py#L104-L134)).
   - Neither models a risk-averse "finish with a charged move" policy. That would be new.
6. **Player Pokémon stats:** standard CPM (PP table), `HP = max(10, floor((base+iv)·cpm))`; a shadow player Pokémon gets 1.2 / 0.8333.
7. **Moves:** use the **PvP** (`combatMove`) power/energy/turns as of the battle date. HH stresses the move table must be dated, because fixtures only reproduce with the powers in force at the time ([docs/simulator-verification.md ledger row i](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/simulator-verification.md)).
8. **No** weather, friendship or mega-team boosts in Rocket battles (HH [docs/rocket-pokemon.md#L244-L258](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-pokemon.md#L244-L258)).
9. **SB's results are disputed** by players in [r/TheSilphRoad 1xsz8v1](https://www.reddit.com/r/TheSilphRoad/comments/1xsz8v1/), as noted by HH ([docs/rocket-pokemon.md#L267-L268](https://github.com/hestonhamilton/pokemon_go_analyzer/blob/f10076f45e63596490550cca1dd480cb59709290/docs/rocket-pokemon.md#L267-L268)). I couldn't read the thread. The likely causes are the issues listed here: shields doing 0 damage, no post-charge lock, float-precision damage, and the NPC's charged move pre-empting the stun.

---

## Recommended mechanics profile (`rocket-2026-03`)

```jsonc
{
  "turnMs": 500,
  "damage": { "bonus": 1.2999999523162842, "stab": 1.2000000476837158,
              "se": 1.6000000238418579, "resist": 0.625, "doubleResist": 0.390625,
              "rounding": "floor+1", "shieldedDamage": 1 },
  "shadow": { "atk": 1.2, "def": 0.83333331, "rocketDefendersAreShadow": true },
  "rocketStats": { "atkIV": "floor(2/3*base+25)", "defIV": 15, "hp": "floor(floor(0.6*(base+15))*rcpm*rank)",
                   "rank": { "grunt": 1.0, "leader": 1.05, "giovanni": 1.15 },
                   "rcpmTable": "rcpm.json (fround)" },
  "pauses": { "afterAnyChargedTurns": 7, "addsToPostChargeLockTurn": true,
              "afterReplacementTurns": 7, "replacementOverridesRunningPause": true,
              "afterPlayerSwapTurns": 9, "afterPlayerSwapAlt": 6 },
  "npc": { "chargedPolicy": "whenAffordableAndNotPaused", "moves": "1 fast + 1 charged, uniform over pool, no Frustration",
           "order": "fixed", "shields": { "grunt": 0, "leader": 2, "giovanni": 2, "policy": "firstTwoPlayerCharged" } },
  "turnRules": { "cmp": "higher raw atk; tie -> both", "cmpLoserStillFires": true, "fastSlipIn": true,
                 "noInputTurnAfterCharged": true, "energyCap": 100 },
  "player": { "swapCooldownMs": 45000, "freeSwapAfterFaint": true },
  "timer": { "baseMs": 720000, "perChargedMoveMs": 7000 },
  "wallClock": { "playerChargedMs": 10000, "npcChargedMs": 7000, "faintSwitchMs": 1000, "introOutroMs": null }
}
```
Alternate eras: `rocket-2025-12` (pauses 8/12/12, no other changes) and `rocket-pre-2025-12` (pauses 5/7/7, no fast slip-in, only the first simultaneous charged move fires, leader timeout = loss, pre-Oct-2025 rCPM table).
