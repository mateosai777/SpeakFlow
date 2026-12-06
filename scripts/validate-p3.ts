/** Verifies that user prompt overrides reach the server-side system prompt. */

import { buildBuddyPrompt } from '../server/buddy/buddy.prompt';
import type { BuddySettings } from '../server/buddy/buddy.types';

const settings: BuddySettings = {
  cefrLevel: 'B1',
  correctionMode: 'balanced',
  wordRecoveryEnabled: true,
  memoryEnabled: true,
  analysisEnabled: true
};

let failures = 0;
const check = (name: string, cond: boolean) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) failures += 1;
};

const base = 'BASE PROMPT';

const overridden = buildBuddyPrompt(base, settings, {}, {
  personality: 'friendly',
  promptOverrides: {
    personality: 'PERSONA_MARKER',
    correction: 'CORRECTION_MARKER',
    cefrNote: 'CEFR_NOTE_MARKER',
    cefrWords: 'water, ticket'
  }
});

check('personality override used', overridden.includes('PERSONA_MARKER'));
check('default personality replaced', !overridden.includes('best friend'));
check('correction override used', overridden.includes('CORRECTION_MARKER'));
check('cefr note appended', overridden.includes('CEFR_NOTE_MARKER'));
check('cefr words appended', overridden.includes('water, ticket'));

const plain = buildBuddyPrompt(base, settings, {}, { personality: 'friendly' });
check('default personality without overrides', plain.includes('best friend'));
check('default correction without overrides', !plain.includes('CORRECTION_MARKER'));

console.log(failures === 0 ? '\nALL P3 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
