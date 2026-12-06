/**
 * Settings → "AI Buddy: osobowości, korekta i poziom CEFR".
 *
 * Every prompt the tutor receives is editable here: the six personalities, the
 * four correction modes, the three examiner styles, and a CEFR note + custom
 * word pack per level. Defaults come from services/teachers.ts; edits are stored
 * locally and merged when the system prompt is built.
 */

import React, { useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import type { AIPersonality, CorrectionIntensity, EnglishLevel, ExaminerLevel, UserPreferences } from '../types';
import {
  CORRECTION_INSTRUCTIONS,
  EXAMINER_MODIFIERS,
  PERSONALITY_PROMPTS
} from '../services/teachers';
import { getPromptOverrides, normalizeWordList, patchPromptOverrides } from '../utils/promptOverrides';

interface Props {
  preferences: UserPreferences;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
}

const PERSONALITY_LABELS: Record<AIPersonality, string> = {
  friendly: 'Alex — przyjazny rozmówca',
  native: 'Sarah — native speaker',
  patient: 'David — cierpliwy nauczyciel',
  business: 'Victoria — coach biznesowy',
  travel: 'Liam — towarzysz podróży',
  funny: 'Max — dowcipny kumpel'
};

const CORRECTION_LABELS: Record<CorrectionIntensity, string> = {
  off: 'Wyłączona',
  gentle: 'Łagodna',
  balanced: 'Zrównoważona',
  strict: 'Surowa'
};

const EXAMINER_LABELS: Record<ExaminerLevel, string> = {
  low: 'Łagodny (Low)',
  medium: 'Standardowy (Medium)',
  high: 'Surowy egzaminator (High)'
};

const LEVELS: EnglishLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

const field =
  'w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] leading-relaxed outline-none focus:border-indigo-600';

export const BuddyPromptEditor: React.FC<Props> = ({ preferences, onUpdatePreferences }) => {
  const [overrides, setOverrides] = useState(() => getPromptOverrides());
  const [savedFlash, setSavedFlash] = useState(false);

  const flashSaved = () => {
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1400);
  };

  const save = (patch: Parameters<typeof patchPromptOverrides>[0]) => {
    const next = patchPromptOverrides(patch);
    setOverrides(next);
    flashSaved();
  };

  const value = (group: keyof typeof overrides, key: string, fallback: string) =>
    (overrides[group] as Record<string, string>)[key] ?? fallback;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-3 space-y-1">
        <label className="block text-xs font-bold text-slate-800 dark:text-slate-100">
          Osobowość używana w AI Buddy
        </label>
        <select
          value={preferences.personality}
          onChange={e => onUpdatePreferences({ personality: e.target.value as AIPersonality })}
          className={field}
        >
          {(Object.keys(PERSONALITY_PROMPTS) as AIPersonality[]).map(personality => (
            <option key={personality} value={personality}>
              {PERSONALITY_LABELS[personality]}
            </option>
          ))}
        </select>
        <p className="text-[10px] text-slate-500">
          Ten wybór obowiązuje w rozmowie z AI Buddy. Prompt wybranej osobowości edytujesz niżej.
        </p>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Wszystkie prompty są edytowalne. Zmiany działają od następnej wiadomości — nie wymagają restartu.
      </p>

      <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
        <summary className="px-3 py-2.5 text-xs font-bold cursor-pointer">Osobowości (6)</summary>
        <div className="px-3 pb-3 space-y-2">
          {(Object.keys(PERSONALITY_PROMPTS) as AIPersonality[]).map(personality => (
            <div key={personality} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {PERSONALITY_LABELS[personality]}
                </label>
                {overrides.personality[personality] !== undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...overrides.personality };
                      delete next[personality];
                      save({ personality: next });
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Domyślny
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={value('personality', personality, PERSONALITY_PROMPTS[personality])}
                onChange={e =>
                  setOverrides(prev => ({
                    ...prev,
                    personality: { ...prev.personality, [personality]: e.target.value }
                  }))
                }
                onBlur={() => save({ personality: overrides.personality })}
                className={field}
              />
            </div>
          ))}
        </div>
      </details>

      <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
        <summary className="px-3 py-2.5 text-xs font-bold cursor-pointer">Tryb poprawiania błędów (4)</summary>
        <div className="px-3 pb-3 space-y-2">
          {(Object.keys(CORRECTION_INSTRUCTIONS) as CorrectionIntensity[]).map(mode => (
            <div key={mode} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {CORRECTION_LABELS[mode]}
                </label>
                {overrides.correction[mode] !== undefined && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...overrides.correction };
                      delete next[mode];
                      save({ correction: next });
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Domyślny
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={value('correction', mode, CORRECTION_INSTRUCTIONS[mode])}
                onChange={e =>
                  setOverrides(prev => ({
                    ...prev,
                    correction: { ...prev.correction, [mode]: e.target.value }
                  }))
                }
                onBlur={() => save({ correction: overrides.correction })}
                className={field}
              />
            </div>
          ))}
        </div>
      </details>

      <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
        <summary className="px-3 py-2.5 text-xs font-bold cursor-pointer">Styl egzaminatora (3)</summary>
        <div className="px-3 pb-3 space-y-2">
          {(Object.keys(EXAMINER_MODIFIERS) as ExaminerLevel[]).map(mode => (
            <div key={mode} className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {EXAMINER_LABELS[mode]}
              </label>
              <textarea
                rows={2}
                value={value('examiner', mode, EXAMINER_MODIFIERS[mode].promptModifier)}
                onChange={e =>
                  setOverrides(prev => ({
                    ...prev,
                    examiner: { ...prev.examiner, [mode]: e.target.value }
                  }))
                }
                onBlur={() => save({ examiner: overrides.examiner })}
                className={field}
              />
            </div>
          ))}
        </div>
      </details>

      <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 p-3 space-y-2">
        <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
          Poziom CEFR — jak jest określany
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
          Poziom wybierasz sam w profilu nauki (pole poniżej) — aplikacja używa go do filtrowania zwrotów
          (`matchesActivePhraseLevel`), trudności zdań i instrukcji dla tutora. Nie ma automatycznego testu
          poziomu; możesz go zmienić w każdej chwili, a prompty A1–C2 poniżej decydują, jak tutor mówi na
          każdym poziomie.
        </p>

        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Mój poziom
        </label>
        <select
          value={preferences.level}
          onChange={e => onUpdatePreferences({ level: e.target.value as EnglishLevel })}
          className={field}
        >
          {LEVELS.map(level => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>

        {LEVELS.map(level => (
          <div key={level} className="space-y-1 pt-1">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Prompt dla {level}
            </label>
            <textarea
              rows={2}
              placeholder={`Dodatkowe instrukcje dla ${level} (np. „używaj tylko czasu Present Simple, max 8 słów w zdaniu")`}
              value={overrides.cefr[level] || ''}
              onChange={e =>
                setOverrides(prev => ({ ...prev, cefr: { ...prev.cefr, [level]: e.target.value } }))
              }
              onBlur={() => save({ cefr: overrides.cefr })}
              className={field}
            />
            <input
              type="text"
              placeholder={`Słowa dla ${level}, oddzielone przecinkami (np. book, water, ticket)`}
              value={overrides.cefrWords[level] || ''}
              onChange={e =>
                setOverrides(prev => ({ ...prev, cefrWords: { ...prev.cefrWords, [level]: e.target.value } }))
              }
              onBlur={() => save({ cefrWords: overrides.cefrWords })}
              className={field}
            />
            {overrides.cefrWords[level] && (
              <p className="text-[10px] text-slate-400">
                Paczka słów ({normalizeWordList(overrides.cefrWords[level] || '').split(',').filter(Boolean).length}):
                tutor ma ich aktywnie używać i uczyć.
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2 text-[11px] text-emerald-600 dark:text-emerald-400 min-h-[18px]">
        {savedFlash ? (
          <>
            <Save className="w-3 h-3" /> Zapisano
          </>
        ) : (
          <span className="text-slate-400">Zmiany zapisują się automatycznie po opuszczeniu pola.</span>
        )}
      </div>
    </div>
  );
};

export default BuddyPromptEditor;
