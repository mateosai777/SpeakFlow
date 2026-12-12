import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, RotateCcw, Volume2, Check, X, ChevronRight } from 'lucide-react';
import { speakText, stopSpeaking } from '../services/aiService';
import { useLearningSession } from '../hooks/useLearningSession';
import { LEARNING_MODES, getLearningModeInfo } from '../services/learningEngine';
import { loadLearningMode, saveLearningMode } from '../services/learningStorage';
import type { PhraseItem, UserPreferences } from '../types';
import type { LearningMode } from '../types/learning';

interface Props {
  preferences: UserPreferences;
  phrases: PhraseItem[];
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
  onExit: () => void;
  initialMode?: LearningMode;
}

const VERDICT_STYLE: Record<string, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  near: 'text-amber-600 dark:text-amber-400',
  miss: 'text-rose-600 dark:text-rose-400'
};

const WORD_STYLE: Record<string, string> = {
  hit: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  close: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  miss: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200'
};

export const LearningLabView: React.FC<Props> = ({ preferences, phrases, onPracticePhraseSuccess, onExit, initialMode }) => {
  const [mode, setMode] = useState<LearningMode>(() => initialMode || loadLearningMode());
  const { state, start, next, repeatSay, stop, canRepeat } = useLearningSession({
    mode,
    preferences,
    phrases,
    onPracticed: (phraseId, ok) => {
      if (ok) onPracticePhraseSuccess?.(phraseId, '');
    }
  });

  useEffect(() => {
    saveLearningMode(mode);
  }, [mode]);

  useEffect(() => {
    return () => stop();
  }, [stop]);

  const info = useMemo(() => getLearningModeInfo(mode), [mode]);
  const active = state.phase !== 'idle' && state.phase !== 'summary';
  const progress = state.total ? Math.min(100, Math.round(((state.index + (active ? 0 : 0)) / state.total) * 100)) : 0;

  const changeMode = (nextMode: LearningMode) => {
    if (nextMode === mode) return;
    stop();
    setMode(nextMode);
    saveLearningMode(nextMode);
  };

  return (
    <div className="max-w-3xl mx-auto px-4 pb-28 pt-4">
      <div className="flex items-center justify-between mb-4">
        <button
          onClick={() => {
            stop();
            onExit();
          }}
          className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300 hover:text-indigo-600"
        >
          <ArrowLeft className="w-4 h-4" /> Wróć
        </button>
        <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Trening 5 minut</span>
        <span className="text-xs text-slate-400">{state.phase === 'idle' ? info.short : `${state.index + 1}/${state.total}`}</span>
      </div>

      {state.phase === 'idle' && (
        <div className="space-y-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Wybierz pętlę nauki</h1>
            <p className="text-sm text-slate-500 mt-1">
              Domyślnie startuje tryb z Ustawień. Możesz go zmienić tutaj lub w Ustawieniach → Tryb nauki.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {LEARNING_MODES.map(item => (
              <button
                key={item.id}
                onClick={() => changeMode(item.id)}
                className={`text-left rounded-2xl border p-4 transition ${
                  mode === item.id
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 dark:border-indigo-400'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-white">{item.label}</span>
                  {mode === item.id && <Check className="w-4 h-4 text-indigo-600" />}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 leading-relaxed">{item.description}</p>
                <p className="text-[10px] text-slate-400 mt-2">
                  okno odpowiedzi: {(item.windowMs / 1000).toFixed(0)} s · {item.hidePromptText ? 'bez tekstu podpowiedzi' : 'podpowiedź widoczna'}
                </p>
              </button>
            ))}
          </div>

          <button
            onClick={() => void start(mode)}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-4"
          >
            <Play className="w-5 h-5" /> Start: {info.short}
          </button>
        </div>
      )}

      {active && (
        <div className="space-y-4">
          <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${progress}%` }} />
          </div>

          <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{state.title}</h2>
              {state.phase === 'listening' && <span className="text-xs text-indigo-600 animate-pulse">● nagrywam</span>}
            </div>

            {mode === 'comprehension' && state.questionTotal > 0 && (
              <p className="text-xs text-slate-500 mt-1">
                Pytanie {Math.min(state.questionIndex + 1, state.questionTotal)} z {state.questionTotal}
              </p>
            )}

            {state.promptPl && !(state.hidePromptText && state.phase !== 'feedback') && (
              <p className="mt-3 text-xl font-medium text-slate-800 dark:text-slate-100">{state.promptPl}</p>
            )}

            {state.questionPl && (
              <p className="mt-3 text-lg font-medium text-indigo-700 dark:text-indigo-300">{state.questionPl}</p>
            )}

            {state.phase === 'listening' && (
              <div className="mt-4">
                <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-teal-400 transition-all"
                    style={{ width: `${Math.round(Math.min(1, state.micLevel) * 100)}%` }}
                  />
                </div>
                <p className="text-xs text-slate-500 mt-2">{state.status || 'Mów teraz…'}</p>
              </div>
            )}

            {state.phase === 'feedback' && state.sayFeedback && (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-semibold ${VERDICT_STYLE[state.sayFeedback.verdict]}`}>
                    {state.sayFeedback.verdict === 'ok'
                      ? 'Dobrze!'
                      : state.sayFeedback.verdict === 'near'
                      ? 'Blisko — popraw formę'
                      : 'Nie tak — posłuchaj wzorca'}
                  </span>
                  <span className="text-xs text-slate-400">{Math.round(state.sayFeedback.ratio * 100)}%</span>
                </div>

                {state.sayFeedback.heard && (
                  <p className="text-sm text-slate-500">
                    Usłyszano: <span className="italic">„{state.sayFeedback.heard}"</span>
                  </p>
                )}

                <div>
                  <p className="text-xs uppercase tracking-wide text-slate-400 mb-1">Poprawna forma</p>
                  <p className="text-lg font-medium text-slate-900 dark:text-white">{state.sayFeedback.expected}</p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {state.sayFeedback.words.map((word, index) => (
                      <span
                        key={`${word.word}-${index}`}
                        className={`px-2 py-1 rounded-lg text-xs font-medium ${WORD_STYLE[word.status]}`}
                        title={word.status === 'miss' ? 'pominięte lub inne słowo' : word.status === 'close' ? 'blisko wymowy' : 'trafione'}
                      >
                        {word.word}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    onClick={() => speakText(state.sayFeedback!.expected, 'american', 0.9)}
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> Posłuchaj
                  </button>
                  {canRepeat && (
                    <button
                      onClick={() => void repeatSay()}
                      className="px-3 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-xs font-medium text-indigo-700 dark:text-indigo-300 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Powtórz
                    </button>
                  )}
                  <button
                    onClick={() => void next()}
                    className="ml-auto px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold flex items-center gap-1"
                  >
                    Dalej <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {state.phase === 'feedback' && state.comprehensionFeedback && (
              <div className="mt-4 space-y-3">
                <p className="text-xs uppercase tracking-wide text-slate-400">Scenka</p>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{state.scenarioEn}</p>
                {state.comprehensionFeedback.answers.map((answer, index) => (
                  <div key={index} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                    <div className="flex items-start gap-2">
                      {answer.correct ? (
                        <Check className="w-4 h-4 text-emerald-500 mt-0.5" />
                      ) : (
                        <X className="w-4 h-4 text-rose-500 mt-0.5" />
                      )}
                      <div>
                        <p className="text-sm font-medium text-slate-800 dark:text-slate-100">{answer.questionPl}</p>
                        {answer.heard && <p className="text-xs text-slate-500 mt-1">Usłyszano: „{answer.heard}"</p>}
                        <p className="text-xs text-slate-500 mt-1">{answer.hintPl}</p>
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  onClick={() => void next()}
                  className="w-full rounded-xl bg-indigo-600 text-white text-sm font-semibold py-3"
                >
                  Dalej
                </button>
              </div>
            )}

            {state.phase === 'feedback' && state.vocabFeedback && (
              <div className="mt-4 space-y-3">
                <div className="flex items-center gap-2">
                  {state.vocabFeedback.used ? (
                    <Check className="w-4 h-4 text-emerald-500" />
                  ) : (
                    <X className="w-4 h-4 text-rose-500" />
                  )}
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100">
                    {state.vocabFeedback.used ? 'Słowo użyte w zdaniu' : 'Zabrakło słowa — spróbuj jeszcze raz w głowie'}
                  </span>
                </div>
                {state.vocabFeedback.heard && (
                  <p className="text-sm text-slate-500">Usłyszano: <span className="italic">„{state.vocabFeedback.heard}"</span></p>
                )}
                {state.vocabFeedback.exampleEn && (
                  <p className="text-sm text-slate-700 dark:text-slate-200">Przykład: {state.vocabFeedback.exampleEn}</p>
                )}
                <button
                  onClick={() => void next()}
                  className="w-full rounded-xl bg-indigo-600 text-white text-sm font-semibold py-3"
                >
                  Dalej
                </button>
              </div>
            )}

            {(state.phase === 'prompt' || state.phase === 'listening') && (
              <button
                onClick={() => {
                  stop();
                }}
                className="mt-4 text-xs text-slate-400 hover:text-rose-500"
              >
                Przerwij sesję
              </button>
            )}
          </div>

          {state.phase !== 'feedback' && state.status && (
            <p className="text-xs text-amber-600 dark:text-amber-400">{state.status}</p>
          )}
        </div>
      )}

      {state.phase === 'summary' && (
        <div className="space-y-4">
          <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-6 text-center">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Koniec sesji</h2>
            <p className="text-sm text-slate-500 mt-2">{state.status}</p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{state.results.filter(r => r.ok).length}</p>
                <p className="text-[10px] uppercase text-slate-400">dobre</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-2xl font-bold text-slate-900 dark:text-white">{state.results.filter(r => !r.ok).length}</p>
                <p className="text-[10px] uppercase text-slate-400">do poprawy</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <p className="text-2xl font-bold text-slate-900 dark:text-white">
                  {state.results.length ? Math.round((state.results.filter(r => r.ok).length / state.results.length) * 100) : 0}%
                </p>
                <p className="text-[10px] uppercase text-slate-400">trafień</p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => void start(mode)}
                className="flex-1 rounded-xl bg-indigo-600 text-white text-sm font-semibold py-3"
              >
                Jeszcze raz
              </button>
              <button
                onClick={() => {
                  stop();
                  onExit();
                }}
                className="flex-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-semibold py-3 text-slate-700 dark:text-slate-200"
              >
                Zakończ
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {state.results.map((result, index) => (
              <div
                key={`${result.stepId}-${index}`}
                className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-sm"
              >
                <div className="flex items-center gap-2">
                  {result.ok ? <Check className="w-4 h-4 text-emerald-500" /> : <X className="w-4 h-4 text-rose-500" />}
                  <span className="font-medium text-slate-800 dark:text-slate-100">{result.label}</span>
                </div>
                {result.heard && <p className="text-xs text-slate-500 mt-1">Usłyszano: „{result.heard}"</p>}
                <p className="text-xs text-slate-500">{result.expected}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
