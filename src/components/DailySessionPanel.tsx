/**
 * Guided 12-minute daily session.
 *
 * Evidence: spaced practice has a medium-to-large effect (Kim 2022 meta) and
 * gains only appear after ~5-8 weeks of consistent use. The app had all the
 * pieces (SRS, Fast-Talk, free conversation) but left the learner to assemble
 * them; this runner enforces the sequence: review → automaticity → free speech.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, MessageSquare, Mic, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';

type Step = 'warmup' | 'fasttalk' | 'talk' | 'summary';

const STEP_ORDER: Step[] = ['warmup', 'fasttalk', 'talk', 'summary'];

interface DailySessionPanelProps {
  open: boolean;
  dueCount: number;
  targetMinutes?: number;
  onClose: () => void;
  onOpenReview: () => void;
  onStartFastTalk: () => void;
  onOpenConversation: () => void;
}

export const DailySessionPanel: React.FC<DailySessionPanelProps> = ({
  open,
  dueCount,
  targetMinutes = 12,
  onClose,
  onOpenReview,
  onStartFastTalk,
  onOpenConversation
}) => {
  const { t, lang } = useLanguage();
  const [step, setStep] = useState<Step>('warmup');
  const [startedAt, setStartedAt] = useState<number>(() => Date.now());
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!open) return;
    setStep('warmup');
    setStartedAt(Date.now());
    setNow(Date.now());
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  const elapsedMinutes = useMemo(
    () => Math.max(0, Math.round(((now - startedAt) / 60000) * 10) / 10),
    [now, startedAt]
  );
  const progress = Math.min(1, elapsedMinutes / targetMinutes);

  if (!open) return null;

  const isEn = lang === 'en';
  const stepIndex = STEP_ORDER.indexOf(step);

  const advance = (next: Step) => setStep(next);

  const labels: Record<Step, { title: string; hint: string; action: string; run: () => void }> = {
    warmup: {
      title: isEn ? '1 · Warm-up with due phrases' : '1 · Rozgrzewka: powtórki',
      hint: isEn
        ? `${dueCount} phrase(s) due today. Say each one out loud, then mark it.`
        : `${dueCount} fraz do powtórki. Powiedz każdą na głos i oznacz.`,
      action: isEn ? 'Open review' : 'Otwórz powtórki',
      run: onOpenReview
    },
    fasttalk: {
      title: isEn ? '2 · Fast-Talk: 5 quick cards' : '2 · Fast-Talk: 5 szybkich kart',
      hint: isEn
        ? 'Answer within 3-5 seconds. Automaticity comes from time pressure.'
        : 'Odpowiadaj w 3-5 sekund. Automatyzacja rodzi się z presji czasu.',
      action: isEn ? 'Start Fast-Talk' : 'Start Fast-Talk',
      run: onStartFastTalk
    },
    talk: {
      title: isEn ? '3 · Free conversation: 3 minutes' : '3 · Swobodna rozmowa: 3 minuty',
      hint: isEn
        ? 'Talk about anything. Corrections come after the turn, not during.'
        : 'Rozmawiaj o czymkolwiek. Korekty pojawiają się po turze, nie w trakcie.',
      action: isEn ? 'Open AI Buddy' : 'Otwórz AI Buddy',
      run: onOpenConversation
    },
    summary: {
      title: isEn ? 'Done' : 'Gotowe',
      hint: isEn
        ? 'Consistency beats length: 12 minutes, 4-5 times a week.'
        : 'Regularność bije długość: 12 minut, 4-5 razy w tygodniu.',
      action: isEn ? 'Finish' : 'Zakończ',
      run: onClose
    }
  };

  const current = labels[step];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        className="relative w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">{current.title}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {isEn ? 'Daily session' : 'Sesja dnia'} · {elapsedMinutes}/{targetMinutes} min
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label={isEn ? 'Close session' : 'Zamknij sesję'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-indigo-600 transition-all duration-300"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{current.hint}</p>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            {STEP_ORDER.slice(0, 3).map((s, i) => (
              <span
                key={s}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md ${
                  i <= stepIndex ? 'text-indigo-600 dark:text-indigo-300 font-semibold' : ''
                }`}
              >
                {i < stepIndex ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                {i + 1}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={current.run}
              className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {step === 'warmup' ? (
                <Mic className="w-3.5 h-3.5" />
              ) : step === 'talk' ? (
                <MessageSquare className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {current.action}
            </button>
            {step !== 'summary' ? (
              <button
                type="button"
                onClick={() => advance(STEP_ORDER[stepIndex + 1])}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                {isEn ? 'Next' : 'Dalej'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DailySessionPanel;
