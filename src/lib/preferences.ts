import type { PreferredQuality } from '../types';

const KEYS = {
  SUBTITLES_ENABLED: 'freeflix_subtitles_enabled',
  PREFERRED_QUALITY: 'freeflix_preferred_quality',
} as const;

const VALID_QUALITIES: PreferredQuality[] = ['auto', '1080', '720', '480', '360'];

export interface UserPreferences {
  subtitlesEnabled: boolean;
  preferredQuality: PreferredQuality;
}

export function getPreferences(): UserPreferences {
  try {
    const subRaw = localStorage.getItem(KEYS.SUBTITLES_ENABLED);
    const qualRaw = localStorage.getItem(KEYS.PREFERRED_QUALITY) as PreferredQuality | null;
    return {
      subtitlesEnabled: subRaw === 'true',
      preferredQuality: qualRaw && VALID_QUALITIES.includes(qualRaw) ? qualRaw : 'auto',
    };
  } catch {
    return { subtitlesEnabled: false, preferredQuality: 'auto' };
  }
}

export function setSubtitlesEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEYS.SUBTITLES_ENABLED, String(enabled));
  } catch {
    // ignore storage errors
  }
}

export function setPreferredQuality(quality: PreferredQuality): void {
  try {
    localStorage.setItem(KEYS.PREFERRED_QUALITY, quality);
  } catch {
    // ignore storage errors
  }
}

export function qualityDisplayLabel(quality: PreferredQuality): string {
  return quality === 'auto' ? 'Auto' : `${quality}P`;
}
