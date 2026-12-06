/**
 * Minimal pairs for Polish speakers of English.
 *
 * Chosen from the contrasts Polish learners actually miss: /θ/, /ð/, /æ/, /ɪ/ vs
 * /iː/, final devoicing, /v/ vs /w/, /ŋ/. Segmental training carries the largest
 * effect size in ASR-based pronunciation practice (Ngo et al., ReCALL 2024).
 */

export type MinimalPairCategory =
  | 'th_s'
  | 'th_t'
  | 'dh_z'
  | 'ae_e'
  | 'short_long_i'
  | 'final_devoicing'
  | 'v_w'
  | 'ng_n';

export interface MinimalPairWord {
  word: string;
  ipa: string;
  translation: string;
  example: string;
}

export interface MinimalPair {
  id: MinimalPairCategory;
  label: string;
  /** Polish hint explaining the contrast. */
  hintPl: string;
  a: MinimalPairWord;
  b: MinimalPairWord;
}

export const MINIMAL_PAIRS: MinimalPair[] = [
  {
    id: 'th_s',
    label: '/θ/ vs /s/',
    hintPl: 'Język między zębami dla /θ/. Polacy mówią /s/ lub /t/.',
    a: { word: 'think', ipa: '/θɪŋk/', translation: 'myśleć', example: 'I think it is a good idea.' },
    b: { word: 'sink', ipa: '/sɪŋk/', translation: 'zlew', example: 'The sink is next to the window.' }
  },
  {
    id: 'th_t',
    label: '/θ/ vs /t/',
    hintPl: '/θ/ to nie /t/ — nie dotykaj podniebienia czubkiem języka.',
    a: { word: 'three', ipa: '/θriː/', translation: 'trzy', example: 'I need three more minutes.' },
    b: { word: 'tree', ipa: '/triː/', translation: 'drzewo', example: 'There is a tree in the garden.' }
  },
  {
    id: 'dh_z',
    label: '/ð/ vs /z/',
    hintPl: '/ð/ jest dźwięczne i międzyzębowe; /z/ to polskie „z".',
    a: { word: 'breathe', ipa: '/briːð/', translation: 'oddychać', example: 'Just breathe slowly and relax.' },
    b: { word: 'breeze', ipa: '/briːz/', translation: 'bryza', example: 'A light breeze came from the sea.' }
  },
  {
    id: 'ae_e',
    label: '/æ/ vs /e/',
    hintPl: '/æ/ to szerokie „a" między polskim „a" i „e".',
    a: { word: 'bad', ipa: '/bæd/', translation: 'zły', example: 'The weather was really bad.' },
    b: { word: 'bed', ipa: '/bed/', translation: 'łóżko', example: 'I went to bed at eleven.' }
  },
  {
    id: 'short_long_i',
    label: '/ɪ/ vs /iː/',
    hintPl: 'Krótkie /ɪ/ (ship) vs długie /iː/ (sheep) — długość zmienia znaczenie.',
    a: { word: 'ship', ipa: '/ʃɪp/', translation: 'statek', example: 'The ship left the port at noon.' },
    b: { word: 'sheep', ipa: '/ʃiːp/', translation: 'owce', example: 'The sheep were on the hill.' }
  },
  {
    id: 'final_devoicing',
    label: 'dźwięczność na końcu',
    hintPl: 'Polacy ubezdźwięczniają końcówki: bag brzmi jak back. Utrzymaj /g/.',
    a: { word: 'bag', ipa: '/bæɡ/', translation: 'torba', example: 'My bag is on the chair.' },
    b: { word: 'back', ipa: '/bæk/', translation: 'tył, plecy', example: 'I will be back in ten minutes.' }
  },
  {
    id: 'v_w',
    label: '/v/ vs /w/',
    hintPl: '/w/ bez dotykania zębów — usta w „u", potem szybkie „e".',
    a: { word: 'vest', ipa: '/vest/', translation: 'kamizelka', example: 'He wore a safety vest.' },
    b: { word: 'west', ipa: '/west/', translation: 'zachód', example: 'The wind comes from the west.' }
  },
  {
    id: 'ng_n',
    label: '/ŋ/ vs /n/',
    hintPl: '/ŋ/ to tylna nosówka jak w polskim „bank"; nie wymawiaj końcowego /g/.',
    a: { word: 'thing', ipa: '/θɪŋ/', translation: 'rzecz', example: 'One thing I forgot was the key.' },
    b: { word: 'thin', ipa: '/θɪn/', translation: 'cienki', example: 'The ice is very thin here.' }
  }
];

/** Deterministic pick for a session: `count` pairs starting at a rotating offset. */
export function pickPairsForSession(count = 5, seed = 0): MinimalPair[] {
  const total = MINIMAL_PAIRS.length;
  const size = Math.max(1, Math.min(count, total));
  const start = Math.abs(seed) % total;
  const picks: MinimalPair[] = [];
  for (let i = 0; i < size; i++) picks.push(MINIMAL_PAIRS[(start + i) % total]);
  return picks;
}
