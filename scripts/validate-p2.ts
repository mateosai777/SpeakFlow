/**
 * Checks for utterance sanity + voice commands (Daily Practice / Fast-Talk).
 * Run: npx tsx scripts/validate-p2.ts
 */
import { assessUtterance } from '../src/utils/utteranceQuality';

let failures = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) console.log(`PASS  ${name}`);
  else {
    failures += 1;
    console.error(`FAIL  ${name} ${detail}`);
  }
}

// --- utterance sanity ------------------------------------------------------
const cyrillic = assessUtterance('Дякую.');
check('cyrillic flagged as wrong language', cyrillic.issue === 'wrong_language', JSON.stringify(cyrillic));
check('ukrainian detected', cyrillic.language === 'uk', cyrillic.language);
check('cyrillic note in Polish', cyrillic.notePl.includes('angielsku'));

const english = assessUtterance('I would like a coffee with milk');
check('valid English accepted', english.issue === 'ok', JSON.stringify(english));
check('english detected', english.language === 'en', english.language);
check('quality high for real sentence', english.quality >= 80, String(english.quality));

const polish = assessUtterance('Chciałbym zamówić kawę na wynos');
check('polish sentence not rejected as gibberish', polish.issue === 'ok', polish.issue);
check('polish detected', polish.language === 'pl', polish.language);

const empty = assessUtterance('');
check('empty flagged as too short', empty.issue === 'too_short', empty.issue);

const junk = assessUtterance('sdfghjkl qwrtyp zxcvb');
check('junk flagged as gibberish', junk.issue === 'gibberish', JSON.stringify(junk));

console.log(failures === 0 ? '\nALL P2 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
