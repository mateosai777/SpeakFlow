/** Drive Mode: pure scoring + full-session simulation with fake audio. */
import { evaluateAnswer, normalizeAnswer, parseDriveCommand, summarize } from '../src/services/driveEngine';
import { DriveSession } from '../src/services/driveSession';
import { playDriveEarcon } from '../src/services/driveAudio';
import type { DriveItem, DriveSessionResult } from '../src/types/drive';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : ` — ${detail}`}`);
  if (!cond) failures += 1;
};

/* ---------------- earcon safety ---------------- */
let earconThrew = false;
try {
  playDriveEarcon('prompt');
  playDriveEarcon('ok');
} catch {
  earconThrew = true;
}
check('earcon nie rzuca wyjątku bez WebAudio', !earconThrew);

/* ---------------- scoring ---------------- */
check('exact answer ok', evaluateAnswer('I would like a coffee', 'I would like a coffee').verdict === 'ok');
check('normalizacja diakrytyków', normalizeAnswer('Dziękuję bardzo') === 'dziekuje bardzo', normalizeAnswer('Dziękuję bardzo'));
check('kontrakcja don\'t = do not', evaluateAnswer('I do not understand', "I don't understand").verdict === 'ok');
check('liczba two = 2', evaluateAnswer('I have 2 tickets', 'I have two tickets').verdict === 'ok');
check('brak kluczowego słowa', ['near', 'miss'].includes(evaluateAnswer('Is the tap water safe to drink', 'Is the tap water safe').verdict));
check('pusty transcript = miss', evaluateAnswer('I would like a coffee', '').verdict === 'miss');
check('krótki transcript = miss', evaluateAnswer('I would like a coffee', 'coffee').verdict === 'miss');
check('wypełniacze nie psują oceny', evaluateAnswer('I would like a coffee', 'uh I would like a coffee').verdict === 'ok');

/* ---------------- commands ---------------- */
check('stop', parseDriveCommand('stop', 'I would like a coffee') === 'stop');
check('dalej', parseDriveCommand('dalej', 'I would like a coffee') === 'skip');
check('powtórz bez diakrytyków', parseDriveCommand('powtorz', 'I would like a coffee') === 'repeat');
check('długie zdanie to nie komenda', parseDriveCommand('I would like to stop the car', 'I would like a coffee') === null);
check('komenda w zwrocie wyłączona', parseDriveCommand('next', 'next week') === null);
check('slower', parseDriveCommand('wolniej', 'x') === 'slower');

/* ---------------- summary ---------------- */
const summary = summarize([
  { phraseId: 'a', attempts: [], result: 'first' },
  { phraseId: 'b', attempts: [], result: 'repeat' },
  { phraseId: 'c', attempts: [], result: 'missed' }
]);
check('summary liczy results', summary.firstTryCorrect === 1 && summary.correctAfterRepeat === 1 && summary.missed === 1);
check('summary mówi po polsku', summary.spokenPl.includes('z 3'), summary.spokenPl);

/* ---------------- full session ---------------- */
const items: DriveItem[] = [
  { phraseId: 'p1', english: 'I would like a coffee', polish: 'chciałbym kawę' },
  { phraseId: 'p2', english: 'Where is the station', polish: 'gdzie jest stacja' }
];

function makeDeps(script: Array<string | null>) {
  const spokenPl: string[] = [];
  const spokenEn: string[] = [];
  let listenIndex = 0;
  const chimes: string[] = [];
  return {
    spokenPl,
    spokenEn,
    chimes,
    deps: {
      speakPl: async (text: string) => {
        spokenPl.push(text);
      },
      speakEn: async (text: string) => {
        spokenEn.push(text);
      },
      listen: async () => {
        const next = script[listenIndex++];
        return next === null ? null : { transcript: next };
      },
      stopListening: () => {},
      cancelSpeech: () => {},
      chime: (kind: string) => chimes.push(kind),
      now: () => Date.now(),
      onState: () => {},
      onFinish: () => {}
    }
  };
}

async function runSession(script: Array<string | null>) {
  const { deps, spokenPl, spokenEn, chimes } = makeDeps(script);
  const box: { result: DriveSessionResult | null } = { result: null };
  const sessionDeps = {
    ...deps,
    onFinish: (r: DriveSessionResult) => {
      box.result = r;
    }
  };
  const session = new DriveSession(sessionDeps);
  await session.start(items);
  const started = Date.now();
  while (!box.result && Date.now() - started < 5000) await new Promise(r => setTimeout(r, 20));
  return { result: box.result, spokenPl, spokenEn, chimes };
}

(async () => {
  const okRun = await runSession(['I would like a coffee', 'Where is the station']);
  check('sesja: 2 poprawne za pierwszym razem', okRun.result?.firstTryCorrect === 2, JSON.stringify(okRun.result));
  check('sesja: brak modelu EN gdy od razu ok', okRun.spokenEn.length === 0, okRun.spokenEn.join('|'));

  const retryRun = await runSession(['I would like a coffee', 'wrong', 'Where is the station']);
  check('sesja: powtórka daje result=repeat', retryRun.result?.correctAfterRepeat === 1, JSON.stringify(retryRun.result));
  check('sesja: model EN raz', retryRun.spokenEn.length === 1, retryRun.spokenEn.join('|'));

  const failRun = await runSession(['x', 'y', 'z']);
  // Per item: 2 retry models + 1 model when the item is finally marked missed.
  check('sesja: 2 powtórki + wzorzec na koniec (3 modele na zwrot)', failRun.spokenEn.length === 6, failRun.spokenEn.join('|'));
  const failedItem = failRun.result?.items[0];
  check('sesja: 3 próby, potem missed', failedItem?.attempts.length === 3 && failedItem?.result === 'missed', JSON.stringify(failedItem));

  const stopRun = await runSession(['stop']);
  check('sesja: stop kończy natychmiast', stopRun.result?.total === 0 || (stopRun.result?.items.length ?? 0) <= 1);

  console.log(failures === 0 ? '\nALL P5 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})();
