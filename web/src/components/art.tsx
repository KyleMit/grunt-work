import type { CSSProperties } from 'react';
import type { PortraitKey, Variant } from '../../../src/site/types.ts';
import { asset, data } from '../data.ts';
import { capitalize } from '../model.ts';

const px = (n: number) => `${n}px`;

interface TypeIconProps {
  type: string;
  size: number;
  /** Purple ring: one of the team's attack types. */
  ring?: boolean;
  /** Small "2×" tag for a double weakness. */
  double?: boolean;
  faded?: boolean;
  /** Text for screen readers; defaults to the type name. */
  label?: string;
}

export function TypeIcon({ type, size, ring, double, faded, label }: TypeIconProps) {
  const name = label ?? capitalize(type) + (double ? ', double' : '');
  return (
    <span
      className="type-icon"
      data-ring={ring || undefined}
      data-faded={faded || undefined}
      style={{ '--s': px(size) } as CSSProperties}
    >
      <img src={asset(`types/${type}.png`)} alt={name} title={name} width={size} height={size} />
      {double && (
        <span className="type-icon__2x" aria-hidden="true">
          2×
        </span>
      )}
    </span>
  );
}

interface MonIconProps {
  speciesId: string;
  size: number;
  variant?: Variant;
  /** Accessible name; defaults to "Shadow <name>" etc. */
  alt?: string;
  /** Hide from screen readers when a visible name sits next to it. */
  decorative?: boolean;
}

export function monName(speciesId: string, variant: Variant = 'normal') {
  const name = data.species[speciesId]?.name ?? speciesId;
  return variant === 'normal' ? name : `${capitalize(variant)} ${name}`;
}

export function MonIcon({ speciesId, size, variant = 'normal', alt, decorative }: MonIconProps) {
  const sp = data.species[speciesId];
  const label = alt ?? monName(speciesId, variant);
  const badge = Math.round(size * 0.29);
  return (
    <span className="mon-icon" style={{ '--s': px(size) } as CSSProperties}>
      {sp?.icon ? (
        <img
          src={asset(`pokemon/${speciesId}.png`)}
          alt={decorative ? '' : label}
          title={label}
          width={size}
          height={size}
          loading="lazy"
        />
      ) : (
        <span className="mon-icon__missing" role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : label}>
          {(sp?.name ?? speciesId).slice(0, 2)}
        </span>
      )}
      {variant !== 'normal' && (
        <img
          className="mon-icon__badge"
          src={asset(`badges/${variant}.png`)}
          alt=""
          width={badge}
          height={Math.round(badge * 1.15)}
        />
      )}
    </span>
  );
}

export function Portrait({ portrait, size, label }: { portrait: PortraitKey; size: number; label: string }) {
  return (
    <span className="portrait" style={{ '--s': px(size) } as CSSProperties}>
      <img src={asset(`portraits/${portrait}.png`)} alt={label} width={size} height={size} />
    </span>
  );
}

export function SearchGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className="chevron"
      data-open={open || undefined}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
