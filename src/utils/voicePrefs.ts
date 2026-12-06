/**
 * Per-language voice preferences.
 *
 * The app speaks two languages with different needs: English is the target
 * language (accent matters), Polish is the support language (naturalness
 * matters). One global voiceURI forced a compromise, so each language keeps its
 * own choice; "auto" falls back to the best voice found on the device.
 */

export type VoiceLanguage = 'en' | 'pl';

const KEYS: Record<VoiceLanguage, string> = {
  en: 'fluent_buddy_voice_en_v1',
  pl: 'fluent_buddy_voice_pl_v1'
};

export function getVoicePreference(lang: VoiceLanguage): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return String(localStorage.getItem(KEYS[lang]) || '').trim();
  } catch {
    return '';
  }
}

export function setVoicePreference(lang: VoiceLanguage, voiceURI: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const clean = voiceURI.trim();
    if (clean) localStorage.setItem(KEYS[lang], clean);
    else localStorage.removeItem(KEYS[lang]);
  } catch {
    // storage disabled — selection lasts for this session only
  }
}

export interface VoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
  isNatural: boolean;
}

const NATURAL_HINTS = ['natural', 'neural', 'online', 'enhanced', 'premium', 'google', 'wavenet', 'studio'];

/** Voices for one language, best-sounding first. */
export function listVoiceOptions(lang: VoiceLanguage): VoiceOption[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const prefix = lang === 'pl' ? 'pl' : 'en';
  const voices = window.speechSynthesis.getVoices() || [];

  return voices
    .filter(v => String(v.lang || '').toLowerCase().replace('_', '-').startsWith(prefix))
    .map(v => ({
      voiceURI: v.voiceURI,
      name: v.name,
      lang: v.lang,
      localService: v.localService,
      isNatural: NATURAL_HINTS.some(hint => v.name.toLowerCase().includes(hint))
    }))
    .sort((a, b) => {
      if (a.isNatural !== b.isNatural) return a.isNatural ? -1 : 1;
      if (a.localService !== b.localService) return a.localService ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
}
