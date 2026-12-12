import React, { useEffect, useState } from 'react';
import { Check, GraduationCap } from 'lucide-react';
import { LEARNING_MODES } from '../services/learningEngine';
import { loadLearningMode, saveLearningMode } from '../services/learningStorage';
import type { LearningMode } from '../types/learning';

/** Settings card: chooses the loop that "Trening 5 min" starts with. */
export const LearningModeCard: React.FC = () => {
  const [mode, setMode] = useState<LearningMode>(() => loadLearningMode());

  useEffect(() => {
    saveLearningMode(mode);
  }, [mode]);

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center shrink-0">
          <GraduationCap className="w-5 h-5" />
        </div>
        <div>
          <h3 className="font-semibold text-slate-900 dark:text-white">Tryb nauki (A/B/C/D)</h3>
          <p className="text-xs text-slate-500 mt-1">
            Wybierz pętlę, od której startuje „Trening 5 min". W środku sesji możesz ją zmienić jednym kliknięciem.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {LEARNING_MODES.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => setMode(item.id)}
            className={`text-left rounded-2xl border p-3 transition ${
              mode === item.id
                ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40'
                : 'border-slate-200 dark:border-slate-700 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">{item.label}</span>
              {mode === item.id && <Check className="w-4 h-4 text-indigo-600" />}
            </div>
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{item.description}</p>
          </button>
        ))}
      </div>

      <p className="text-[11px] text-slate-400">
        Domyślnie: A. Pętla korekty — najszybszy feedback: co było źle i jak ma być.
      </p>
    </div>
  );
};
