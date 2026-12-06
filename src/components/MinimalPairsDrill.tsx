/**
 * Minimal-pairs drill for Polish speakers.
 *
 * Flow per attempt: hear the model word → record 16 kHz WAV → transcribe →
 * verify that the target word was heard AND the contrasting word was not.
 * That two-sided check is what makes the drill meaningful: saying "sink"
 * instead of "think" would otherwise still "match" the transcript.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, Headphones, Mic, MicOff, RotateCcw, X } from 'lucide-react';
import { MINIMAL_PAIRS, pickPairsForSession, type MinimalPair, type MinimalPairWord } from '../data/minimalPairs';
import { speakText } from '../services/aiService';
import { UtteranceRecorder, transcribeUtterance } from '../services/recordingEngine';
import { scorePhraseWords } from '../utils/wordMatch';
import { AudioLevelMeter } from './AudioLevelMeter';
import { useLanguage } from '../i18n/LanguageContext';
import type { UserPreferences } from '../types';

type AttemptResult = 'pass' | 'close' | 'fail' | null;

interface Props {
  open: boolean;
  preferences: UserPreferences;
  onClose: () => void;
  onComplete?: (passed: number, total: number) => void;
}

export const MinimalPairsDrill: React.FC<Props> = ({ open, preferences, onClose, onComplete }) => {
  const { lang } = useLanguage();
  const isEn = lang === 'en';

  const [pairs, setPairs] = useState<MinimalPair[]>(() => pickPairsForSession(5, 0));
  const [index, setIndex] = useState(0);
  const [side, setSide] = useState<'a' | 'b'>('a');
  const [result, setResult] = useState<AttemptResult>(null);
  const [heard, setHeard] = useState('');
  const [recording, setRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [passed, setPassed] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const recorderRef = useRef<UtteranceRecorder | null>(null);

  const totalAttempts = pairs.length * 2;

  useEffect(() => {
    if (!open) return;
    setPairs(pickPairsForSession(5, Math.floor(Date.now() / 60000)));
    setIndex(0);
    setSide('a');
    setResult(null);
    setHeard('');
    setPassed(0);
    setAttempts(0);
  }, [open]);

  useEffect(() => {
    return () => recorderRef.current?.cancel();
  }, []);

  const current = pairs[index];
  const target: MinimalPairWord | undefined = current ? current[side] : undefined;
  const competitor: MinimalPairWord | undefined = current ? current[side === 'a' ? 'b' : 'a'] : undefined;

  const playWord = useCallback(
    (word: string) => {
      speakText(
        word,
        preferences.accent,
        0.9,
        '',
        preferences.speechPitch ?? 1.0
      );
    },
    [preferences.accent, preferences.speechPitch]
  );

  const evaluate = useCallback(
    (spoken: string) => {
      if (!target || !competitor) return;
      const score = scorePhraseWords(target.word, spoken);
      const hitTarget = score.hits === 1;
      const hitCompetitor = scorePhraseWords(competitor.word, spoken).hits === 1;

      let next: AttemptResult = 'fail';
      if (hitTarget && !hitCompetitor) next = 'pass';
      else if (score.hits === 0 && score.close === 1 && !hitCompetitor) next = 'close';

      setResult(next);
      setAttempts(prev => prev + 1);
      if (next === 'pass') setPassed(prev => prev + 1);
    },
    [competitor, target]
  );

  const startRecording = useCallback(async () => {
    if (!target || transcribing) return;
    if (recording) {
      recorderRef.current?.stop();
      return;
    }

    setResult(null);
    setHeard('');
    recorderRef.current?.cancel();
    const recorder = new UtteranceRecorder();
    recorderRef.current = recorder;
    setRecording(true);

    const started = await recorder.start({
      silenceTimeoutMs: 1400,
      onLevel: level => setMicLevel(level),
      onUtterance: async utterance => {
        recorderRef.current = null;
        setRecording(false);
        setTranscribing(true);
        try {
          const res = await transcribeUtterance(utterance, {
            apiKey: preferences.apiKey,
            groqApiKey: preferences.groqApiKey
          });
          const spoken = (res.transcript || '').trim();
          setHeard(spoken);
          if (spoken) evaluate(spoken);
          else setResult('fail');
        } catch {
          setResult('fail');
        } finally {
          setTranscribing(false);
        }
      },
      onError: () => {
        recorderRef.current = null;
        setRecording(false);
        setResult('fail');
      }
    });

    if (!started) {
      recorderRef.current = null;
      setRecording(false);
    }
  }, [evaluate, preferences.apiKey, preferences.groqApiKey, recording, target, transcribing]);

  const advance = useCallback(() => {
    setResult(null);
    setHeard('');
    if (side === 'a') {
      setSide('b');
      return;
    }
    if (index + 1 < pairs.length) {
      setIndex(prev => prev + 1);
      setSide('a');
      return;
    }
    onComplete?.(passed, totalAttempts);
    onClose();
  }, [index, onClose, onComplete, pairs.length, passed, side, totalAttempts]);

  const summary = useMemo(
    () => (isEn ? `${passed}/${attempts} correct` : `${passed}/${attempts} trafień`),
    [attempts, isEn, passed]
  );

  if (!open || !current || !target || !competitor) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-bold tracking-wide text-slate-400">
              {isEn ? 'Minimal pairs' : 'Pary minimalne'} · {current.label}
            </div>
            <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
              {isEn ? 'Say this word:' : 'Powiedz to słowo:'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] tabular-nums text-slate-500">
              {attempts + 1}/{totalAttempts} · {summary}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={isEn ? 'Close' : 'Zamknij'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/60 dark:bg-indigo-950/40 p-4 text-center space-y-1">
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            {target.word}
          </div>
          <div className="text-xs font-mono text-indigo-700 dark:text-indigo-300">{target.ipa}</div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300">
            {target.translation} · „{target.example}"
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          {current.hintPl}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <AudioLevelMeter level={micLevel} active={recording} bars={10} />

          <button
            type="button"
            onClick={() => playWord(target.word)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Headphones className="w-3.5 h-3.5" />
            {isEn ? 'Model' : 'Wzorzec'}
          </button>
          <button
            type="button"
            onClick={() => playWord(competitor.word)}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-500 cursor-pointer"
            title={isEn ? 'Hear the contrasting word' : 'Posłuchaj kontrastu'}
          >
            {competitor.word}
          </button>

          <button
            type="button"
            onClick={() => void startRecording()}
            disabled={transcribing}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 ${
              recording ? 'bg-rose-600 text-white' : 'bg-indigo-600 hover:bg-indigo-700 text-white'
            }`}
          >
            {recording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
            {transcribing
              ? isEn
                ? 'Analyzing…'
                : 'Analizuję…'
              : recording
              ? isEn
                ? 'Stop'
                : 'Stop'
              : isEn
              ? 'Record'
              : 'Nagraj'}
          </button>

          {result && (
            <button
              type="button"
              onClick={advance}
              className="px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {isEn ? 'Next' : 'Dalej'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {!result && (
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setHeard('');
              }}
              className="px-2 py-2 rounded-xl text-[11px] text-slate-400 hover:text-slate-600 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              {isEn ? 'Reset' : 'Wyczyść'}
            </button>
          )}
        </div>

        {result && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
              result === 'pass'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : result === 'close'
                ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            {result === 'pass' ? <Check className="w-3.5 h-3.5 mt-0.5" /> : <X className="w-3.5 h-3.5 mt-0.5" />}
            <div className="space-y-0.5">
              <div className="font-semibold">
                {result === 'pass'
                  ? isEn
                    ? 'Clear distinction'
                    : 'Wyraźna różnica'
                  : result === 'close'
                  ? isEn
                    ? 'Close — slow down and repeat'
                    : 'Blisko — zwolnij i powtórz'
                  : isEn
                  ? 'Wrong word heard'
                  : 'Usłyszano inne słowo'}
              </div>
              {heard && (
                <div className="opacity-80">
                  {isEn ? 'Heard' : 'Usłyszano'}: „{heard}"
                </div>
              )}
            </div>
          </div>
        )}

        <div className="text-[10px] text-slate-400">
          {isEn
            ? 'Both words must stay distinct: saying the contrast counts as a miss.'
            : 'Oba słowa muszą być rozróżnialne: wymówienie kontrastu liczy się jako błąd.'}
        </div>
      </div>
    </div>
  );
};

export default MinimalPairsDrill;
