import { useMemo, useState, type CSSProperties, type Ref } from 'react';
import type { SiteAttacker, SiteRocket } from '../../../src/site/types.ts';
import { data, NEUTRAL_TINT, ownedById, TYPE_TINT } from '../data.ts';
import {
  changeLabel,
  defaultOption,
  formatSeconds,
  memberMoves,
  orderedAttackers,
  teamOptions,
  timeRange,
  weaknessGrid,
  type GridCell,
  type MemberMove,
  type OptionKind,
  type TeamOption,
} from '../model.ts';
import { useProfile } from '../profile.tsx';
import { Chevron, MonIcon, monName, Portrait, TypeIcon } from './art.tsx';

export const tintOf = (rocket: SiteRocket) => (rocket.type ? TYPE_TINT[rocket.type] ?? NEUTRAL_TINT : NEUTRAL_TINT);

const typeLabel = (rocket: SiteRocket) => (rocket.type ? `${rocket.type.charAt(0).toUpperCase()}${rocket.type.slice(1)} type` : '');

// ---------------------------------------------------------------------------
// Phone: an expandable card in the lineup list

interface PhoneCardProps {
  rocket: SiteRocket;
  open: boolean;
  onToggle: () => void;
  cardRef?: Ref<HTMLElement>;
}

export function PhoneRocketCard({ rocket, open, onToggle, cardRef }: PhoneCardProps) {
  const bodyId = `rocket-${rocket.id}`;
  return (
    <article className="rcard" data-open={open || undefined} ref={cardRef}>
      <h2 className="rcard__heading">
        <button
          type="button"
          className="rhead"
          style={{ '--tint': tintOf(rocket) } as CSSProperties}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          <Portrait portrait={rocket.portrait} size={52} label="" />
          <span className="rhead__text">
            <span className="rhead__name">{rocket.name}</span>
            <span className="rhead__quote">“{rocket.quote}”</span>
          </span>
          <span className="rhead__end">
            {rocket.type && <TypeIcon type={rocket.type} size={22} label={typeLabel(rocket)} />}
            <Chevron open={open} />
          </span>
        </button>
      </h2>
      {open && (
        <div className="rcard__body" id={bodyId}>
          <RocketDetail rocket={rocket} wide={false} />
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// Desktop: a row in the list, and the selected rocket beside it

export function RocketRow({ rocket, selected, onSelect }: { rocket: SiteRocket; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      className="rrow"
      style={{ '--tint': tintOf(rocket) } as CSSProperties}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <Portrait portrait={rocket.portrait} size={44} label="" />
      <span className="rrow__text">
        <span className="rrow__name">{rocket.name}</span>
        <span className="rrow__quote">“{rocket.quote}”</span>
      </span>
      {rocket.type && <TypeIcon type={rocket.type} size={22} label={typeLabel(rocket)} />}
    </button>
  );
}

export function WideRocketCard({ rocket }: { rocket: SiteRocket }) {
  return (
    <article className="rcard rcard--wide">
      <header className="whead" style={{ '--tint': tintOf(rocket) } as CSSProperties}>
        <Portrait portrait={rocket.portrait} size={72} label="" />
        <div className="whead__text">
          <h2 className="whead__name">
            {rocket.name}
            {rocket.type && <TypeIcon type={rocket.type} size={20} label={typeLabel(rocket)} />}
          </h2>
          <p className="whead__quote">“{rocket.quote}”</p>
        </div>
      </header>
      <div className="rcard__body">
        <RocketDetail key={rocket.id} rocket={rocket} wide />
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// The expanded content: team picker, members and the weakness grid

export function RocketDetail({ rocket, wide }: { rocket: SiteRocket; wide: boolean }) {
  const { results } = useProfile();
  const result = results?.rockets[rocket.id];
  const options = useMemo(() => teamOptions(result), [result]);
  const [choice, setChoice] = useState<OptionKind | null>(null);
  const selected = options.find((o) => o.kind === choice) ?? options.find((o) => o.kind === defaultOption(options)) ?? null;
  const grid = useMemo(() => weaknessGrid(rocket, selected?.team ?? null, data), [rocket, selected]);
  const fighters = selected ? orderedAttackers(selected.team) : [];
  const lead = selected?.team.attackers[0];
  const first = fighters[0];
  const bait = selected?.team.shieldBaitMove;

  const team = selected ? (
    <div className="rdetail__team">
      {options.length > 1 ? (
        <TeamPicker options={options} selected={selected.kind} onPick={setChoice} wide={wide} />
      ) : (
        <p className="team-single">
          <span className="team-time">{timeRange(selected.team)}</span>
          <TierBadge option={selected} />
        </p>
      )}
      {lead && first && lead !== first && (
        <p className="opening-switch">
          Usually open by switching from {monName(lead.speciesId, lead.variant)} to {monName(first.speciesId, first.variant)}.
        </p>
      )}
      {lead && bait && (
        <p className="opening-switch">
          Lead with {monName(lead.speciesId, lead.variant)} and use {data.moves[bait]?.name ?? bait} to draw shields.
        </p>
      )}
      <Members attackers={fighters} yours={selected.kind === 'yours'} wide={wide} />
    </div>
  ) : (
    <p className="no-results" role="status">
      <strong>No teams yet.</strong> The weaknesses below are from the lineup alone.
    </p>
  );

  return (
    <div className="rdetail" data-wide={wide || undefined}>
      {team}
      <WeaknessGrid rows={grid} wide={wide} plain={!selected} />
    </div>
  );
}

const BADGE_CLASS: Record<OptionKind, string> = { S: 'badge--s', AA: 'badge--aa', A: 'badge--a', yours: 'badge--yours' };

function TierBadge({ option }: { option: TeamOption }) {
  return <span className={`badge ${BADGE_CLASS[option.kind]}`}>{option.label}</span>;
}

function TeamPicker({
  options,
  selected,
  onPick,
  wide,
}: {
  options: TeamOption[];
  selected: OptionKind;
  onPick: (k: OptionKind) => void;
  wide: boolean;
}) {
  const size = wide ? 34 : 28;
  return (
    <div className="picker" role="radiogroup" aria-label="Team">
      {options.map((o) => {
        const t = o.team;
        const fighters = orderedAttackers(t);
        const summary = `${o.label}: ${fighters.map((a) => monName(a.speciesId, a.variant)).join(', ')}. Typical ${formatSeconds(t.typicalSeconds)}, worst ${formatSeconds(t.worstSeconds)}, faint risk ${Math.round(t.faintChance * 100)}%.`;
        return (
          <button
            key={o.kind}
            type="button"
            role="radio"
            aria-checked={o.kind === selected}
            aria-label={summary}
            title={summary}
            className="pick"
            onClick={() => onPick(o.kind)}
          >
            <span className="pick__mons">
              {fighters.map((a, i) => (
                <MonIcon key={i} speciesId={a.speciesId} variant={a.variant} size={size} decorative />
              ))}
            </span>
            <span className="pick__meta">
              <span className="team-time">{timeRange(t)}</span>
              <TierBadge option={o} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Members({ attackers, yours, wide }: { attackers: SiteAttacker[]; yours: boolean; wide: boolean }) {
  return (
    <ol className="members" aria-label="Typical attack order">
      {attackers.map((a, i) => {
        const owned = yours && a.inventoryId ? ownedById.get(a.inventoryId) : undefined;
        const moves = memberMoves(a, owned, data);
        const name = data.species[a.speciesId]?.name ?? a.speciesId;
        return (
          <li key={i} className="member">
            <MonIcon speciesId={a.speciesId} variant={a.variant} size={wide ? 44 : 40} decorative />
            <div className="member__text">
              <span className="member__name" title={`Level ${a.level} · ${a.ivs.atk}/${a.ivs.def}/${a.ivs.hp}`}>
                {a.variant !== 'normal' && <span className="visually-hidden">{a.variant} </span>}
                {name}
              </span>
              <MoveList moves={moves} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function MoveList({ moves }: { moves: MemberMove[] }) {
  return (
    <span className="moves">
      {moves.map((m) => (
        <span key={m.moveId} className="move" data-change={m.change ? '' : undefined}>
          <TypeIcon type={m.type} size={14} />
          {m.name}
          {m.change && (
            <>
              <span className="tm-tag">{changeLabel(m.change)}</span>
              {m.change.replaces && (
                <s className="move__old" aria-label={`replaces ${m.change.replaces}`}>
                  {m.change.replaces}
                </s>
              )}
            </>
          )}
        </span>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------

function WeaknessGrid({ rows, wide, plain }: { rows: (GridCell | null)[][]; wide: boolean; plain: boolean }) {
  const columns = Math.max(3, ...rows.map((row) => row.length));
  return (
    <div
      className="wgrid"
      data-wide={wide || undefined}
      data-plain={plain || undefined}
      style={{ '--columns': columns } as CSSProperties}
    >
      {rows.map((cells, i) => (
        <div key={i} className="wgrid__round" role="group" aria-label={`Round ${i + 1}`}>
          <span className="wgrid__num" aria-hidden="true">
            {i + 1}
          </span>
          <div className="wgrid__cells">
            {cells.map((c, j) =>
              c ? <Cell key={`${c.speciesId}-${j}`} cell={c} wide={wide} plain={plain} /> : <div key={j} aria-hidden="true" />,
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Cell({ cell, wide, plain }: { cell: GridCell; wide: boolean; plain: boolean }) {
  const lit = wide ? 24 : 20;
  const dim = plain ? (wide ? 20 : 17) : wide ? 17 : 15;
  const flags = [cell.trap && 'odd one out', cell.risky && 'risky solo matchup'].filter(Boolean).join(', ');
  const state = cell.risky ? 'risky' : cell.trap ? 'trap' : undefined;
  const risk = cell.soloRisk;
  return (
    <div className="cell" data-state={state} aria-label={`Shadow ${cell.name}${flags ? `, ${flags}` : ''}`} role="group">
      <MonIcon speciesId={cell.speciesId} variant="shadow" size={wide ? 68 : 52} decorative />
      <span className="cell__name">{cell.name}</span>
      {cell.lit.length > 0 && (
        <span className="cell__lit" role="group" aria-label="Weak to your attack types">
          {cell.lit.map((w) => (
            <TypeIcon key={w.type} type={w.type} size={lit} ring double={w.double} />
          ))}
        </span>
      )}
      {cell.dim.length > 0 && (
        <span className="cell__dim" role="group" aria-label={plain ? 'Weak to' : 'Also weak to'}>
          {cell.dim.map((w) => (
            <TypeIcon key={w.type} type={w.type} size={dim} faded={!plain} double={w.double} />
          ))}
        </span>
      )}
      {cell.lit.length === 0 && cell.dim.length === 0 && <span className="cell__none">No weaknesses</span>}
      {risk ? (
        <span className="cell__risk">
          <span>{monName(risk.attacker.speciesId, risk.attacker.variant)}</span>
          <span>{Math.round(risk.faintChance * 100)}% solo faint risk</span>
        </span>
      ) : cell.risky && <span className="cell__risk">Risky solo matchup</span>}
    </div>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      <span className="legend__item">
        <span className="legend__ring" aria-hidden="true" />
        Your attack type
      </span>
      <span className="legend__item">
        <span className="legend__box legend__box--trap" aria-hidden="true" />
        Odd one out
      </span>
      <span className="legend__item">
        <span className="legend__dot" aria-hidden="true" />
        Other weakness
      </span>
      <span className="legend__item">
        <span className="legend__box legend__box--risky" aria-hidden="true" />
        Risky solo matchup
      </span>
    </div>
  );
}
