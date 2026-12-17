import { exclusiveMoves } from '../data/inventory.ts';
import type { LineupSnapshot } from '../data/lineups.ts';
import { buildRocket, movePoolEntry, type EngineContext } from '../engine/team.ts';
import { idealBuilds, type Candidate } from '../optimizer/candidates.ts';
import { DEFAULT_RISK } from '../optimizer/objective.ts';
import { Optimizer } from '../optimizer/search.ts';
import { missingPokemon, pokemonFormKey } from './missing-pokemon.ts';
import type { SiteData, SiteResults } from './types.ts';

/** Checks whether a regular-TM moveset ties or beats the saved Elite build with the same teammates. */
export function eliteBuildMoves(
  ctx: EngineContext,
  lineups: LineupSnapshot,
  data: Pick<SiteData, 'inventory' | 'species'>,
  results: SiteResults,
): Record<string, string[]> {
  const missing = new Set(missingPokemon(data, results).map(pokemonFormKey));
  if (!missing.size) return {};
  const optimizer = new Optimizer(ctx, DEFAULT_RISK);
  const builds = new Map(idealBuilds(ctx, results.profile).map((build) => [build.key, build]));
  const rockets = new Map(lineups.rockets.map((rocket) => [rocket.id, rocket]));
  const regularByMoveset = new Map<string, Candidate[]>();
  const marked = new Map<string, Set<string>>();

  function regularMovesets(candidate: Candidate): Candidate[] {
    const build = candidate.build;
    const count = candidate.moveset.charged.length;
    const key = `${build.key}:${count}`;
    const cached = regularByMoveset.get(key);
    if (cached) return cached;
    const species = movePoolEntry(ctx, build.speciesId, build.variant === 'shadow');
    const exclusive = exclusiveMoves(species);
    const fast = build.fastMoves.filter((move) => !exclusive.has(move));
    const charged = build.chargedMoves.filter((move) => !exclusive.has(move));
    const pairs = count === 1 ? charged.map((move) => [move]) : charged.flatMap((first, i) =>
      charged.slice(i + 1).map((second) => [first, second]),
    );
    const options = fast.flatMap((move) => pairs.map((pair) => optimizer.candidate(build, { fast: move, charged: pair })));
    regularByMoveset.set(key, options);
    return options;
  }

  for (const entry of Object.values(results.rockets)) {
    const rocket = rockets.get(entry.rocketId)!;
    let spec: ReturnType<typeof buildRocket> | undefined;
    for (const team of entry.ideal) {
      const checks = team.attackers.flatMap((attacker, index) => {
        const key = pokemonFormKey(attacker);
        if (!missing.has(key)) return [];
        const species = movePoolEntry(ctx, attacker.speciesId, attacker.variant === 'shadow');
        const moves = [attacker.fastMove, ...attacker.chargedMoves].filter((move) => species.eliteMoves?.includes(move));
        return moves.length ? [{ key, index, moves }] : [];
      });
      if (!checks.length) continue;
      const party = team.attackers.map((attacker) => builds.get(pokemonFormKey(attacker)));
      if (party.some((build) => !build)) continue;
      const members = team.attackers.map((attacker, i) => optimizer.candidate(party[i]!, {
        fast: attacker.fastMove,
        charged: attacker.chargedMoves,
      }));
      const battle = spec ??= buildRocket(ctx, rocket);
      const baseline = optimizer.evaluate(battle, members).score;
      for (const { key, index, moves } of checks) {
        const matches = regularMovesets(members[index]!).some((replacement) => {
          const withRegularMoves = members.map((member, i) => i === index ? replacement : member);
          return optimizer.evaluate(battle, withRegularMoves).score <= baseline + 1e-6;
        });
        if (!matches) marked.set(key, new Set([...(marked.get(key) ?? []), ...moves]));
      }
    }
  }
  return Object.fromEntries([...marked].map(([key, moves]) => [key, [...moves]]));
}
