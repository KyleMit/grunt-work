import type { GmMove } from '../data/gamemaster.ts';

/** A PvP move as the battle engine uses it (pvpoke `combatMove` stats, 0.5 s turns). */
export interface BattleMove {
  id: string;
  type: string;
  power: number;
  /** Energy cost of a charged move; 0 for fast moves. */
  energy: number;
  /** Energy a fast move generates; 0 for charged moves. */
  gain: number;
  /** Duration in turns. Charged moves resolve in 1. */
  turns: number;
  charged: boolean;
  /** Guaranteed (chance 1) stat-stage changes as [attack, defence]; null when none. */
  selfBuffs: readonly [number, number] | null;
  opponentBuffs: readonly [number, number] | null;
}

/** Per-move stat overrides, e.g. the powers in force on a recorded battle's date. */
export type MoveOverrides = Readonly<Record<string, Partial<Pick<BattleMove, 'type' | 'power' | 'energy' | 'gain' | 'turns'>>>>;

const pair = (v: readonly number[] | undefined): readonly [number, number] | null =>
  v && (v[0] || v[1]) ? [v[0] ?? 0, v[1] ?? 0] : null;

/**
 * Converts a gamemaster move. Chance-based buffs are ignored (the game rolls them; pvpoke's
 * deterministic meter is a simulator artefact), guaranteed ones apply.
 */
export function toBattleMove(m: GmMove, override?: MoveOverrides[string]): BattleMove {
  const charged = m.energyGain === 0 && m.energy > 0;
  const guaranteed = m.buffApplyChance !== undefined && Number(m.buffApplyChance) === 1;
  let selfBuffs: BattleMove['selfBuffs'] = null;
  let opponentBuffs: BattleMove['opponentBuffs'] = null;
  if (guaranteed) {
    if (m.buffTarget === 'self') selfBuffs = pair(m.buffs);
    else if (m.buffTarget === 'opponent') opponentBuffs = pair(m.buffs);
    else if (m.buffTarget === 'both') {
      selfBuffs = pair(m.buffsSelf);
      opponentBuffs = pair(m.buffsOpponent);
    }
  }
  const move: BattleMove = {
    id: m.moveId,
    type: m.type,
    power: m.power,
    energy: charged ? m.energy : 0,
    gain: charged ? 0 : m.energyGain,
    turns: charged ? 1 : (m.turns ?? Math.max(1, Math.round(m.cooldown / 500))),
    charged,
    selfBuffs,
    opponentBuffs,
  };
  return override ? { ...move, ...override } : move;
}

export class MoveBook {
  private readonly cache = new Map<string, BattleMove>();
  private readonly moves: ReadonlyMap<string, GmMove>;
  private readonly overrides: MoveOverrides;
  constructor(moves: ReadonlyMap<string, GmMove>, overrides: MoveOverrides = {}) {
    this.moves = moves;
    this.overrides = overrides;
  }

  get(id: string): BattleMove {
    let move = this.cache.get(id);
    if (!move) {
      const gm = this.moves.get(id);
      if (!gm) throw new Error(`Unknown move ${id}`);
      move = toBattleMove(gm, this.overrides[id]);
      this.cache.set(id, move);
    }
    return move;
  }
}

/** Moves the NPC and TMs never use. */
export const EXCLUDED_MOVES: ReadonlySet<string> = new Set(['FRUSTRATION', 'RETURN', 'TRANSFORM']);
