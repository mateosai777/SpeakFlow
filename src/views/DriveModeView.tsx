/**
 * Tryb Samochodowy — eyes-free session screen.
 * Only three controls are touchable; everything else is announced by voice.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Car, Play, Pause, Square, SkipForward, RotateCcw, Volume2, ShieldAlert } from 'lucide-react';
import { useDriveSession } from '../hooks/useDriveSession';
import { AudioLevelMeter } from '../components/AudioLevelMeter';
import { clearDriveHistory, loadDriveHistory } from '../services/driveStorage';
import type { DriveMode } from '../types/drive';
import type { PhraseItem, UserPreferences } from '../types';

interface Props {
  preferences: UserPreferences;
  phrases: PhraseItem[];
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
  onExit?: () => void;
}

const MODES: Array<{ id: DriveMode; labelPl: string; hintPl: string }> = [
  { id: 'reaction', labelPl: 'Reakcja', hintPl: 'Lektor pyta po polsku — odpowiadasz po angielsku' },
  { id: 'shadow', labelPl: 'Cień', hintPl: 'Powtarzasz za lektorem — spokojne tempo' },
  { id: 'scenario', labelPl: 'Scenariusz', hintPl: 'Zwroty z jednej sytuacji' },
  { id: 'sos', labelPl: 'SOS / Podróż', hintPl: 'Zwroty awaryjne i podróżne' },
  { id: 'micro', labelPl: 'Mikro 90 s', hintPl: '5 najważniejszych zwrotów na dziś' }
];

export const DriveModeView: React.FC<Props> = ({ preferences, phrases, onPracticePhraseSuccess, onExit }) => {
  const [mode, setMode] = useState<DriveMode>('reaction');
  const [historyTick, setHistoryTick] = useState(0);
  const { state, config, start, stop, pause, resume, skip, repeatPrompt } = useDriveSession({
    preferences,
    phrases,
    onPracticePhraseSuccess
  });

  const history = useMemo(() => loadDriveHistory(), [historyTick]);
  const running = state.phase !== 'idle' && state.phase !== 'finished';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (running) stop();
        else onExit?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [running, stop, onExit]);

  const summary = state.result;

  return (
    <div className="min-h-dvh bg-[#0B1220] text-slate-100 flex flex-col">
      <header className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Car className="w-4 h-4 text-teal-300" /> Tryb Samochodowy
        </div>
        <div className="text-xs text-slate-400 tabular-nums">
          {running ? `${Math.min(state.index + 1, state.total)} / ${state.total}` : 'hands-free'}
        </div>
      </header>

      {state.phase === 'idle' && (
        <main className="flex-1 px-4 py-5 space-y-4 overflow-y-auto">
          <p className="text-sm text-slate-300 leading-relaxed">
            Telefon może zostać w kieszeni. Lektor pyta po polsku, Ty odpowiadasz po angielsku.
            Błędna odpowiedź = wzorzec i maksymalnie dwie powtórki.
          </p>

          <div className="grid grid-cols-1 gap-2">
            {MODES.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => setMode(option.id)}
                className={`text-left px-4 py-3 rounded-xl border ${
                  mode === option.id
                    ? 'border-teal-400 bg-teal-500/10'
                    : 'border-slate-700 bg-slate-900/60'
                }`}
              >
                <div className="text-sm font-bold">{option.labelPl}</div>
                <div className="text-[11px] text-slate-400">{option.hintPl}</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void start(mode, mode === 'micro' ? 5 : 10)}
            className="w-full py-5 rounded-2xl bg-teal-500 text-slate-950 text-lg font-extrabold flex items-center justify-center gap-3"
          >
            <Play className="w-6 h-6" /> Start sesji
          </button>

          <div className="rounded-xl border border-amber-700/50 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Nie obsługuj telefonu w czasie jazdy. Sesja jest w 100% głosowa; ekran nie wymaga dotykania.
              Maks. 45 minut, potem przerwa.
            </span>
          </div>

          {history.length > 0 && (
            <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 space-y-1">
              <div className="text-xs font-bold text-slate-200">Ostatnie sesje</div>
              {history.slice(0, 3).map(session => (
                <div key={session.id} className="text-[11px] text-slate-400 flex justify-between">
                  <span>{new Date(session.startedAt).toLocaleDateString()} · {session.mode}</span>
                  <span className="tabular-nums">
                    {session.firstTryCorrect}/{session.total}
                  </span>
                </div>
              ))}
              <button
                type="button"
                onClick={() => {
                  clearDriveHistory();
                  setHistoryTick(t => t + 1);
                }}
                className="text-[10px] text-slate-500 underline pt-1"
              >
                Wyczyść historię
              </button>
            </div>
          )}
        </main>
      )}

      {running && (
        <main className="flex-1 flex flex-col px-4 py-4 gap-4">
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              {state.phase === 'answer'
                ? 'Twoja kolej'
                : state.phase === 'prompt'
                ? 'Słuchaj'
                : state.phase === 'correct'
                ? `Powtórka ${state.attempt}/2`
                : state.phase === 'praise'
                ? 'Dobrze'
                : state.phase === 'missed'
                ? 'Zapamiętaj'
                : state.phase === 'paused'
                ? 'Pauza'
                : ''}
            </div>
            <div className="text-2xl font-extrabold leading-snug max-w-[22rem]">
              „{state.promptPl}”
            </div>
            {state.heard && (
              <div className="text-xs text-slate-400 max-w-[22rem] truncate">Usłyszano: {state.heard}</div>
            )}
            <AudioLevelMeter level={state.micLevel} active={state.phase === 'answer'} bars={16} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={repeatPrompt}
              className="min-h-[110px] rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 font-bold flex flex-col items-center justify-center gap-2"
            >
              <RotateCcw className="w-6 h-6" /> Powtórz
            </button>
            <button
              type="button"
              onClick={skip}
              className="min-h-[110px] rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 font-bold flex flex-col items-center justify-center gap-2"
            >
              <SkipForward className="w-6 h-6" /> Dalej
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => (state.phase === 'paused' ? resume() : pause('manual'))}
              className="min-h-[64px] rounded-2xl border border-slate-700 bg-slate-900/60 text-slate-200 text-sm font-bold flex items-center justify-center gap-2"
            >
              {state.phase === 'paused' ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              {state.phase === 'paused' ? 'Wznów' : 'Pauza'}
            </button>
            <button
              type="button"
              onClick={() => {
                stop();
                setHistoryTick(t => t + 1);
              }}
              className="min-h-[64px] rounded-2xl border border-rose-800 bg-rose-950/50 text-rose-200 text-sm font-bold flex items-center justify-center gap-2"
            >
              <Square className="w-4 h-4" /> Zakończ
            </button>
          </div>
        </main>
      )}

      {state.phase === 'finished' && summary && (
        <main className="flex-1 px-4 py-6 space-y-4">
          <div className="text-center space-y-1">
            <div className="text-lg font-extrabold">Sesja zakończona</div>
            <div className="text-sm text-slate-400">
              {summary.firstTryCorrect} z {summary.total} za pierwszym razem
              {summary.correctAfterRepeat ? ` · ${summary.correctAfterRepeat} po powtórce` : ''}
              {summary.missed ? ` · ${summary.missed} do powtórki` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void start(mode, mode === 'micro' ? 5 : 10)}
            className="w-full py-4 rounded-2xl bg-teal-500 text-slate-950 font-extrabold flex items-center justify-center gap-2"
          >
            <Volume2 className="w-5 h-5" /> Jeszcze raz
          </button>
          <button
            type="button"
            onClick={() => {
              setHistoryTick(t => t + 1);
              stop();
            }}
            className="w-full py-3 rounded-2xl border border-slate-700 text-slate-300 text-sm font-bold"
          >
            Wróć
          </button>
        </main>
      )}
    </div>
  );
};

export default DriveModeView;
