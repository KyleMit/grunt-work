import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { LevelProfile, SiteResults } from '../../src/site/types.ts';
import { data } from './data.ts';

interface ProfileState {
  /** Level profiles with results, default first (V1: budget only). */
  available: LevelProfile[];
  profile: LevelProfile;
  setProfile: (p: LevelProfile) => void;
  /** Results for the selected profile; undefined when none were built. */
  results: SiteResults | undefined;
}

const ProfileContext = createContext<ProfileState | null>(null);

const available = data.profiles.map((p) => p.profile);

/** Holds the level profile the whole UI reads its teams from. */
export function ProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<LevelProfile>(available[0] ?? 'budget');
  const value = useMemo(
    () => ({ available, profile, setProfile, results: data.profiles.find((p) => p.profile === profile) }),
    [profile],
  );
  return <ProfileContext value={value}>{children}</ProfileContext>;
}

export function useProfile(): ProfileState {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error('useProfile outside ProfileProvider');
  return ctx;
}

export const PROFILE_LABEL: Record<LevelProfile, { name: string; detail: string }> = {
  budget: { name: 'Budget', detail: 'Legendary and mythical at level 40, everything else at 50' },
  max: { name: 'Max', detail: 'Everything at level 50' },
};
