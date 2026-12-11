/** Drive Mode: pure scoring + full-session simulation with fake audio. */
import { evaluateAnswer, normalizeAnswer, parseDriveCommand, summarize } from '../src/services/driveEngine';
import { DriveSession, driveSummaryText } from '../src/services/driveSession';
import { playDriveEarcon } from '../src/services/driveAudio';
import type { DriveItem, DriveSessionResult } from '../src/types/drive';
import type { DriveSessionDeps } from '../src/services/driveSession';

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

/* ---------------- harness ---------------- */
const items: DriveItem[] = [
  { phraseId: 'p1', english: 'I would like a coffee', polish: 'chciałbym kawę' },
  { phraseId: 'p2', english: 'Where is the station', polish: 'gdzie jest stacja' }
];

interface Harness {
  session: DriveSession;
  deps: DriveSessionDeps;
  spokenPl: string[];
  spokenEn: string[];
  chimes: string[];
  listens: number[];
  finishes: DriveSessionResult[];
  result: () => DriveSessionResult | null;
}

function harness(script: Array<string | null>, options: {
  mode?: 'reaction' | 'shadow' | 'scenario' | 'sos' | 'micro';
  onListen?: (index: number, session: DriveSession) => void;
  answerWindowMs?: number;
  listenDelayMs?: number;
} = {}): Harness {
  let listenIndex = 0;
  const spokenPl: string[] = [];
  const spokenEn: string[] = [];
  const chimes: string[] = [];
  const listens: number[] = [];
  const finishes: DriveSessionResult[] = [];
  let session!: DriveSession;

  const deps: DriveSessionDeps = {
    speakPl: async (text: string) => {
      spokenPl.push(text);
    },
    speakEn: async (text: string) => {
      spokenEn.push(text);
    },
    listen: async ({ maxMs }) => {
      const index = listenIndex++;
      listens.push(maxMs);
      options.onListen?.(index, session);
      if (options.onListen) await new Promise(r => setTimeout(r, options.listenDelayMs ?? 20));
      const next = script[index];
      return next === null || next === undefined ? null : { transcript: next };
    },
    stopListening: () => {
      // Real recorder cancels and settles the pending listen; the controller
      // treats the resulting pause without consuming an attempt.
    },
    cancelSpeech: () => {},
    chime: (kind: string) => chimes.push(kind),
    now: () => Date.now(),
    onState: () => {},
    onFinish: result => finishes.push(result)
  };

  session = new DriveSession(deps);
  return {
    session,
    deps,
    spokenPl,
    spokenEn,
    chimes,
    listens,
    finishes,
    result: () => finishes[finishes.length - 1] ?? null
  };
}

async function run(
  script: Array<string | null>,
  options: Parameters<typeof harness>[1] = {},
  sessionItems: DriveItem[] = items
) {
  const h = harness(script, options);
  await h.session.start(sessionItems, { mode: options.mode || 'reaction', answerWindowMs: options.answerWindowMs || 6000 });
  const started = Date.now();
  while (h.finishes.length === 0 && Date.now() - started < 6000) await new Promise(r => setTimeout(r, 20));
  return h;
}

(async () => {
  /* ---------------- happy path ---------------- */
  const okRun = await run(['I would like a coffee', 'Where is the station']);
  check('sesja: 2 poprawne za pierwszym razem', okRun.result()?.firstTryCorrect === 2, JSON.stringify(okRun.result()));
  check('sesja: brak modelu EN gdy od razu ok', okRun.spokenEn.length === 0, okRun.spokenEn.join('|'));

  /* ---------------- retry path ---------------- */
  const retryRun = await run(['I would like a coffee', 'wrong', 'Where is the station']);
  check('sesja: powtórka daje result=repeat', retryRun.result()?.correctAfterRepeat === 1, JSON.stringify(retryRun.result()));
  check('sesja: model EN raz', retryRun.spokenEn.length === 1, retryRun.spokenEn.join('|'));

  /* ---------------- failure path ---------------- */
  const failRun = await run(['x', 'y', 'z']);
  check('sesja: 2 powtórki + wzorzec na koniec (3 modele na zwrot)', failRun.spokenEn.length === 6, failRun.spokenEn.join('|'));
  const failedItem = failRun.result()?.items[0];
  check('sesja: 3 próby, potem missed', failedItem?.attempts.length === 3 && failedItem?.result === 'missed', JSON.stringify(failedItem));

  /* ---------------- stop command ---------------- */
  const stopRun = await run(['stop']);
  check('sesja: stop kończy natychmiast', (stopRun.result()?.items.length ?? 0) === 0);

  /* ---------------- duplicate finish ---------------- */
  const dupFinishes = okRun.finishes.length;
  okRun.session.stop();
  okRun.session.stop();
  check('stop po naturalnym finish nie duplikuje wyniku', okRun.finishes.length === dupFinishes, `finishes=${okRun.finishes.length}`);

  /* ---------------- config is applied ---------------- */
  const cfgRun = await run(['I would like a coffee', 'Where is the station'], { answerWindowMs: 4000 });
  check('sesja: answerWindowMs z konfiguracji trafia do listen', cfgRun.listens.every(ms => ms === 4000), JSON.stringify(cfgRun.listens));

  /* ---------------- pause does not burn an attempt ---------------- */
  let pauseOnce = true;
  const pausedRun = harness(['wrong', 'I would like a coffee', 'Where is the station'], {
    listenDelayMs: 20,
    onListen: (_index, session) => {
      if (!pauseOnce) return;
      pauseOnce = false;
      session.pause('call');
      setTimeout(() => session.resume(), 120);
    }
  });
  await pausedRun.session.start(items.slice(0, 1), { mode: 'reaction' });
  const pStart = Date.now();
  while (pausedRun.finishes.length === 0 && Date.now() - pStart < 6000) await new Promise(r => setTimeout(r, 20));
  check('pauza nie zużywa próby', pausedRun.result()?.items[0]?.result === 'first', JSON.stringify(pausedRun.result()));
  check('pauza nie mówi wzorca', pausedRun.spokenEn.length === 0, pausedRun.spokenEn.join('|'));
  check('po pauzie wznowiono nasłuch', pausedRun.listens.length >= 2, `listens=${pausedRun.listens.length}`);

  /* ---------------- skip is not a miss ---------------- */
  const skipRun = await run(['dalej'], {}, items.slice(0, 1));
  check('skip nie jest liczony jako missed', (skipRun.result()?.total ?? -1) === 0 && (skipRun.result()?.missed ?? -1) === 0, JSON.stringify(skipRun.result()));

  /* ---------------- shadow mode ---------------- */
  const shadowRun = await run(['I would like a coffee', 'Where is the station'], { mode: 'shadow' });
  check('tryb Cień: model przed odpowiedzią', shadowRun.spokenEn.length >= 1 && shadowRun.spokenEn[0] === 'I would like a coffee', shadowRun.spokenEn.join('|'));
  check('tryb Cień: poprawny wynik first', shadowRun.result()?.firstTryCorrect === 2, JSON.stringify(shadowRun.result()));

  /* ---------------- spoken summary ---------------- */
  const text = driveSummaryText(okRun.result()!);
  check('podsumowanie głosowe zawiera wynik', text.includes('z 2'), text);

  console.log(failures === 0 ? '\nALL P5 CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})();
