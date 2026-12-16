import siteData from 'virtual:site-data';
import type { SiteData } from '../../src/site/types.ts';

export const data: SiteData = siteData;

/** URL of a file under web/public/assets/. */
export const asset = (file: string) => `${import.meta.env.BASE_URL}assets/${file}`;

export const ownedById = new Map(data.inventory.map((p) => [p.id, p]));
export const rocketById = new Map(data.rockets.map((r) => [r.id, r]));

/** Light background per grunt type, for rocket headers. */
export const TYPE_TINT: Record<string, string> = {
  normal: '#EEEEE4',
  fire: '#FCE6D6',
  water: '#E2EAFC',
  electric: '#FDF5D6',
  grass: '#E5F4DD',
  ice: '#EBF7F7',
  fighting: '#F3D7D5',
  poison: '#ECDAEC',
  ground: '#F9F3E1',
  flying: '#EEE9FC',
  psychic: '#FEDEE8',
  bug: '#EEF1D4',
  rock: '#F1ECD8',
  ghost: '#E3DEEB',
  dragon: '#E3D8FE',
  dark: '#E3DEDB',
  steel: '#F1F1F6',
  fairy: '#FCEBEF',
};
export const NEUTRAL_TINT = '#ECEDF1';

export const formatDate = (iso: string, withYear = true) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
