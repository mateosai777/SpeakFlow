/**
 * Deterministic checks for the P0 learning logic (no browser, no network).
 * Run: npx tsx scripts/validate-p0.ts
 */
import { scorePhraseWords, editDistance, isCloseMatch } from '../src/utils/wordMatch';
import { computeSpeakingMetrics } from '../src/services/speakingMetrics';
import type { ConversationSession } from '../src/types';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

// --- word matching ---------------------------------------------------------
const perfect = scorePhraseWords('I would like a receipt', 'I would like a receipt');
check('perfect accuracy 100', perfect.accuracy === 100, String(perfect.accuracy));
check('perfect all hits', perfect.hits === 5 && perfect.misses === 0);

const typo = scorePhraseWords('I would like a receipt', 'I would like a recipt');
check('one typo -> close', typo.words.find(w => w.word === 'receipt')?.status === 'close');
check('typo accuracy 90', typo.accuracy === 90, String(typo.accuracy));

const missing = scorePhraseWords('Could I get a refund please', 'Could I get refund please');
check('missing word counted', missing.misses === 1 && missing.missingWords[0] === 'a');
check('missing word accuracy 83', missing.accuracy === 83, String(missing.accuracy));

const extra = scorePhraseWords('Where is the station', 'So where is the station actually');
check('extra words listed', extra.extraWords.includes('so') && extra.extraWords.includes('actually'));

check('edit distance', editDistance('receipt', 'recipt') === 1, String(editDistance('receipt', 'recipt')));
check('close match long word', isCloseMatch('comfortable', 'comftable'));
check('not close different onset', !isCloseMatch('station', 'nation'));
check('close same onset typo', isCloseMatch('think', 'tink'));

// --- speaking metrics ------------------------------------------------------
const sessions = [
  {
    id: 's1', title: 'A', category: 'x', date: new Date().toISOString(), durationMinutes: 10,
    examinerLevel: 'medium', avgWpm: 90, avgConfidence: 80, fluencyMarkersDetected: ['um', 'like'],
    overallScore: 70, summary: '',
    messages: [
      { id: 'm1', role: 'user', content: 'I really like working with people and solving problems', timestamp: '' },
      { id: 'm2', role: 'model', content: 'Nice.', timestamp: '' }
    ]
  },
  {
    id: 's2', title: 'B', category: 'x', date: new Date().toISOString(), durationMinutes: 5,
    examinerLevel: 'medium', avgWpm: 120, avgConfidence: 80, fluencyMarkersDetected: [],
    overallScore: 80, summary: '',
    messages: [
      { id: 'm3', role: 'user', content: 'Yesterday I solved a difficult problem at work', timestamp: '' }
    ]
  }
] as unknown as ConversationSession[];

const metrics = computeSpeakingMetrics(sessions, 30);
check('metrics session count', metrics.sessions === 2, String(metrics.sessions));
check('metrics total minutes', metrics.totalMinutes === 15, String(metrics.totalMinutes));
check('metrics weighted wpm', metrics.avgWpm === 100, String(metrics.avgWpm));
check('metrics fillers counted', metrics.fillerRate > 0, String(metrics.fillerRate));
check('metrics unique words', metrics.uniqueWords === 9, String(metrics.uniqueWords));
check('metrics trend points', metrics.trend.length === 1, JSON.stringify(metrics.trend));

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
