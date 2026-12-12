/** Learning modes A/B/C/D: plan construction and meaning scoring. */
import { ALL_PHRASES } from '../src/data';
import {
  LEARNING_MODES,
  buildLearningPlan,
  containsWord,
  evaluateComprehension,
  getLearningModeInfo,
  learningSummaryText,
  normalizeText
} from '../src/services/learningEngine';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${detail}`}`);
  if (!cond) failures += 1;
};

check('four modes exposed', LEARNING_MODES.length === 4, String(LEARNING_MODES.length));
check('default mode is correction', LEARNING_MODES[0].id === 'correction');
check('every mode has a description', LEARNING_MODES.every(mode => mode.description.length > 20));

const correction = buildLearningPlan('correction', ALL_PHRASES, { seedOffset: 1 });
check('correction plan has 8 say steps', correction.length === 8, String(correction.length));
check(
  'correction keeps the Polish cue visible',
  correction.every(step => step.kind === 'say' && step.hidePromptText === false && step.windowMs === 8000)
);
check(
  'correction targets non-empty English',
  correction.every(step => step.kind === 'say' && step.targetEn.length > 3)
);

const anti = buildLearningPlan('antitranslate', ALL_PHRASES, { seedOffset: 1 });
check('anti-translation hides the prompt text', anti.every(step => step.kind === 'say' && step.hidePromptText === true));
check('anti-translation gives 5 s', anti.every(step => step.kind === 'say' && step.windowMs === 5000));

const comprehension = buildLearningPlan('comprehension', ALL_PHRASES, { seedOffset: 1 });
check('comprehension plan has 2 scenes', comprehension.length === 2, String(comprehension.length));
check(
  'each scene asks 2 meaning questions',
  comprehension.every(step => step.kind === 'comprehension' && step.questions.length === 2)
);
check(
  'questions carry keywords and a hint',
  comprehension.every(
    step =>
      step.kind === 'comprehension' &&
      step.questions.every(question => question.keywords.length > 0 && question.answerHintPl.length > 3)
  )
);

const vocab = buildLearningPlan('vocab', ALL_PHRASES, { seedOffset: 1 });
check('vocab plan has 5 words', vocab.length === 5, String(vocab.length));
check('vocab words are unique', new Set(vocab.map(step => (step.kind === 'vocab' ? step.word : ''))).size === 5);
check('vocab step carries an example', vocab.every(step => step.kind === 'vocab' && (step.exampleEn || '').length > 5));

const repeat = buildLearningPlan('correction', ALL_PHRASES, { seedOffset: 1 });
check(
  'same seed -> same daily set',
  repeat.map(step => step.id).join(',') === correction.map(step => step.id).join(',')
);

check('diacritics normalised', normalizeText('Ćwiczenie Łódź') === 'cwiczenie lodz');
check('comprehension accepts a Polish answer', evaluateComprehension('Na czwartym piętrze', ['czwart', 'fourth']) > 0);
check('comprehension rejects an unrelated answer', evaluateComprehension('Nie wiem', ['czwart']) === 0);
check('comprehension accepts an English answer', evaluateComprehension('At half past two', ['wpół', 'half past two']) > 0);

check('vocab word detected in sentence', containsWord('I would like to book a table', 'book'));
check('vocab rejects a different sentence', !containsWord('I would like a coffee', 'airport'));

check('summary reports hits', learningSummaryText('correction', [{ ok: true }, { ok: false }]).includes('1 z 2'));
check('comprehension summary wording', learningSummaryText('comprehension', [{ ok: true }, { ok: true }]).includes('2 z 2'));

check('mode info lookup falls back safely', getLearningModeInfo('nope' as any).id === 'correction');

console.log(failures === 0 ? '\nALL P6 CHECKS PASSED' : `\n${failures} P6 CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
