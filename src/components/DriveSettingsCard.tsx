import React, { useState } from 'react';
import { Car, Trash2 } from 'lucide-react';
import { clearDriveHistory, isDriveCardEnabled, loadDriveConfig, saveDriveConfig, setDriveCardEnabled } from '../services/driveStorage';
import { DEFAULT_DRIVE_CONFIG, type DriveConfig, type DriveMode } from '../types/drive';

const MODE_LABELS: Record<DriveMode, string> = {
  reaction: 'Reakcja (pytanie PL → odpowiedź EN)',
  shadow: 'Cień (powtarzanie za lektorem)',
  scenario: 'Scenariusz (jedna sytuacja)',
  sos: 'SOS / Podróż',
  micro: 'Mikro 90 s'
};

export const DriveSettingsCard: React.FC = () => {
  const [config, setConfig] = useState<DriveConfig>(() => loadDriveConfig());
  const [cardEnabled, setCardEnabled] = useState(() => isDriveCardEnabled());

  const update = (patch: Partial<DriveConfig>) => {
    setConfig(prev => {
      const next = { ...prev, ...patch };
      saveDriveConfig(next);
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed flex items-start gap-2">
        <Car className="w-4 h-4 shrink-0 mt-0.5" />
        Sesja jest w pełni głosowa: lektor pyta po polsku, Ty odpowiadasz po angielsku. Błędna odpowiedź
        oznacza wzorzec i maksymalnie dwie powtórki. Nie obsługuj telefonu w czasie jazdy.
      </p>

      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
        Domyślny tryb
        <select
          value={config.mode}
          onChange={e => update({ mode: e.target.value as DriveMode })}
          className="mt-1 w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
        >
          {(Object.keys(MODE_LABELS) as DriveMode[]).map(mode => (
            <option key={mode} value={mode}>
              {MODE_LABELS[mode]}
            </option>
          ))}
        </select>
      </label>

      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
        Okno odpowiedzi
        <select
          value={config.answerWindowMs}
          onChange={e => update({ answerWindowMs: Number(e.target.value) })}
          className="mt-1 w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
        >
          <option value={4000}>4 sekundy (szybkie tempo)</option>
          <option value={6000}>6 sekund (zalecane)</option>
          <option value={8000}>8 sekund (spokojnie)</option>
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Tempo lektora PL
          <input
            type="number"
            min={0.85}
            max={1.05}
            step={0.01}
            value={config.promptRate}
            onChange={e => update({ promptRate: Number(e.target.value) })}
            className="mt-1 w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs tabular-nums"
          />
        </label>
        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          Tempo wzorca EN
          <input
            type="number"
            min={0.85}
            max={1.0}
            step={0.01}
            value={config.modelRate}
            onChange={e => update({ modelRate: Number(e.target.value) })}
            className="mt-1 w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs tabular-nums"
          />
        </label>
      </div>

      {([
        ['voiceCommands', 'Komendy głosowe (dalej / powtórz / stop)'],
        ['noiseCalibration', 'Kalibracja szumu drogowego'],
        ['autoPauseOnCall', 'Auto-pauza podczas połączenia']
      ] as Array<[keyof DriveConfig, string]>).map(([key, label]) => (
        <label key={String(key)} className="flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-300">
          <span>{label}</span>
          <input
            type="checkbox"
            checked={Boolean(config[key])}
            onChange={e => update({ [key]: e.target.checked } as Partial<DriveConfig>)}
            className="w-4 h-4"
          />
        </label>
      ))}

      <label className="flex items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-300">
        <span>Pokaż kafelek „Tryb Samochodowy" na ekranie Start</span>
        <input
          type="checkbox"
          checked={cardEnabled}
          onChange={e => {
            setCardEnabled(e.target.checked);
            setDriveCardEnabled(e.target.checked);
          }}
          className="w-4 h-4"
        />
      </label>

      <button
        type="button"
        onClick={() => {
          if (confirm('Usunąć historię sesji samochodowych?')) clearDriveHistory();
        }}
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
      >
        <Trash2 className="w-3.5 h-3.5" /> Usuń historię przejazdów
      </button>

      <button
        type="button"
        onClick={() => {
          setConfig({ ...DEFAULT_DRIVE_CONFIG });
          saveDriveConfig({ ...DEFAULT_DRIVE_CONFIG });
        }}
        className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400"
      >
        Przywróć domyślne
      </button>
    </div>
  );
};

export default DriveSettingsCard;
