/**
 * What the static site receives at build time (`virtual:site-data`). Plain types with no runtime
 * imports, so the browser bundle can share them. Results types mirror src/data/results.ts; the
 * builder assigns the parsed contract into them, so a breaking contract change fails typecheck.
 */

export type LevelProfile = 'budget' | 'max';
export type Variant = 'normal' | 'shadow' | 'purified';
export type RocketKind = 'grunt' | 'leader' | 'boss';
export type PortraitKey = 'grunt-male' | 'grunt-female' | 'giovanni' | 'cliff' | 'arlo' | 'sierra';

export interface SiteData {
  builtAt: string;
  /** Lineup season, e.g. "2026-10-02". */
  season: string;
  rockets: SiteRocket[];
  /** Every species the site shows: defenders, owned Pokémon and result attackers. */
  species: Record<string, SiteSpecies>;
  moves: Record<string, SiteMove>;
  inventory: SiteOwned[];
  /** One entry per level profile the site ships (V1: budget only). The first is the default. */
  profiles: SiteResults[];
  versions: SiteVersions;
}

export interface SiteRocket {
  id: string;
  name: string;
  kind: RocketKind;
  /** Grunt specialty type; null for leaders, Giovanni and the untyped grunts. */
  type: string | null;
  gender: 'male' | 'female' | null;
  quote: string;
  portrait: PortraitKey;
  slots: Array<{ catchable: boolean; options: Array<{ speciesId: string; name: string }> }>;
}

export interface SiteSpecies {
  name: string;
  types: string[];
  /** Super-effective attack types, strongest first; multiplier 1.6 or 2.56. */
  weaknesses: Array<{ type: string; multiplier: number }>;
  eliteMoves: string[];
  /** False when web/public/assets/pokemon/<id>.png is missing (run `pnpm sync:assets`). */
  icon: boolean;
}

export interface SiteMove {
  name: string;
  type: string;
  kind: 'fast' | 'charged';
}

export interface SiteOwned {
  id: string;
  speciesId: string;
  variant: Variant;
  level: number;
  ivs: { atk: number; def: number; hp: number };
  cp?: number;
  fastMove: string;
  chargedMoves: string[];
  /** Currently equipped moves that require an Elite TM or cannot be relearned with a regular TM. */
  protectedMoves?: string[];
  nickname?: string;
  notes?: string;
}

export interface SiteAttacker {
  speciesId: string;
  variant: Variant;
  level: number;
  ivs: { atk: number; def: number; hp: number };
  fastMove: string;
  chargedMoves: string[];
  inventoryId?: string;
}

export interface SiteMatchup {
  speciesId: string;
  attacker: number | null;
  attackType: string | null;
  via: 'fast' | 'charged' | null;
  threat: boolean;
  trap: boolean;
  soloRisk?: { attacker: number; faintChance: number };
}

export interface SiteTeam {
  attackers: SiteAttacker[];
  attackOrder?: number[];
  shieldBaitMove?: string;
  typicalSeconds: number;
  worstSeconds: number;
  faintChance: number;
  buddyChance: number;
  matchups: SiteMatchup[][];
}

export type Tier = 'S' | 'AA' | 'A';

export interface SiteRocketResult {
  rocketId: string;
  yours: SiteTeam | null;
  ideal: Array<SiteTeam & { tier: Tier }>;
}

export interface SiteResults {
  profile: LevelProfile;
  /** Repo-relative path of the file these came from. */
  file: string;
  sample: boolean;
  generatedAt: string;
  inputs: {
    gamemasterRelevantHash: string;
    lineupSeason: string;
    inventorySha256: string;
    mechanicsProfile: string;
    trainerLevel: number;
  };
  /** Why the results no longer match the current inputs; empty when current. */
  stale: string[];
  /** Rockets dropped because they don't line up with the lineup snapshot. */
  issues: string[];
  rockets: Record<string, SiteRocketResult>;
  /** Elite moves in ideal builds that score better than a regular-TM substitute on the same team. */
  eliteBuildMoves?: Record<string, string[]>;
  inventory: Array<{ inventoryId: string; fastMove: string; chargedMoves: string[]; rocketIds: string[] }>;
  alternateBuilds?: Array<{
    inventoryId: string;
    speciesId: string;
    variant: Variant;
    fastMove: string;
    chargedMoves: string[];
    rocketIds: string[];
    estimatedGainSeconds: number;
  }>;
}

export interface SiteVersions {
  gamemaster: { source: string; commit: string; commitDate: string; relevantHash: string };
  lineups: { source: string; season: string; fetchedAt: string };
  mechanicsProfile: string;
  inventory: { count: number; sha256: string };
  assets: { source: string; commit: string; commitDate: string } | null;
}
