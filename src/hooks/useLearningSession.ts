import { useCallback, useEffect, useRef, useState } from 'react';
import { speakText, stopSpeaking } from '../services/aiService';
import { UtteranceRecorder, transcribeUtterance } from '../services/recordingEngine';
import { evaluateAnswer } from '../services/driveEngine';
import { scorePhraseWords } from '../utils/wordMatch';
import {
  buildLearningPlan,
  containsWord,
  evaluateComprehension,
  getLearningModeInfo,
  learningSummaryText
} from '../services/learningEngine';
import type { PhraseItem, UserPreferences } from '../types';
import type {
  ComprehensionFeedback,
  LearningMode,
  LearningPublicState,
  LearningResult,
  LearningStep
} from '../types/learning';

const EMPTY: LearningPublicState = {
  phase: 'idle',
  mode: 'correction',
  index: 0,
  total: 0,
  title: '',
  promptPl: '',
  targetEn: '',
  hidePromptText: false,
  scenarioEn: '',
  questionPl: '',
  questionIndex: 0,
  questionTotal: 0,
  heard: '',
  micLevel: 0,
  status: '',
  deadlineAt: 0,
  sayFeedback: null,
  comprehensionFeedback: null,
  vocabFeedback: null,
  results: []
};

interface Options {
  mode: LearningMode;
  preferences: UserPreferences;
  phrases: PhraseItem[];
  onPracticed?: (phraseId: string, ok: boolean) => void;
}

export function useLearningSession({ mode, preferences, phrases, onPracticed }: Options) {
  const [state, setState] = useState<LearningPublicState>({ ...EMPTY, mode });
  const planRef = useRef<LearningStep[]>([]);
  const indexRef = useRef(0);
  const modeRef = useRef(mode);
  const resultsRef = useRef<LearningResult[]>([]);
  const recorderRef = useRef<UtteranceRecorder | null>(null);
  const listenResolveRef = useRef<((value: string) => void) | null>(null);
  const speakResolveRef = useRef<(() => void) | null>(null);
  const cancelledRef = useRef(false);
  const repeatUsedRef = useRef(false);
  const activeRef = useRef(false);
  const prefsRef = useRef(preferences);
  const phrasesRef = useRef(phrases);

  prefsRef.current = preferences;
  phrasesRef.current = phrases;

  useEffect(() => {
    modeRef.current = mode;
    setState(prev => (prev.phase === 'idle' ? { ...prev, mode } : prev));
  }, [mode]);

  const speak = useCallback((text: string, rate = 0.95) => {
    return new Promise<void>(resolve => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        speakResolveRef.current = null;
        resolve();
      };
      speakResolveRef.current = finish;
      const timer = setTimeout(finish, 15000);
      try {
        speakText(text, 'american', rate, '', undefined, {
          onEnd: () => {
            clearTimeout(timer);
            finish();
          },
          onError: () => {
            clearTimeout(timer);
            finish();
          }
        });
      } catch {
        clearTimeout(timer);
        finish();
      }
    });
  }, []);

  const listen = useCallback(
    (windowMs: number) => {
      return new Promise<string>(resolve => {
        if (cancelledRef.current || !activeRef.current) {
          resolve('');
          return;
        }
        const recorder = new UtteranceRecorder();
        recorderRef.current = recorder;
        let settled = false;
        const finish = (value: string) => {
          if (settled) return;
          settled = true;
          listenResolveRef.current = null;
          recorder.cancel();
          if (recorderRef.current === recorder) recorderRef.current = null;
          resolve(value);
        };
        listenResolveRef.current = finish;

        setState(prev => ({
          ...prev,
          phase: 'listening',
          heard: '',
          micLevel: 0,
          status: 'Słucham…',
          deadlineAt: Date.now() + windowMs
        }));

        void recorder
          .start({
            silenceTimeoutMs: windowMs,
            onLevel: level => setState(prev => (prev.phase === 'listening' ? { ...prev, micLevel: level } : prev)),
            onUtterance: async utterance => {
              setState(prev => ({ ...prev, status: 'Analizuję wypowiedź…', micLevel: 0 }));
              try {
                const result = await transcribeUtterance(utterance, {
                  apiKey: prefsRef.current.apiKey,
                  groqApiKey: prefsRef.current.groqApiKey
                });
                if (result.error || !result.transcript) {
                  finish('');
                  setState(prev => ({ ...prev, status: 'Nie rozpoznałem mowy — spróbuj ponownie.' }));
                  return;
                }
                finish(result.transcript);
              } catch {
                finish('');
              }
            },
            onError: message => {
              setState(prev => ({ ...prev, status: message || 'Mikrofon niedostępny.' }));
              finish('');
            }
          })
          .then(started => {
            if (!started) finish('');
          })
          .catch(() => finish(''));
      });
    },
    []
  );

  const updateResults = useCallback(
    (result: LearningResult) => {
      resultsRef.current = [...resultsRef.current, result];
      setState(prev => ({ ...prev, results: resultsRef.current }));
      if (result.ok && result.mode === 'correction' && result.stepId.startsWith('say-')) {
        onPracticed?.(result.stepId.replace('say-', ''), true);
      }
    },
    [onPracticed]
  );

  const runSay = useCallback(
    async (step: Extract<LearningStep, { kind: 'say' }>) => {
      repeatUsedRef.current = false;
      setState(prev => ({
        ...prev,
        phase: 'prompt',
        title: step.hidePromptText ? 'Odpowiedz po angielsku' : 'Powiedz po angielsku',
        promptPl: step.promptPl,
        targetEn: step.targetEn,
        hidePromptText: step.hidePromptText,
        heard: '',
        sayFeedback: null,
        comprehensionFeedback: null,
        vocabFeedback: null,
        questionPl: '',
        status: '',
        deadlineAt: 0
      }));

      if (!step.hidePromptText) await speak(step.promptPl, 0.92);
      if (cancelledRef.current) return;

      const transcript = await listen(step.windowMs);
      if (cancelledRef.current) return;
      if (!transcript) {
        setState(prev => ({ ...prev, phase: 'feedback', status: 'Brak wypowiedzi. Możesz powtórzyć.' }));
        return;
      }

      const evaluation = evaluateAnswer(step.targetEn, transcript);
      const words = scorePhraseWords(step.targetEn, transcript);
      setState(prev => ({
        ...prev,
        phase: 'feedback',
        heard: transcript,
        status: '',
        sayFeedback: {
          heard: transcript,
          expected: step.targetEn,
          ratio: evaluation.ratio,
          verdict: evaluation.verdict,
          words: words.words,
          repeated: false
        }
      }));
      updateResults({
        stepId: step.id,
        mode: 'correction',
        label: step.targetEn,
        ok: evaluation.verdict === 'ok',
        heard: transcript,
        expected: step.targetEn
      });
    },
    [listen, speak, updateResults]
  );

  const repeatSay = useCallback(async () => {
    const step = planRef.current[indexRef.current];
    if (!step || step.kind !== 'say' || repeatUsedRef.current) return;
    repeatUsedRef.current = true;
    await speak(step.targetEn, 0.9);
    if (cancelledRef.current) return;
    const transcript = await listen(step.windowMs);
    if (cancelledRef.current) return;
    if (!transcript) return;
    const evaluation = evaluateAnswer(step.targetEn, transcript);
    const words = scorePhraseWords(step.targetEn, transcript);
    setState(prev => ({
      ...prev,
      phase: 'feedback',
      heard: transcript,
      sayFeedback: {
        heard: transcript,
        expected: step.targetEn,
        ratio: evaluation.ratio,
        verdict: evaluation.verdict,
        words: words.words,
        repeated: true
      }
    }));
    // Repeat replaces the original attempt in the summary (same step, not a new one).
    const updated = resultsRef.current.map((result, index) =>
      index === resultsRef.current.length - 1 && result.stepId === step.id
        ? { ...result, ok: evaluation.verdict === 'ok', heard: transcript }
        : result
    );
    resultsRef.current = updated;
    setState(prev => ({ ...prev, results: updated }));
    if (evaluation.verdict === 'ok') onPracticed?.(step.phraseId || step.id.replace('say-', ''), true);
  }, [listen, onPracticed, speak]);

  const runComprehension = useCallback(
    async (step: Extract<LearningStep, { kind: 'comprehension' }>) => {
      setState(prev => ({
        ...prev,
        phase: 'prompt',
        title: step.titlePl,
        scenarioEn: step.scenarioEn,
        promptPl: '',
        targetEn: '',
        questionPl: '',
        questionIndex: 0,
        questionTotal: step.questions.length,
        heard: '',
        sayFeedback: null,
        comprehensionFeedback: null,
        vocabFeedback: null,
        status: 'Słuchaj scenki…'
      }));

      await speak(step.scenarioEn, 0.88);
      if (cancelledRef.current) return;

      const answers: ComprehensionFeedback['answers'] = [];
      for (let i = 0; i < step.questions.length; i += 1) {
        if (cancelledRef.current) return;
        const question = step.questions[i];
        setState(prev => ({
          ...prev,
          phase: 'prompt',
          questionPl: question.questionPl,
          questionIndex: i,
          status: ''
        }));
        await speak(question.questionPl, 0.92);
        if (cancelledRef.current) return;
        const transcript = await listen(9000);
        if (cancelledRef.current) return;
        const ratio = evaluateComprehension(transcript, question.keywords);
        answers.push({
          questionPl: question.questionPl,
          heard: transcript,
          correct: ratio > 0,
          ratio,
          hintPl: question.answerHintPl
        });
        updateResults({
          stepId: `${step.id}-${question.id}`,
          mode: 'comprehension',
          label: question.questionPl,
          ok: ratio > 0,
          heard: transcript,
          expected: question.answerHintPl
        });
      }

      setState(prev => ({
        ...prev,
        phase: 'feedback',
        comprehensionFeedback: { answers }
      }));
    },
    [listen, speak, updateResults]
  );

  const runVocab = useCallback(
    async (step: Extract<LearningStep, { kind: 'vocab' }>) => {
      setState(prev => ({
        ...prev,
        phase: 'prompt',
        title: `Słówko: ${step.word}`,
        promptPl: `${step.word} — ${step.translationPl}`,
        targetEn: step.exampleEn || '',
        hidePromptText: false,
        heard: '',
        sayFeedback: null,
        comprehensionFeedback: null,
        vocabFeedback: null,
        questionPl: '',
        status: ''
      }));

      await speak(step.instructionPl, 0.92);
      if (cancelledRef.current) return;
      const transcript = await listen(10000);
      if (cancelledRef.current) return;
      const used = containsWord(transcript, step.word);
      setState(prev => ({
        ...prev,
        phase: 'feedback',
        heard: transcript,
        vocabFeedback: {
          heard: transcript,
          used,
          exampleEn: step.exampleEn || ''
        }
      }));
      updateResults({
        stepId: step.id,
        mode: 'vocab',
        label: step.word,
        ok: used,
        heard: transcript,
        expected: step.exampleEn || step.word
      });
    },
    [listen, speak, updateResults]
  );

  const runStep = useCallback(
    async (step: LearningStep) => {
      if (step.kind === 'say') return runSay(step);
      if (step.kind === 'comprehension') return runComprehension(step);
      return runVocab(step);
    },
    [runComprehension, runSay, runVocab]
  );

  const start = useCallback(
    async (override?: LearningMode) => {
      const activeMode = override || modeRef.current;
      modeRef.current = activeMode;
      cancelledRef.current = false;
      activeRef.current = true;
      resultsRef.current = [];
      indexRef.current = 0;
      planRef.current = buildLearningPlan(activeMode, phrasesRef.current);
      if (!planRef.current.length) return;
      setState({
        ...EMPTY,
        mode: activeMode,
        phase: 'prompt',
        total: planRef.current.length,
        results: []
      });
      await runStep(planRef.current[0]);
    },
    [runStep]
  );

  const next = useCallback(async () => {
    if (!activeRef.current) return;
    indexRef.current += 1;
    const plan = planRef.current;
    if (indexRef.current >= plan.length) {
      const summary = learningSummaryText(modeRef.current, resultsRef.current);
      setState(prev => ({ ...prev, phase: 'summary', status: summary, micLevel: 0 }));
      activeRef.current = false;
      return;
    }
    setState(prev => ({ ...prev, index: indexRef.current }));
    await runStep(plan[indexRef.current]);
  }, [runStep]);

  const stop = useCallback(() => {
    cancelledRef.current = true;
    activeRef.current = false;
    recorderRef.current?.cancel();
    recorderRef.current = null;
    listenResolveRef.current?.('');
    listenResolveRef.current = null;
    speakResolveRef.current?.();
    speakResolveRef.current = null;
    stopSpeaking();
    setState(prev => ({ ...prev, phase: 'idle', micLevel: 0, status: '', deadlineAt: 0 }));
  }, []);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      activeRef.current = false;
      recorderRef.current?.cancel();
      listenResolveRef.current?.('');
      speakResolveRef.current?.();
      stopSpeaking();
    };
  }, []);

  const info = getLearningModeInfo(state.mode);

  return { state, info, start, next, repeatSay, stop, canRepeat: !!state.sayFeedback && !state.sayFeedback.repeated };
}
