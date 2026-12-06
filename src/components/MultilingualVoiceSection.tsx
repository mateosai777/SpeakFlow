/**
 * Settings → "Głosy wielojęzyczne: angielski i polski".
 *
 * Two independent pickers: the tutor speaks English with one voice and Polish
 * translations/explanations with another. Lists every system voice for the
 * language (natural/neural first), allows preview and a two-language test.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Mic2, RefreshCw, Volume2, Check } from 'lucide-react';
import {
  getVoicePreference,
  listVoiceOptions,
  setVoicePreference,
  type VoiceLanguage,
  type VoiceOption
} from '../utils/voicePrefs';
import type { UserPreferences } from '../types';
import { CLOUD_VOICES } from '../data/cloudVoices';
import { speakText } from '../services/aiService';

interface Props {
  preferences: UserPreferences;
}

const SAMPLES: Record<VoiceLanguage, string> = {
  en: 'Hi! Let us practise speaking English today.',
  pl: 'Dzień dobry! Dziś poćwiczymy mówienie po angielsku.'
};

export const MultilingualVoiceSection: React.FC<Props> = () => {
  const [version, setVersion] = useState(0);
  const [selection, setSelection] = useState<Record<VoiceLanguage, string>>({
    en: getVoicePreference('en'),
    pl: getVoicePreference('pl')
  });
  const [search, setSearch] = useState('');
  const [cloudStatus, setCloudStatus] = useState<{ state: 'idle' | 'checking' | 'ok' | 'error'; text?: string }>({ state: 'idle' });

  const refresh = useCallback(() => setVersion(v => v + 1), []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    const handler = () => refresh();
    synth.addEventListener?.('voiceschanged', handler);
    // Chrome populates voices asynchronously after the first call.
    synth.getVoices();
    const timer = setTimeout(refresh, 600);
    return () => {
      synth.removeEventListener?.('voiceschanged', handler);
      clearTimeout(timer);
    };
  }, [refresh]);

  const options = useMemo(
    () =>
      ({
        en: listVoiceOptions('en'),
        pl: listVoiceOptions('pl')
      }) as Record<VoiceLanguage, VoiceOption[]>,
    // version changes when the browser finally reports its voices
    [version]
  );

  const filtered = (lang: VoiceLanguage) => {
    const term = search.trim().toLowerCase();
    if (!term) return options[lang];
    return options[lang].filter(
      voice => voice.name.toLowerCase().includes(term) || voice.lang.toLowerCase().includes(term)
    );
  };

  const speak = (lang: VoiceLanguage, uri: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(SAMPLES[lang]);
    utterance.lang = lang === 'pl' ? 'pl-PL' : 'en-US';
    utterance.rate = lang === 'pl' ? 0.92 : 0.95;
    const voice = synth.getVoices().find(v => v.voiceURI === uri);
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  };

  const testBoth = () => {
    speak('en', selection.en);
    setTimeout(() => speak('pl', selection.pl), 2600);
  };

  const pick = (lang: VoiceLanguage, uri: string) => {
    setSelection(prev => ({ ...prev, [lang]: uri }));
    setVoicePreference(lang, uri);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Głosy wielojęzyczne: angielski i polski
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Osobny głos dla lektora angielskiego i osobny dla polskich tłumaczeń. „Auto" wybiera najlepszy
            dostępny na urządzeniu.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] tabular-nums text-slate-500">
            EN: {options.en.length} · PL: {options.pl.length}
          </span>
          <button
            type="button"
            onClick={refresh}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" /> Odśwież
          </button>
        </div>
      </div>

      <input
        type="text"
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder="Filtruj głosy (np. Zofia, Google, en-GB)…"
        className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs outline-none focus:border-indigo-600"
      />

      {(['en', 'pl'] as const).map(lang => {
        const list = filtered(lang);
        const chosen = options[lang].find(v => v.voiceURI === selection[lang]);
        return (
          <div
            key={lang}
            className="p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Mic2 className="w-3.5 h-3.5" />
                {lang === 'en' ? 'Głos angielski (lektor AI)' : 'Głos polski (tłumaczenia, tutor)'}
              </label>
              {chosen && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                  <Check className="w-3 h-3" /> {chosen.name}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selection[lang]}
                onChange={e => pick(lang, e.target.value)}
                className="flex-1 min-w-[180px] px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-600"
              >
                <option value="">Auto — najlepszy dostępny ({options[lang].length})</option>
                {list.map(option => (
                  <option key={option.voiceURI} value={option.voiceURI}>
                    {option.name} ({option.lang}){option.isNatural ? ' · natural' : ''}
                    {option.localService ? '' : ' · online'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => speak(lang, selection[lang])}
                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" /> Odsłuchaj
              </button>
              {selection[lang] && (
                <button
                  type="button"
                  onClick={() => pick(lang, '')}
                  className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Auto
                </button>
              )}
            </div>

            {list.length === 0 && (
              <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-relaxed">
                {lang === 'pl'
                  ? 'Brak polskich głosów w systemie. Android: Ustawienia → Język → Syntezator mowy → zainstaluj dane głosowe (polski). Windows: Ustawienia → Czas i język → Mowa → Dodaj głosy.'
                  : 'Brak angielskiego głosu — polski lektor przeczyta angielskie zwroty niezrozumiale. Zainstaluj pakiet EN albo wybierz „Głosy chmurowe Gemini" powyżej (wymaga klucza).'}
              </p>
            )}
          </div>
        );
      })}

      <div className="p-3 rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
            Głosy chmurowe Gemini (naturalne, takie same na każdym urządzeniu)
          </div>
          <span className="text-[10px] text-slate-500">
            {typeof localStorage !== 'undefined' && localStorage.getItem('fluent_buddy_api_key')
              ? 'klucz Gemini: jest'
              : 'wymaga klucza Gemini'}
          </span>
        </div>

        {(['en', 'pl'] as const).map(lang => (
          <div key={`cloud-${lang}`} className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 w-28">
              {lang === 'en' ? 'EN chmurowy' : 'PL chmurowy'}
            </label>
            <select
              value={selection[lang].startsWith('gemini:') ? selection[lang] : ''}
              onChange={e => pick(lang, e.target.value)}
              className="flex-1 min-w-[170px] px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs outline-none focus:border-indigo-600"
            >
              <option value="">Systemowy (jak wyżej)</option>
              {CLOUD_VOICES.map(voice => (
                <option key={voice.id} value={`gemini:${voice.id}`}>
                  {voice.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                speakText(
                  SAMPLES[lang],
                  'american',
                  lang === 'pl' ? 0.92 : 0.95,
                  selection[lang].startsWith('gemini:') ? selection[lang] : ''
                )
              }
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
            >
              Odsłuchaj
            </button>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={async () => {
              const key = (typeof localStorage !== 'undefined' && localStorage.getItem('fluent_buddy_api_key')) || '';
              if (!key) {
                setCloudStatus({ state: 'error', text: 'Brak klucza Gemini — dodaj go w sekcji „Gemini API" powyżej.' });
                return;
              }
              setCloudStatus({ state: 'checking' });
              try {
                const response = await fetch('/api/tts', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ text: 'Test', voice: 'Kore', apiKey: key })
                });
                const data = await response.json().catch(() => ({}));
                if (response.ok && data?.audioBase64) {
                  const timing = data?.cached ? 'cache' : `${data?.ms ?? '?'} ms`;
                  setCloudStatus({ state: 'ok', text: `Głosy chmurowe działają (${timing}).` });
                } else {
                  const raw = String(data?.message || data?.error || `Błąd ${response.status}`);
                  // The upstream body is JSON; show only the human sentence.
                  const pretty = raw.match(/"message"\s*:\s*"([^"]{5,200})"/)?.[1]
                    || raw.replace(/^HTTP_\d+:\s*/, '').slice(0, 200);
                  setCloudStatus({ state: 'error', text: pretty });
                }
              } catch (error) {
                setCloudStatus({ state: 'error', text: String((error as any)?.message || 'Brak połączenia z serwerem.') });
              }
            }}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-semibold cursor-pointer"
          >
            Sprawdź dostępność
          </button>
          {cloudStatus.state !== 'idle' && (
            <span
              className={`text-[10px] leading-relaxed ${
                cloudStatus.state === 'ok'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : cloudStatus.state === 'error'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-500'
              }`}
            >
              {cloudStatus.state === 'checking' ? 'Sprawdzam…' : cloudStatus.text}
            </span>
          )}
        </div>

        <p className="text-[10px] text-slate-500 leading-relaxed">
          Głosy chmurowe są stałe jakościowo (Gemini TTS), ale zużywają klucz API. Bez klucza aplikacja
          wraca do głosu systemowego.
        </p>
      </div>

      <button
        type="button"
        onClick={testBoth}
        className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
      >
        Przetestuj oba głosy (EN → PL)
      </button>

      <p className="text-[10px] text-slate-400 leading-relaxed">
        Wybór zapisuje się od razu i obowiązuje w całej aplikacji: AI Buddy, Zwroty, Fast-Talk i Audio Coach.
      </p>
    </div>
  );
};

export default MultilingualVoiceSection;
