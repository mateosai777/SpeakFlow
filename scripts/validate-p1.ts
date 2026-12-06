/**
 * Deterministic checks for P1 (settings, minimal pairs, reminders, auto-SRS).
 * Run: npx tsx scripts/validate-p1.ts
 */
import { MINIMAL_PAIRS, pickPairsForSession } from '../src/data/minimalPairs';
import { getRecommendedSettingsForLevel, computeNextSrsState } from '../src/utils/storage';
import { getStreakReminder } from '../src/services/reminders';
import { extractRecoveredWords } from '../src/utils/recoveryWords';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`PASS  ${name}`);
  else {
    failures += 1;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

// --- minimal pairs ---------------------------------------------------------
check('8 minimal pairs', MINIMAL_PAIRS.length === 8, String(MINIMAL_PAIRS.length));
check('unique ids', new Set(MINIMAL_PAIRS.map(p => p.id)).size === MINIMAL_PAIRS.length);
check(
  'each pair has two distinct words',
  MINIMAL_PAIRS.every(p => p.a.word && p.b.word && p.a.word !== p.b.word)
);
check(
  'ipa present for every word',
  MINIMAL_PAIRS.every(p => p.a.ipa.startsWith('/') && p.b.ipa.startsWith('/'))
);
check(
  'polish hint present',
  MINIMAL_PAIRS.every(p => p.hintPl.trim().length > 10)
);
const pick = pickPairsForSession(5, 0);
check('pick returns 5 unique pairs', pick.length === 5 && new Set(pick.map(p => p.id)).size === 5);

// --- SRS ladder ------------------------------------------------------------
const ladder: number[] = [];
let interval: number | undefined = undefined;
for (let i = 0; i < 6; i++) {
  interval = computeNextSrsState(interval).srsIntervalDays;
  ladder.push(interval);
}
check('srs ladder 1/3/7/16/35/60', ladder.join(',') === '1,3,7,16,35,60', ladder.join(','));
check('srs never decreases', ladder.every((v, i) => i === 0 || v > ladder[i - 1]));

// --- recommended settings --------------------------------------------------
const a2 = getRecommendedSettingsForLevel('A2');
const b1 = getRecommendedSettingsForLevel('B1');
const c1 = getRecommendedSettingsForLevel('C1');
check('A2 uses 5s-equivalent slow model', a2.speechRate === 0.9 && a2.silenceTimeoutSeconds === 3);
check('B1 speeds up and shortens silence', b1.speechRate > a2.speechRate && b1.silenceTimeoutSeconds < a2.silenceTimeoutSeconds);
check('C1 reaches native pace', c1.speechRate === 1.0);
check(
  'strictness rises with level',
  a2.examinerLevel === 'low' && b1.examinerLevel === 'medium' && c1.examinerLevel === 'high'
);

// --- reminders -------------------------------------------------------------
const morning = getStreakReminder({ streakDays: 5, minutesToday: 0, now: new Date('2026-12-06T10:00:00') });
const evening = getStreakReminder({ streakDays: 5, minutesToday: 0, now: new Date('2026-12-06T20:00:00') });
const doneToday = getStreakReminder({ streakDays: 5, minutesToday: 12, now: new Date('2026-12-06T20:00:00') });
const noStreak = getStreakReminder({ streakDays: 0, minutesToday: 0, now: new Date('2026-12-06T20:00:00') });
check('no reminder before 18:00', morning.atRisk === false);
check('reminder after 18:00', evening.atRisk === true, JSON.stringify(evening));
check('no reminder when practised', doneToday.atRisk === false);
check('no reminder without streak', noStreak.atRisk === false);
check('reminder message mentions streak', evening.messagePl.includes('5'));

// --- auto-SRS extraction ---------------------------------------------------
const reply = 'Did you mean "receipt"? You mean "tired", right? Do you mean „screwdriver"?';
const words = extractRecoveredWords(reply);
check('extracts three words', words.length === 3, words.join(','));
check('lowercases', words.includes('receipt') && words.includes('tired') && words.includes('screwdriver'));
check('ignores plain text', extractRecoveredWords('That sounds great, tell me more.').length === 0);
check('respects limit', extractRecoveredWords(reply, 2).length === 2);

console.log(failures === 0 ? '\nALL P1 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
