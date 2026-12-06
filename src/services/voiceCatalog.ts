export type VoiceGender = 'female' | 'male' | 'neutral';
export type VoiceRegion = 'US' | 'UK' | 'AU' | 'IE' | 'CA' | 'IN' | 'PL' | 'OTHER_EN' | 'OTHER';

export interface SystemVoicePreset {
  id: string;
  name: string;
  region: VoiceRegion;
  regionLabel: string;
  lang: string;
  accent: 'american' | 'british';
  gender: VoiceGender;
  styleTag: string;
  description: string;
  preferredNames: string[];
  defaultPitch: number;
  defaultRate: number;
  sampleText: string;
}

export interface ClassifiedSystemVoice {
  voice: SpeechSynthesisVoice;
  region: VoiceRegion;
  regionLabel: string;
  gender: VoiceGender;
  isNaturalHD: boolean;
  isEnglish: boolean;
}

const FEMALE_NAME_HINTS = [
  'female', 'woman', 'girl', 'aria', 'jenny', 'michelle', 'sara', 'ava', 'allison',
  'samantha', 'victoria', 'karen', 'zira', 'hazel', 'susan', 'catherine', 'sonia',
  'libby', 'serena', 'kate', 'martha', 'natasha', 'moira', 'emily', 'tessa', 'fiona',
  'veena', 'nicky', 'joanna', 'salli', 'kimberly', 'kendra', 'ivy', 'emma', 'amy',
  'olivia', 'claire', 'eva', 'ana', 'maisie', 'molly', 'neerja', 'clara', 'stephanie',
  'shelley', 'sandy', 'flo', 'kathy', 'princess', 'vicki', 'heather', 'linda', 'heera',
  // Polish
  'zofia', 'paulina', 'ewa', 'agnieszka', 'iwona', 'maja', 'jolanta', 'kobieta'
];

const MALE_NAME_HINTS = [
  'male', 'man', 'boy', 'guy', 'andrew', 'christopher', 'eric', 'steffan', 'roger',
  'david', 'mark', 'george', 'ryan', 'thomas', 'daniel', 'arthur', 'oliver', 'alex',
  'fred', 'william', 'lee', 'gordon', 'connor', 'liam', 'rishi', 'prabhat', 'james',
  'brian', 'matthew', 'joey', 'justin', 'russell', 'aaron', 'albert', 'bruce', 'ralph',
  'junior', 'reed', 'rocko', 'eddy', 'grandpa', 'richard', 'sean', 'ravi', 'mitchell',
  // Polish
  'marek', 'jacek', 'krzysztof', 'jan', 'mężczyzna', 'meski'
];

const NATURAL_HD_HINTS = [
  'natural', 'neural', 'online', 'enhanced', 'premium', 'google', 'siri', 'wavenet', 'studio'
];

export const SYSTEM_VOICE_PRESETS: SystemVoicePreset[] = [
  {
    id: 'preset:us-female-warm',
    name: 'Emma',
    region: 'US',
    regionLabel: 'US · Amerykański',
    lang: 'en-US',
    accent: 'american',
    gender: 'female',
    styleTag: 'Ciepły · Naturalny',
    description: 'Przyjazny, wyraźny głos kobiecy do codziennych rozmów.',
    preferredNames: ['aria', 'jenny', 'ava', 'samantha', 'google us english', 'zira', 'allison', 'joanna'],
    defaultPitch: 1.05,
    defaultRate: 0.95,
    sampleText: "Hey! I'm Emma. Let's have a relaxed, natural chat in American English today."
  },
  {
    id: 'preset:us-female-energetic',
    name: 'Chloe',
    region: 'US',
    regionLabel: 'US · Amerykański',
    lang: 'en-US',
    accent: 'american',
    gender: 'female',
    styleTag: 'Dynamiczny · Swobodny',
    description: 'Żywy, energiczny ton idealny do płynnych dyskusji B1–C1.',
    preferredNames: ['michelle', 'sara', 'nicky', 'ana', 'google us english', 'samantha', 'zira'],
    defaultPitch: 1.12,
    defaultRate: 1.02,
    sampleText: "Hi there! I'm Chloe, and I love fast, upbeat conversations with natural idioms."
  },
  {
    id: 'preset:us-male-natural',
    name: 'Liam',
    region: 'US',
    regionLabel: 'US · Amerykański',
    lang: 'en-US',
    accent: 'american',
    gender: 'male',
    styleTag: 'Męski · Wyraźny',
    description: 'Naturalny głos męski z wyraźną amerykańską artykulacją.',
    preferredNames: ['andrew', 'guy', 'christopher', 'alex', 'david', 'mark', 'aaron'],
    defaultPitch: 0.95,
    defaultRate: 0.96,
    sampleText: "Hey, I'm Liam. Don't worry about mistakes — let's just talk naturally."
  },
  {
    id: 'preset:us-male-deep',
    name: 'Noah',
    region: 'US',
    regionLabel: 'US · Amerykański',
    lang: 'en-US',
    accent: 'american',
    gender: 'male',
    styleTag: 'Spokojny · Głęboki',
    description: 'Niższy, spokojny głos świetny do biznesu i rozmów kwalifikacyjnych.',
    preferredNames: ['eric', 'steffan', 'roger', 'david', 'daniel', 'mark'],
    defaultPitch: 0.86,
    defaultRate: 0.92,
    sampleText: "Hello, I'm Noah. Take your time and let's walk through your ideas together."
  },
  {
    id: 'preset:uk-female-rp',
    name: 'Sophie',
    region: 'UK',
    regionLabel: 'UK · Brytyjski',
    lang: 'en-GB',
    accent: 'british',
    gender: 'female',
    styleTag: 'Brytyjski · Elegancki',
    description: 'Klasyczny brytyjski akcent kobiecy (RP) — czysty i wyraźny.',
    preferredNames: ['sonia', 'libby', 'google uk english female', 'serena', 'kate', 'martha', 'hazel', 'susan'],
    defaultPitch: 1.04,
    defaultRate: 0.95,
    sampleText: "Lovely to meet you! I'm Sophie. Fancy practising some British English today?"
  },
  {
    id: 'preset:uk-male-classic',
    name: 'Oliver',
    region: 'UK',
    regionLabel: 'UK · Brytyjski',
    lang: 'en-GB',
    accent: 'british',
    gender: 'male',
    styleTag: 'Brytyjski · Męski',
    description: 'Spokojny męski głos brytyjski do rozmów codziennych i podróży.',
    preferredNames: ['ryan', 'thomas', 'google uk english male', 'daniel', 'arthur', 'george'],
    defaultPitch: 0.94,
    defaultRate: 0.95,
    sampleText: "Hi there, I'm Oliver. Shall we have a quick chat about your plans for the week?"
  },
  {
    id: 'preset:au-female',
    name: 'Mia',
    region: 'AU',
    regionLabel: 'AU · Australijski',
    lang: 'en-AU',
    accent: 'british',
    gender: 'female',
    styleTag: 'Australijski · Luźny',
    description: 'Przyjazny akcent australijski do osłuchiwania się z różnymi wymowami.',
    preferredNames: ['natasha', 'karen', 'catherine', 'google', 'hayley'],
    defaultPitch: 1.04,
    defaultRate: 0.98,
    sampleText: "G'day! I'm Mia from Australia. Ready to practise some easygoing English?"
  },
  {
    id: 'preset:au-male',
    name: 'Jack',
    region: 'AU',
    regionLabel: 'AU · Australijski',
    lang: 'en-AU',
    accent: 'british',
    gender: 'male',
    styleTag: 'Australijski · Męski',
    description: 'Naturalny męski głos australijski z wyraźnym rytmem.',
    preferredNames: ['william', 'lee', 'gordon', 'james'],
    defaultPitch: 0.94,
    defaultRate: 0.96,
    sampleText: "Hey mate, I'm Jack. Tell me about something interesting that happened recently."
  },
  {
    id: 'preset:ie-warm',
    name: 'Aoife',
    region: 'IE',
    regionLabel: 'IE · Irlandzki',
    lang: 'en-IE',
    accent: 'british',
    gender: 'female',
    styleTag: 'Irlandzki · Melodic',
    description: 'Ciepły irlandzki akcent poszerzający rozumienie ze słuchu.',
    preferredNames: ['emily', 'moira', 'connor', 'fiona'],
    defaultPitch: 1.04,
    defaultRate: 0.94,
    sampleText: "Hi! I'm Aoife. Let's have a friendly chat and build your confidence speaking English."
  },
  {
    id: 'preset:slow-teacher',
    name: 'Clara',
    region: 'US',
    regionLabel: 'A1–A2 · Wolny Lektor',
    lang: 'en-US',
    accent: 'american',
    gender: 'female',
    styleTag: 'Wolny · Wyraźny A1–A2',
    description: 'Spokojniejsze tempo (0.8x) i bardzo wyraźna wymowa dla początkujących.',
    preferredNames: ['jenny', 'aria', 'samantha', 'zira', 'google us english', 'sonia'],
    defaultPitch: 1.02,
    defaultRate: 0.8,
    sampleText: "Hello! I am Clara. I speak slowly and clearly so you can understand every single word."
  },
  {
    id: 'preset:pl-female',
    name: 'Zofia',
    region: 'PL',
    regionLabel: 'PL · Polski',
    lang: 'pl-PL',
    accent: 'american',
    gender: 'female',
    styleTag: 'Naturalny · Ciepły',
    description: 'Żeński lektor polski do tłumaczeń i odpowiedzi tutora.',
    preferredNames: ['google polski', 'polish', 'zofia', 'paulina', 'ewa', 'agnieszka', 'iwona', 'maja'],
    defaultPitch: 1.0,
    defaultRate: 0.92,
    sampleText: 'Dzień dobry! Jak się dzisiaj czujesz?'
  },
  {
    id: 'preset:pl-male',
    name: 'Marek',
    region: 'PL',
    regionLabel: 'PL · Polski',
    lang: 'pl-PL',
    accent: 'american',
    gender: 'male',
    styleTag: 'Naturalny · Spokojny',
    description: 'Męski lektor polski do tłumaczeń i odpowiedzi tutora.',
    preferredNames: ['google polski', 'polish', 'marek', 'jacek', 'krzysztof', 'jan'],
    defaultPitch: 1.0,
    defaultRate: 0.92,
    sampleText: 'Dzień dobry! Jak się dzisiaj czujesz?'
  }
];

export function detectVoiceRegion(lang: string): { region: VoiceRegion; regionLabel: string; isEnglish: boolean } {
  const normalized = (lang || '').toLowerCase().replace('_', '-');
  if (normalized.startsWith('en-us')) return { region: 'US', regionLabel: 'US (Amerykański)', isEnglish: true };
  if (normalized.startsWith('en-gb') || normalized.startsWith('en-uk')) return { region: 'UK', regionLabel: 'UK (Brytyjski)', isEnglish: true };
  if (normalized.startsWith('en-au')) return { region: 'AU', regionLabel: 'AU (Australijski)', isEnglish: true };
  if (normalized.startsWith('en-ie')) return { region: 'IE', regionLabel: 'IE (Irlandzki)', isEnglish: true };
  if (normalized.startsWith('en-ca')) return { region: 'CA', regionLabel: 'CA (Kanadyjski)', isEnglish: true };
  if (normalized.startsWith('en-in')) return { region: 'IN', regionLabel: 'IN (Indyjski)', isEnglish: true };
  if (normalized.startsWith('en')) return { region: 'OTHER_EN', regionLabel: `${lang} (Angielski)`, isEnglish: true };
  return { region: 'OTHER', regionLabel: lang || 'System', isEnglish: false };
}

export function detectVoiceGender(voiceName: string): VoiceGender {
  const lower = (voiceName || '').toLowerCase();
  // Check explicit 'female' before 'male' because 'female' contains 'male'
  if (lower.includes('female')) return 'female';
  if (/\bmale\b/.test(lower)) return 'male';
  if (FEMALE_NAME_HINTS.some(h => lower.includes(h))) return 'female';
  if (MALE_NAME_HINTS.some(h => lower.includes(h))) return 'male';
  return 'neutral';
}

export function classifySystemVoice(voice: SpeechSynthesisVoice): ClassifiedSystemVoice {
  const { region, regionLabel, isEnglish } = detectVoiceRegion(voice.lang);
  const lowerName = (voice.name || '').toLowerCase();
  const isNaturalHD = NATURAL_HD_HINTS.some(h => lowerName.includes(h)) || !voice.localService;
  return {
    voice,
    region,
    regionLabel,
    gender: detectVoiceGender(voice.name),
    isNaturalHD,
    isEnglish
  };
}

export function isPolishPresetId(voiceURI: string): boolean {
  const preset = findPresetById(voiceURI);
  return Boolean(preset && preset.lang.toLowerCase().startsWith('pl'));
}

export function findPresetById(voiceURI: string): SystemVoicePreset | undefined {
  return SYSTEM_VOICE_PRESETS.find(p => p.id === voiceURI);
}

/**
 * Resolves a stored voiceURI (either an exact system voiceURI or a `preset:*` profile ID)
 * to the best matching SpeechSynthesisVoice on the current device.
 */
export function resolveVoiceForSpeech(
  voices: SpeechSynthesisVoice[],
  voiceURI: string,
  accent: 'american' | 'british' = 'american'
): { voice: SpeechSynthesisVoice | null; preset?: SystemVoicePreset; lang: string } {
  const preset = findPresetById(voiceURI);

  if (preset) {
    const langPrefix = preset.lang.toLowerCase();
    const regionMatches = voices.filter(v =>
      v.lang.toLowerCase().replace('_', '-').startsWith(langPrefix)
    );
    const englishVoices = voices.filter(v => v.lang.toLowerCase().startsWith('en'));

    // 1. Try preferred named voices inside matching region first
    for (const hint of preset.preferredNames) {
      const match = regionMatches.find(v => v.name.toLowerCase().includes(hint));
      if (match) return { voice: match, preset, lang: preset.lang };
    }

    // 2. Try matching gender inside matching region (preferring Natural/HD)
    const classifiedRegion = regionMatches.map(classifySystemVoice);
    const genderRegionMatch =
      classifiedRegion.find(c => c.gender === preset.gender && c.isNaturalHD)?.voice ||
      classifiedRegion.find(c => c.gender === preset.gender)?.voice;
    if (genderRegionMatch) return { voice: genderRegionMatch, preset, lang: preset.lang };

    // 3. Try preferred named voices across all English voices
    for (const hint of preset.preferredNames) {
      const match = englishVoices.find(v => v.name.toLowerCase().includes(hint));
      if (match) return { voice: match, preset, lang: preset.lang };
    }

    // 4. Fallback to best voice in region or matching gender in English
    if (regionMatches[0]) return { voice: regionMatches[0], preset, lang: preset.lang };
    const classifiedEn = englishVoices.map(classifySystemVoice);
    const genderEnMatch =
      classifiedEn.find(c => c.gender === preset.gender && c.isNaturalHD)?.voice ||
      classifiedEn.find(c => c.gender === preset.gender)?.voice;
    if (genderEnMatch) return { voice: genderEnMatch, preset, lang: preset.lang };

    return { voice: englishVoices[0] || null, preset, lang: preset.lang };
  }

  // Exact system voice URI match
  if (voiceURI) {
    const exact = voices.find(v => v.voiceURI === voiceURI || v.name === voiceURI);
    if (exact) return { voice: exact, lang: exact.lang || (accent === 'british' ? 'en-GB' : 'en-US') };
  }

  // Auto fallback based on accent
  const langMatch = accent === 'british' ? 'en-gb' : 'en-us';
  const regionVoices = voices
    .filter(v => v.lang.toLowerCase().replace('_', '-').startsWith(langMatch))
    .map(classifySystemVoice);

  const autoVoice =
    regionVoices.find(c => c.gender === 'female' && c.isNaturalHD)?.voice ||
    regionVoices.find(c => c.gender === 'female')?.voice ||
    regionVoices[0]?.voice ||
    voices.find(v => v.lang.toLowerCase().startsWith('en')) ||
    null;

  return {
    voice: autoVoice,
    lang: accent === 'british' ? 'en-GB' : 'en-US'
  };
}


/* ------------------------------------------------------------------ */
/* Polish speech support                                               */
/* ------------------------------------------------------------------ */

const POLISH_SPEECH_STOPWORDS = new Set([
  'czy', 'jak', 'co', 'gdzie', 'kiedy', 'dlaczego', 'czemu', 'kto', 'ile', 'tak',
  'nie', 'się', 'że', 'jest', 'jestem', 'są', 'mam', 'mogę', 'chcę', 'wiem',
  'proszę', 'bardzo', 'dziękuję', 'dzień', 'dobry', 'cześć', 'polsku', 'polski',
  'zdanie', 'słowo', 'mówić', 'powiedzieć', 'znaczy', 'teraz', 'potem'
]);

/** True when the text should be spoken by a Polish voice. */
export function isPolishSpeechText(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(raw)) return true;

  const tokens = (raw.toLowerCase().match(/[\p{L}'-]+/gu) || []).filter(Boolean);
  if (tokens.length === 0) return false;
  const hits = tokens.filter(t => POLISH_SPEECH_STOPWORDS.has(t)).length;
  return hits >= 2 && hits / tokens.length >= 0.22;
}

/** Best available voice for a language prefix; prefers natural/neural engines. */
export function resolveBestVoiceForLanguage(
  voices: SpeechSynthesisVoice[],
  langPrefix: string
): SpeechSynthesisVoice | null {
  const normalizedPrefix = langPrefix.toLowerCase().replace('_', '-');
  const candidates = voices.filter(v =>
    v.lang.toLowerCase().replace('_', '-').startsWith(normalizedPrefix)
  );
  if (candidates.length === 0) return null;

  const classified = candidates.map(classifySystemVoice);

  // Natural/neural first, then female, then anything.
  return (
    classified.find(c => c.isNaturalHD)?.voice ||
    classified.find(c => c.gender === 'female')?.voice ||
    candidates[0] ||
    null
  );
}

/** Resolves the Polish voice the user picked, else the best Polish voice on the device. */
export function resolvePolishVoice(
  voices: SpeechSynthesisVoice[],
  preferredVoiceURI = ''
): { voice: SpeechSynthesisVoice | null; preset?: SystemVoicePreset; lang: string } {
  const preset = findPresetById(preferredVoiceURI);
  if (preset && preset.lang.toLowerCase().startsWith('pl')) {
    const resolved = resolveVoiceForSpeech(voices, preferredVoiceURI, 'american');
    if (resolved.voice) return resolved;
  }

  if (preferredVoiceURI) {
    const exact = voices.find(
      v =>
        (v.voiceURI === preferredVoiceURI || v.name === preferredVoiceURI) &&
        v.lang.toLowerCase().startsWith('pl')
    );
    if (exact) return { voice: exact, lang: exact.lang.replace('_', '-') };
  }

  const female = findPresetById('preset:pl-female');
  const best = resolveBestVoiceForLanguage(voices, 'pl-pl');
  return { voice: best, preset: female, lang: 'pl-PL' };
}
