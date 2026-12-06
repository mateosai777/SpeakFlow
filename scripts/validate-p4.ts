/** Checks the PL/EN segmentation used to pick a voice per fragment. */
import { segmentByLanguage, isMixedLanguage } from '../src/utils/languageSegments';
import { buildSpeechParts } from '../src/services/aiService';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${detail}`}`);
  if (!cond) failures += 1;
};

const show = (t: string) => segmentByLanguage(t).map(s => `${s.lang}:${s.text}`).join(' | ');

const a = segmentByLanguage('Powtórz po mnie: Is the tap water safe to drink?');
check('PL prompt then EN phrase', a.length === 2 && a[0].lang === 'pl' && a[1].lang === 'en', show('Powtórz po mnie: Is the tap water safe to drink?'));
check('EN part keeps the full phrase', /tap water safe to drink/.test(a[1]?.text || ''), show('x'));

const b = segmentByLanguage('Świetnie! Poprawnie.');
check('praise stays Polish', b.every(s => s.lang === 'pl'), show('Świetnie! Poprawnie.'));

const c = segmentByLanguage('Dziś poćwiczymy mówienie po angielsku.');
check('Polish sentence with "angielsku" stays Polish', c.length === 1 && c[0].lang === 'pl', show('Dziś poćwiczymy mówienie po angielsku.'));

const d = segmentByLanguage('He said: dzień dobry.');
check('EN start, PL quote', d.length === 2 && d[0].lang === 'en' && d[1].lang === 'pl', show('He said: dzień dobry.'));

const e = segmentByLanguage('Zapamiętaj to zdanie: Could you repeat that?');
check('PL instruction + EN question', e.length === 2 && e[0].lang === 'pl' && e[1].lang === 'en', show('Zapamiętaj to zdanie: Could you repeat that?'));

const f = segmentByLanguage('Let us practise speaking today.');
check('pure English', f.length === 1 && f[0].lang === 'en', show('Let us practise speaking today.'));

const parts = buildSpeechParts('Powtórz po mnie: Is the tap water safe to drink?');
check('speech parts: PL then EN', parts.length === 2 && parts[0].lang === 'pl' && parts[1].lang === 'en', JSON.stringify(parts));
const plParts = buildSpeechParts('Dziś poćwiczymy mówienie po angielsku. Powtórz to zdanie.');
check('speech parts: pure PL uses no EN voice', plParts.every(p => p.lang === 'pl'), JSON.stringify(plParts));

const cases: Array<[string, string[]]> = [
  ['Chcę kupić bilet na pociąg do Krakowa.', ['pl']],
  ['Mam 5 lat i mieszkam w Warszawie.', ['pl']],
  ['I want to go to the shop with you.', ['en']],
  ['Wypowiedz zdanie: She has a cat and a dog.', ['pl', 'en']],
  ['Musisz powiedzieć: I do not understand.', ['pl', 'en']],
  ['He said: dzień dobry.', ['en', 'pl']],
  ['To jest dobre. Do you like it?', ['pl', 'en']],
  ['He said: dzień dobry. Do you understand?', ['en', 'pl', 'en']]
];
for (const [sentence, expected] of cases) {
  const got = segmentByLanguage(sentence).map(s => s.lang);
  check(`kolejność języków: ${sentence.slice(0, 28)}…`, JSON.stringify(got) === JSON.stringify(expected), JSON.stringify(got));
}

const reply = 'Sure! “I would like a coffee, please.”\n\nChodziło Ci o / Masz na myśli:\nDodano do powtórek\n„powiedz” → say';
const replyLangs = segmentByLanguage(reply).map(s => s.lang);
check('odpowiedź AI Buddy: EN → PL → EN', JSON.stringify(replyLangs) === JSON.stringify(['en', 'pl', 'en']), JSON.stringify(replyLangs));
check('„Sure!” to angielski', segmentByLanguage('Sure!')[0]?.lang === 'en', JSON.stringify(segmentByLanguage('Sure!')));

check('mixed detector', isMixedLanguage('Powiedz: I am fine') && !isMixedLanguage('Dzień dobry, jak się masz?'));

console.log(failures === 0 ? '\nALL P4 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
