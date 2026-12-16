import type { DuelOutcome, RocketSpec } from '../engine/team.ts';
import type { RocketDefender } from './screen.ts';

/**
 * A cheap stand-in for the team simulation, used only to choose which teams to simulate.
 *
 * With a 45 s swap cooldown a battle has room for about one manual swap, so a team plays like
 * this: the lead takes the first defenders, then the next member takes over (after a swap or a
 * faint) and so on, each carrying its HP from one defender to the next. For every lineup the proxy
 * tries each order of the other members and each place to switch, using the 1v1 results (seconds
 * and HP lost against each defender from full HP), and keeps the cheapest. It is optimistic (it
 * knows the lineup in advance) and ignores energy carried over, but unlike "each defender meets
 * its best answer" it doesn't assume free swaps.
 */

/** Extra seconds when a member's HP runs out: the faint, plus the share of a defender left over. */
const FAINT_SECONDS = 20;
const OVERFLOW_SECONDS = 30;

export interface Lineup {
  /** Index into `rocketDefenders` per slot. */
  defenders: number[];
  weight: number;
}

export function lineups(rocket: RocketSpec, defs: readonly RocketDefender[]): Lineup[] {
  const index = new Map(defs.map((d, i) => [d.def.key, i]));
  let out: Lineup[] = [{ defenders: [], weight: 1 }];
  for (const slot of rocket.slots) {
    out = out.flatMap((l) =>
      slot.map(({ def, weight }) => ({ defenders: [...l.defenders, index.get(def.key)!], weight: l.weight * weight })),
    );
  }
  return out;
}

/**
 * Seconds for one member to take slots [a, b) of each lineup from full HP: a table indexed
 * lineup·16 + a·4 + b (0 ≤ a < b ≤ 3).
 */
export function segmentTable(duels: readonly DuelOutcome[], ls: readonly Lineup[]): Float64Array {
  const table = new Float64Array(ls.length * 16);
  ls.forEach((l, li) => {
    for (let a = 0; a < 3; a++) {
      let seconds = 0;
      let lost = 0;
      for (let b = a + 1; b <= 3; b++) {
        const d = duels[l.defenders[b - 1]!]!;
        seconds += d.seconds;
        lost += 1 - d.hpLeft;
        table[li * 16 + a * 4 + b] = lost > 1 ? seconds + FAINT_SECONDS + OVERFLOW_SECONDS * (lost - 1) : seconds;
      }
    }
  });
  return table;
}

/** The proxy for one team: weighted mean over lineups plus `worstWeight` × (worst − mean), best lead. */
export function teamProxy(
  tables: readonly Float64Array[],
  ls: readonly Lineup[],
  switchSeconds: number,
  worstWeight: number,
): number {
  let best = Number.POSITIVE_INFINITY;
  const n = tables.length;
  for (let lead = 0; lead < n; lead++) {
    const rest = tables.filter((_, i) => i !== lead);
    const orders = rest.length === 2 ? [rest, [rest[1]!, rest[0]!]] : [rest];
    let mean = 0;
    let worst = 0;
    for (let li = 0; li < ls.length; li++) {
      const o = li * 16;
      const L = tables[lead]!;
      let cost = L[o + 3]!;
      for (const order of orders) {
        const X = order[0]!;
        const Y = order[1];
        for (let k1 = 1; k1 < 3; k1++) {
          // Lead takes [0, k1), X takes [k1, 3).
          cost = Math.min(cost, L[o + k1]! + X[o + k1 * 4 + 3]! + switchSeconds);
          if (!Y) continue;
          // Lead [0, k1), X [k1, k2), Y [k2, 3).
          for (let k2 = k1 + 1; k2 < 3; k2++) {
            cost = Math.min(cost, L[o + k1]! + X[o + k1 * 4 + k2]! + Y[o + k2 * 4 + 3]! + 2 * switchSeconds);
          }
        }
      }
      mean += ls[li]!.weight * cost;
      worst = Math.max(worst, cost);
    }
    best = Math.min(best, mean + worstWeight * (worst - mean));
  }
  return best;
}
