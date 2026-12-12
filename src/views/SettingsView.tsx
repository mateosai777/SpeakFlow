import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Key,
  Check,
  Globe,
  Volume2,
  RefreshCw,
  Loader2,
  GraduationCap,
  Cpu,
  AlertCircle,
  Sparkles,
  Play,
  Square,
  Search,
  Languages,
  Zap,
  ChevronDown
} from 'lucide-react';
import { UserPreferences, EnglishLevel, AccentType, ExaminerLevel, AIProvider } from '../types';
import type { BuddySettings, BuddyMemory } from '../types/buddy';
import BuddySettingsPanel from '../components/BuddySettings';
import { ALL_PHRASES } from '../data';
import {
  verifyApiKeyServer,
  verifyGroqKeyServer,
  fetchAvailableModels,
  fetchAvailableGroqModels,
  DEFAULT_MODEL_LIST,
  DEFAULT_GROQ_MODEL_LIST,
  speakText,
  stopSpeaking
} from '../services/aiService';
import { listVoiceOptions, getVoicePreference, setVoicePreference } from '../utils/voicePrefs';
import { MultilingualVoiceSection } from '../components/MultilingualVoiceSection';
import { BuddyPromptEditor } from '../components/BuddyPromptEditor';
import { DriveSettingsCard } from '../components/DriveSettingsCard';
import { LearningModeCard } from '../components/LearningModeCard';
import {
  SYSTEM_VOICE_PRESETS,
  classifySystemVoice,
  findPresetById,
  resolveVoiceForSpeech,
  type VoiceRegion,
  type VoiceGender
} from '../services/voiceCatalog';
import { EXAMINER_MODIFIERS, buildStandardSystemPrompt } from '../services/teachers';
import { useLanguage } from '../i18n/LanguageContext';
import {
  DEFAULT_EXAMINER_THRESHOLDS,
  getResolvedExaminerThresholds,
} from '../utils/storage';
import { StrictnessThresholdsEditor } from '../components/StrictnessThresholdsEditor';
import { AppearanceSettingsCard } from '../components/AppearanceSettingsCard';
import { AndroidInstallCard } from '../components/AndroidInstallCard';
import { AppUpdateCard } from '../components/AppUpdateCard';
import { AppVersionBadge } from '../components/AppVersionBadge';

interface SettingsViewProps {
  preferences: UserPreferences;
  onUpdatePreferences: (prefs: Partial<UserPreferences>) => void;
  buddySettings: BuddySettings;
  onUpdateBuddySettings: (updates: Partial<BuddySettings>) => void;
  onResetBuddySettings: () => void;
  buddyMemory?: BuddyMemory;
  onClearBuddyMemory?: () => void;
  onAddInterest?: (interest: string) => void;
  onRemoveInterest?: (interest: string) => void;
  onExportBackup?: () => void;
  onImportBackup?: (file: File) => void;
  onSyncPhrases?: () => void;
}

const SETTINGS_COLLAPSED_KEY = 'fluent_buddy_settings_collapsed_v1';

/** Collapsible wrapper used by every Settings category. */
const SettingsSection: React.FC<{
  open: boolean;
  title: string;
  collapseLabel: string;
  expandLabel: string;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ open, title, collapseLabel, expandLabel, onToggle, children }) => (
  <section className="space-y-2.5">
    <div className="flex items-center justify-between gap-2 px-0.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer py-1"
      >
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'}`} />
        <span>{title}</span>
      </button>
      <button
        type="button"
        onClick={onToggle}
        className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer"
      >
        {open ? collapseLabel : expandLabel}
      </button>
    </div>
    {open ? children : null}
  </section>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  onUpdatePreferences,
  buddySettings,
  onUpdateBuddySettings,
  onResetBuddySettings,
  buddyMemory,
  onClearBuddyMemory,
  onAddInterest,
  onRemoveInterest,
  onExportBackup,
  onImportBackup,
  onSyncPhrases
}) => {
  const { t, lang, setLang } = useLanguage();

  // Collapse state for every Settings category (persisted across sessions)
  const [voiceOptions, setVoiceOptions] = useState(() => ({
    en: listVoiceOptions('en'),
    pl: listVoiceOptions('pl')
  }));
  const [voiceSelection, setVoiceSelection] = useState(() => ({
    en: getVoicePreference('en'),
    pl: getVoicePreference('pl')
  }));

  React.useEffect(() => {
    const refresh = () =>
      setVoiceOptions({ en: listVoiceOptions('en'), pl: listVoiceOptions('pl') });
    refresh();
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    synth?.addEventListener?.('voiceschanged', refresh);
    return () => synth?.removeEventListener?.('voiceschanged', refresh);
  }, []);

  const previewVoice = (voiceURI: string, text: string, lang: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = window.speechSynthesis.getVoices().find(v => v.voiceURI === voiceURI);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || lang;
    utterance.rate = 0.95;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(SETTINGS_COLLAPSED_KEY) || '{}');
    } catch {
      return {};
    }
  });

  const toggleSection = useCallback((key: string) => {
    setCollapsedSections(prev => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(SETTINGS_COLLAPSED_KEY, JSON.stringify(next));
      } catch {
        // ignore quota / private mode
      }
      return next;
    });
  }, []);
  const [apiKeyInput, setApiKeyInput] = useState(preferences.apiKey);
  const lastVerifiedKeyRef = useRef((preferences.apiKey || '').trim().replace(/^["']|["']$/g, ''));
  const [savedKey, setSavedKey] = useState(false);
  const [resetPhrasesMsg, setResetPhrasesMsg] = useState(false);
  const [verifyingKey, setVerifyingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<'idle' | 'success' | 'error'>(
    (preferences.apiKey || '').trim() ? 'success' : 'idle'
  );
  const [keyErrorMsg, setKeyErrorMsg] = useState('');

  // Groq LPU API Key & Models State
  const [groqKeyInput, setGroqKeyInput] = useState(preferences.groqApiKey || '');
  const lastVerifiedGroqKeyRef = useRef(
    (preferences.groqApiKey || '').trim().replace(/^["']|["']$/g, '')
  );
  const [savedGroqKey, setSavedGroqKey] = useState(false);
  const [verifyingGroqKey, setVerifyingGroqKey] = useState(false);
  const [groqKeyStatus, setGroqKeyStatus] = useState<'idle' | 'success' | 'error'>(
    (preferences.groqApiKey || '').trim() ? 'success' : 'idle'
  );
  const [groqKeyErrorMsg, setGroqKeyErrorMsg] = useState('');
  const [availableGroqModels, setAvailableGroqModels] = useState<string[]>(DEFAULT_GROQ_MODEL_LIST);
  const [refreshingGroqModels, setRefreshingGroqModels] = useState(false);
  const [groqModelsRefreshedMsg, setGroqModelsRefreshedMsg] = useState('');

  const [allSystemVoices, setAllSystemVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceRegionFilter, setVoiceRegionFilter] = useState<'ALL_EN' | VoiceRegion | 'ALL_LANGS'>('ALL_EN');
  const [voiceGenderFilter, setVoiceGenderFilter] = useState<'all' | VoiceGender | 'hd'>('all');
  const [voiceSearch, setVoiceSearch] = useState('');
  const [voicesRefreshedNote, setVoicesRefreshedNote] = useState(false);

  // Gemini Models State
  const [availableModels, setAvailableModels] = useState<string[]>(DEFAULT_MODEL_LIST);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [modelsRefreshedMsg, setModelsRefreshedMsg] = useState('');

  const loadSystemVoices = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loaded = window.speechSynthesis.getVoices();
    if (loaded.length > 0) {
      setAllSystemVoices(loaded);
    }
  }, []);

  useEffect(() => {
    loadSystemVoices();
    // Some mobile browsers populate getVoices() asynchronously after a short delay
    const retry1 = setTimeout(loadSystemVoices, 300);
    const retry2 = setTimeout(loadSystemVoices, 1200);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadSystemVoices;
    }
    return () => {
      clearTimeout(retry1);
      clearTimeout(retry2);
    };
  }, [loadSystemVoices]);

  const classifiedVoices = useMemo(
    () =>
      allSystemVoices
        .map(classifySystemVoice)
        .sort((a, b) => {
          if (a.isEnglish !== b.isEnglish) return a.isEnglish ? -1 : 1;
          if (a.isNaturalHD !== b.isNaturalHD) return a.isNaturalHD ? -1 : 1;
          return a.voice.name.localeCompare(b.voice.name);
        }),
    [allSystemVoices]
  );

  const englishVoicesCount = useMemo(
    () => classifiedVoices.filter(v => v.isEnglish).length,
    [classifiedVoices]
  );

  const filteredSystemVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return classifiedVoices.filter(item => {
      if (voiceRegionFilter === 'ALL_EN' && !item.isEnglish) return false;
      if (
        voiceRegionFilter !== 'ALL_EN' &&
        voiceRegionFilter !== 'ALL_LANGS' &&
        item.region !== voiceRegionFilter
      ) {
        return false;
      }
      if (voiceGenderFilter === 'hd' && !item.isNaturalHD) return false;
      if (
        (voiceGenderFilter === 'female' || voiceGenderFilter === 'male') &&
        item.gender !== voiceGenderFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${item.voice.name} ${item.voice.lang} ${item.regionLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classifiedVoices, voiceRegionFilter, voiceGenderFilter, voiceSearch]);

  const activePreset = useMemo(
    () => findPresetById(preferences.selectedVoiceURI || ''),
    [preferences.selectedVoiceURI]
  );

  // Gracefully reset legacy gemini:* voice selection back to Auto
  useEffect(() => {
    if (preferences.selectedVoiceURI?.startsWith('gemini:')) {
      onUpdatePreferences({ selectedVoiceURI: '' });
    }
  }, [preferences.selectedVoiceURI, onUpdatePreferences]);

  const activeResolvedVoice = useMemo(
    () =>
      resolveVoiceForSpeech(
        allSystemVoices,
        preferences.selectedVoiceURI?.startsWith('gemini:') ? '' : preferences.selectedVoiceURI || '',
        preferences.accent
      ),
    [allSystemVoices, preferences.selectedVoiceURI, preferences.accent]
  );

  // Live debounced API key verification ONLY when user modifies the key input
  useEffect(() => {
    const trimmed = apiKeyInput.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) {
      setKeyStatus('idle');
      setKeyErrorMsg('');
      return;
    }

    // Do not fire redundant /api/verify-key requests on initial Settings tab mount
    if (trimmed === lastVerifiedKeyRef.current) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setVerifyingKey(true);
      try {
        const result = await verifyApiKeyServer(trimmed, preferences.primaryModel);
        if (cancelled) return;
        if (result.valid) {
          lastVerifiedKeyRef.current = trimmed;
          setKeyStatus('success');
          setKeyErrorMsg(result.warning || '');
          onUpdatePreferences({ apiKey: trimmed });
          localStorage.setItem('fluent_buddy_api_key', trimmed);
          if (result.models && result.models.length > 0) {
            setAvailableModels(result.models);
          }
        } else {
          setKeyStatus('error');
          setKeyErrorMsg(
            result.error || 'Nieprawidłowy klucz API lub brak dostępu do wybranego modelu Gemini.'
          );
        }
      } catch (err: any) {
        if (cancelled) return;
        setKeyStatus('error');
        setKeyErrorMsg(err.message || 'Błędny klucz API.');
      } finally {
        if (!cancelled) {
          setVerifyingKey(false);
        }
      }
    }, 650);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [apiKeyInput]);

  // Live debounced Groq API key verification ONLY when user modifies the Groq key input
  useEffect(() => {
    const trimmed = groqKeyInput.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) {
      setGroqKeyStatus('idle');
      setGroqKeyErrorMsg('');
      return;
    }

    if (trimmed === lastVerifiedGroqKeyRef.current) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setVerifyingGroqKey(true);
      try {
        const result = await verifyGroqKeyServer(trimmed, preferences.groqModel);
        if (cancelled) return;
        if (result.valid) {
          lastVerifiedGroqKeyRef.current = trimmed;
          setGroqKeyStatus('success');
          setGroqKeyErrorMsg(result.warning || '');
          onUpdatePreferences({ groqApiKey: trimmed });
          localStorage.setItem('fluent_buddy_groq_api_key', trimmed);
          if (result.models && result.models.length > 0) {
            setAvailableGroqModels(result.models);
          }
        } else {
          setGroqKeyStatus('error');
          setGroqKeyErrorMsg(result.error || 'Nieprawidłowy klucz Groq API (powinien zaczynać się od gsk_).');
        }
      } catch (err: any) {
        if (cancelled) return;
        setGroqKeyStatus('error');
        setGroqKeyErrorMsg(err.message || 'Błędny klucz Groq API.');
      } finally {
        if (!cancelled) {
          setVerifyingGroqKey(false);
        }
      }
    }, 650);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [groqKeyInput]);

  const handleSaveGroqKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = groqKeyInput.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) {
      lastVerifiedGroqKeyRef.current = '';
      onUpdatePreferences({ groqApiKey: '' });
      localStorage.removeItem('fluent_buddy_groq_api_key');
      setGroqKeyStatus('idle');
      return;
    }

    setVerifyingGroqKey(true);
    setGroqKeyStatus('idle');
    try {
      const result = await verifyGroqKeyServer(trimmed, preferences.groqModel);
      if (result.valid) {
        lastVerifiedGroqKeyRef.current = trimmed;
        onUpdatePreferences({ groqApiKey: trimmed });
        localStorage.setItem('fluent_buddy_groq_api_key', trimmed);
        setGroqKeyStatus('success');
        setGroqKeyErrorMsg(result.warning || '');
        if (result.models && result.models.length > 0) {
          setAvailableGroqModels(result.models);
        }
        setSavedGroqKey(true);
        setTimeout(() => setSavedGroqKey(false), 2500);
      } else {
        setGroqKeyStatus('error');
        setGroqKeyErrorMsg(result.error || 'Nieprawidłowy klucz Groq API.');
      }
    } catch (err: any) {
      setGroqKeyStatus('error');
      setGroqKeyErrorMsg(err.message || 'Błędny klucz Groq API.');
    } finally {
      setVerifyingGroqKey(false);
    }
  };

  const handleRefreshGroqModels = async () => {
    setRefreshingGroqModels(true);
    setGroqModelsRefreshedMsg('');
    try {
      const models = await fetchAvailableGroqModels(groqKeyInput.trim() || preferences.groqApiKey);
      setAvailableGroqModels(models);
      setGroqModelsRefreshedMsg(`Odświeżono! Modeli Groq: ${models.length}`);
      setTimeout(() => setGroqModelsRefreshedMsg(''), 3500);
    } finally {
      setRefreshingGroqModels(false);
    }
  };

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) {
      lastVerifiedKeyRef.current = '';
      onUpdatePreferences({ apiKey: '' });
      localStorage.removeItem('fluent_buddy_api_key');
      setKeyStatus('idle');
      return;
    }

    setVerifyingKey(true);
    setKeyStatus('idle');

    try {
      const result = await verifyApiKeyServer(trimmed, preferences.primaryModel);

      if (result.valid) {
        lastVerifiedKeyRef.current = trimmed;
        onUpdatePreferences({ apiKey: trimmed });
        localStorage.setItem('fluent_buddy_api_key', trimmed);
        setKeyStatus('success');
        setKeyErrorMsg(result.warning || '');
        if (result.models && result.models.length > 0) {
          setAvailableModels(result.models);
        }
        setSavedKey(true);
        setTimeout(() => setSavedKey(false), 2500);
      } else {
        setKeyStatus('error');
        setKeyErrorMsg(result.error || 'Nieprawidłowy klucz API lub błąd serwera.');
      }
    } catch (err: any) {
      console.error('API Key verification error:', err);
      setKeyStatus('error');
      setKeyErrorMsg(err.message || 'Błędny klucz API lub błąd połączenia.');
    } finally {
      setVerifyingKey(false);
    }
  };

  const handleRefreshModels = async () => {
    setRefreshingModels(true);
    setModelsRefreshedMsg('');
    try {
      const models = await fetchAvailableModels(apiKeyInput.trim() || preferences.apiKey);
      setAvailableModels(models);
      setModelsRefreshedMsg(`Odświeżono! Dostępnych modeli: ${models.length}`);
      setTimeout(() => setModelsRefreshedMsg(''), 3500);
    } finally {
      setRefreshingModels(false);
    }
  };

  const handleResetPhrases = () => {
    if (onSyncPhrases) {
      onSyncPhrases();
    } else {
      localStorage.setItem('fluent_buddy_phrases', JSON.stringify(ALL_PHRASES));
    }
    setResetPhrasesMsg(true);
    setTimeout(() => setResetPhrasesMsg(false), 3000);
  };

  const handleTestVoice = () => {
    const sample =
      activePreset?.sampleText ||
      'Hello! I am your AI English speaking coach. How are you enjoying our conversation today?';
    speakText(
      sample,
      preferences.accent,
      preferences.speechRate || 0.95,
      preferences.selectedVoiceURI,
      preferences.speechPitch ?? 1.0
    );
  };

  const handleSelectPreset = (presetId: string, previewNow: boolean = false) => {
    const preset = findPresetById(presetId);
    if (!preset) return;
    onUpdatePreferences({
      selectedVoiceURI: preset.id,
      speechPitch: preset.defaultPitch,
      speechRate: preset.defaultRate,
      accent: preset.accent
    });
    if (previewNow) {
      speakText(preset.sampleText, preset.accent, preset.defaultRate, preset.id, preset.defaultPitch);
    }
  };

  const handlePreviewPreset = (e: React.MouseEvent, presetId: string) => {
    e.stopPropagation();
    const preset = findPresetById(presetId);
    if (!preset) return;
    speakText(preset.sampleText, preset.accent, preset.defaultRate, preset.id, preset.defaultPitch);
  };

  const handlePreviewSystemVoice = (e: React.MouseEvent, voice: SpeechSynthesisVoice) => {
    e.stopPropagation();
    speakText(
      `Hi! This is ${voice.name.split(' ')[0]} speaking. Ready to practice English together?`,
      preferences.accent,
      preferences.speechRate || 0.95,
      voice.voiceURI,
      preferences.speechPitch ?? 1.0
    );
  };

  const handleRefreshSystemVoices = () => {
    loadSystemVoices();
    setVoicesRefreshedNote(true);
    setTimeout(() => setVoicesRefreshedNote(false), 2000);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 pb-24 space-y-6">
      <div className="space-y-1">
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white">{t('settings.title')}</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {t('settings.subtitle')}
        </p>
        <AppVersionBadge label={t('settings.versionLabel')} />
      </div>

      {/* Interface Language (PL / EN) Card */}
      <SettingsSection open={!collapsedSections['lang']} title={t('settings.section.lang')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('lang')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Languages className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {t('settings.uiLangTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('settings.uiLangDesc')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl self-start sm:self-center shrink-0">
          <button
            type="button"
            onClick={() => setLang('pl')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              lang === 'pl'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t('settings.langPl')}
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              lang === 'en'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t('settings.langEn')}
          </button>
        </div>
      </div>
      </SettingsSection>

      {/* 1-Click App Update & GitHub OTA Sync Tile */}
      <SettingsSection open={!collapsedSections['update']} title={t('settings.section.update')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('update')}>
      <AppUpdateCard />
      </SettingsSection>

      {/* Android Installation & APK Pack Tile */}
      <SettingsSection open={!collapsedSections['android']} title={t('settings.section.android')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('android')}>
      <AndroidInstallCard />
      </SettingsSection>

      {/* Appearance, Theme Skins, Fonts, Buttons, Colors & Module Visibility Tile */}
      <SettingsSection open={!collapsedSections['appearance']} title={t('settings.section.appearance')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('appearance')}>
      <AppearanceSettingsCard
        preferences={preferences}
        onUpdatePreferences={onUpdatePreferences}
      />
      </SettingsSection>

      {/* Buddy Settings Panel (CEFR, Correction Mode, Gentle Word Recovery, Memory, Language Analysis) */}
      <SettingsSection open={!collapsedSections['buddy']} title={t('settings.section.buddy')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('buddy')}>
      <BuddySettingsPanel
        settings={buddySettings}
        onChange={onUpdateBuddySettings}
        onReset={onResetBuddySettings}
        memory={buddyMemory}
        onClearMemory={onClearBuddyMemory}
        onAddInterest={onAddInterest}
        onRemoveInterest={onRemoveInterest}
        onExportBackup={onExportBackup}
        onImportBackup={onImportBackup}
      />
      </SettingsSection>

      {/* Pillar 1: Groq LPU "Voice Turbo" & Hybrid Gemini <-> Groq Failover Engine */}
      <SettingsSection
        open={!collapsedSections['prompts']}
        title="AI Buddy: osobowości, korekta i CEFR"
        collapseLabel={t('settings.collapse')}
        expandLabel={t('settings.expand')}
        onToggle={() => toggleSection('prompts')}
      >
        <BuddyPromptEditor preferences={preferences} onUpdatePreferences={onUpdatePreferences} />
      </SettingsSection>

      <SettingsSection open={!collapsedSections['groq']} title={t('settings.section.groq')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('groq')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Silnik Rozmowy Voice: Groq LPU Turbo & Hybryda Gemini
              </h3>
              <p className="text-xs text-slate-500">
                Wklej darmowy klucz Groq API (console.groq.com), aby odblokować ultraszybkie rozpoznawanie mowy Whisper-Large-v3-Turbo (&lt;250 ms) i odpowiedzi głosowe Llama 3.3 70B (~500 tokenów/s) bez błędów 429 Quota.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshGroqModels}
            disabled={refreshingGroqModels}
            className="px-4 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 hover:bg-amber-100 text-xs font-semibold flex items-center gap-1.5 transition-colors self-start sm:self-center shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingGroqModels ? 'animate-spin' : ''}`} />
            <span>{refreshingGroqModels ? 'Odświeżanie...' : 'Odśwież modele Groq'}</span>
          </button>
        </div>

        {/* AI Provider Selector: Auto Hybrid / Groq LPU / Google Gemini */}
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
            Aktywny Silnik Rozmowy i Transkrypcji Głosowej (AI Provider)
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(
              [
                {
                  id: 'auto' as AIProvider,
                  title: '🔄 Auto Hybrid (Zalecany)',
                  sub: 'Groq LPU Turbo (gdy podano klucz) + automatyczny failover do Gemini'
                },
                {
                  id: 'groq' as AIProvider,
                  title: '⚡ Groq LPU (Voice Turbo)',
                  sub: 'Whisper-v3-Turbo STT + Llama 3.3 70B (ultraniska latencja <0.4s)'
                },
                {
                  id: 'gemini' as AIProvider,
                  title: '✨ Google Gemini',
                  sub: 'Gemini Primary + Fallback (+ zapasowy failover do Groq przy 429)'
                }
              ]
            ).map(opt => {
              const isSelected = (preferences.aiProvider || 'auto') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdatePreferences({ aiProvider: opt.id })}
                  className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                  }`}
                >
                  <div className="text-xs font-bold">{opt.title}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-snug">
                    {opt.sub}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Groq API Key Form */}
        <form onSubmit={handleSaveGroqKey} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-500 block">
              Darmowy Klucz Groq API (gsk_... — weryfikacja na żywo)
            </label>
            <div className="relative">
              <input
                type="password"
                value={groqKeyInput}
                onChange={e => setGroqKeyInput(e.target.value)}
                placeholder="Wklej swój darmowy klucz gsk_..."
                className={`w-full px-4 py-3.5 rounded-xl text-sm outline-none font-mono border-2 transition-all ${
                  groqKeyStatus === 'success'
                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 ring-4 ring-emerald-500/15'
                    : groqKeyStatus === 'error'
                    ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 ring-4 ring-rose-500/15'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:border-indigo-600'
                }`}
              />
              {verifyingGroqKey && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                </div>
              )}
            </div>

            {groqKeyStatus === 'success' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-2 animate-in fade-in">
                <Check className="w-4 h-4 shrink-0" />
                <span>
                  Klucz Groq API zweryfikowany! Aktywny silnik STT: whisper-large-v3-turbo + LPU Chat.
                </span>
              </div>
            )}
            {groqKeyStatus === 'error' && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2 animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Błędny klucz Groq API: {groqKeyErrorMsg}</span>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                <Cpu className="w-4 h-4 text-amber-600" />
                <span>Model konwersacyjny Groq LPU & Transkrypcja Głosowa</span>
              </div>
              {groqModelsRefreshedMsg && (
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  {groqModelsRefreshedMsg}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1.5">
                  Model czatu Groq LPU (Chat Model)
                </label>
                <select
                  value={preferences.groqModel || 'openai/gpt-oss-120b'}
                  onChange={e => onUpdatePreferences({ groqModel: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600 font-mono"
                >
                  {availableGroqModels.map(modelId => (
                    <option key={modelId} value={modelId}>
                      {modelId}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1.5">
                  Model rozpoznawania mowy Groq STT (EN + PL)
                </label>
                <div className="w-full px-4 py-3 bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-700 dark:text-slate-200 font-mono flex items-center justify-between">
                  <span>whisper-large-v3-turbo</span>
                  <span className="text-[10px] font-sans font-bold text-emerald-600 dark:text-emerald-400">
                    AUTO (&lt;250ms)
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-[11px] text-slate-400">
              Klucz Groq jest zapisywany wyłącznie w Twojej przeglądarce (pomijany w eksporcie JSON).
            </span>
            <button
              type="submit"
              disabled={verifyingGroqKey}
              className={`px-5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer ${
                savedGroqKey
                  ? 'bg-emerald-500 text-white'
                  : 'bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white shadow-sm'
              }`}
            >
              {verifyingGroqKey ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Weryfikacja...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{savedGroqKey ? 'Zapisano klucz Groq!' : 'Zapisz klucz Groq'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
      </SettingsSection>

      {/* API Key BYOK + Gemini Primary & Fallback Model Selector Card */}
      <SettingsSection open={!collapsedSections['gemini']} title={t('settings.section.gemini')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('gemini')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center">
              <Key className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Klucz Google Gemini API & Wybór Modeli
              </h3>
              <p className="text-xs text-slate-500">
                Wpisz klucz API — pole podświetli się na zielono, gdy klucz jest poprawny, lub na czerwono, gdy jest błędny.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRefreshModels}
            disabled={refreshingModels}
            className="px-4 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 text-xs font-semibold flex items-center gap-1.5 transition-colors self-start sm:self-center shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingModels ? 'animate-spin' : ''}`} />
            <span>{refreshingModels ? 'Odświeżanie...' : 'Odśwież listę dostępnych modeli'}</span>
          </button>
        </div>

        <form onSubmit={handleSaveKey} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-500 block">
              Klucz API Gemini (weryfikacja na żywo podczas wpisywania)
            </label>
            <div className="relative">
              <input
                type="password"
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
                placeholder="Wklej swój klucz AIzaSy..."
                className={`w-full px-4 py-3.5 rounded-xl text-sm outline-none font-mono border-2 transition-all ${
                  keyStatus === 'success'
                    ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 ring-4 ring-emerald-500/15'
                    : keyStatus === 'error'
                    ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 ring-4 ring-rose-500/15'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:border-indigo-600'
                }`}
              />
              {verifyingKey && (
                <div className="absolute right-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                </div>
              )}
            </div>

            {/* Live Green / Red Verification Status Banner */}
            {keyStatus === 'success' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-2 animate-in fade-in">
                <Check className="w-4 h-4 shrink-0" />
                <span>Weryfikacja poprawna! Klucz API pasuje i działa prawidłowo.</span>
              </div>
            )}
            {keyStatus === 'error' && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2 animate-in fade-in">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Błędny klucz API: {keyErrorMsg}</span>
              </div>
            )}
          </div>

          {/* Primary & Fallback Gemini Model Selectors */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                <Cpu className="w-4 h-4 text-indigo-600" />
                <span>Konfiguracja Modeli Gemini (Podstawowy + Zapasowy)</span>
              </div>
              {modelsRefreshedMsg && (
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 animate-in fade-in">
                  {modelsRefreshedMsg}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1.5">
                  Podstawowy model Gemini (Primary Model)
                </label>
                <select
                  value={preferences.primaryModel || 'gemini-4-hydrogen'}
                  onChange={e => onUpdatePreferences({ primaryModel: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600 font-mono"
                >
                  {availableModels.map(modelId => (
                    <option key={modelId} value={modelId}>
                      {modelId}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1.5">
                  Model zapasowy Gemini (Fallback Model)
                </label>
                <select
                  value={preferences.fallbackModel || 'gemini-3.1-flash-lite'}
                  onChange={e => onUpdatePreferences({ fallbackModel: e.target.value })}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600 font-mono"
                >
                  {availableModels.map(modelId => (
                    <option key={modelId} value={modelId}>
                      {modelId}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              Gdy podstawowy model ({preferences.primaryModel || 'gemini-4-hydrogen'}) przekroczy limit lub będzie chwilowo niedostępny, serwer automatycznie przełączy zapytanie na model zapasowy ({preferences.fallbackModel || 'gemini-3.1-flash-lite'}).
            </p>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-[11px] text-slate-400">Klucz jest bezpiecznie przechowywany lokalnie.</span>
            <button
              type="submit"
              disabled={verifyingKey}
              className={`px-5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all ${
                savedKey
                  ? 'bg-emerald-500 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white shadow-sm'
              }`}
            >
              {verifyingKey ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Weryfikacja klucza...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{savedKey ? 'Zapisano!' : 'Save API Key'}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
      </SettingsSection>

      {/* Voice Selection & Speed Settings */}
      <SettingsSection
        open={!collapsedSections['multivoice']}
        title="Głosy wielojęzyczne: EN i PL"
        collapseLabel={t('settings.collapse')}
        expandLabel={t('settings.expand')}
        onToggle={() => toggleSection('multivoice')}
      >
        <MultilingualVoiceSection preferences={preferences} />
      </SettingsSection>

      <SettingsSection open={!collapsedSections['voice']} title={t('settings.section.voice')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('voice')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 flex items-center justify-center shrink-0">
              <Volume2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Głos i Prędkość Lektora AI</h3>
              <p className="text-xs text-slate-500">
                Wybierz jeden z 10 gotowych profili lektorów lub dowolny głos systemowy z urządzenia ({englishVoicesCount} EN / {allSystemVoices.length} wszystkich).
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              onClick={handleRefreshSystemVoices}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center gap-1.5"
              title="Odśwież listę głosów systemowych"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{voicesRefreshedNote ? 'Odświeżono!' : 'Odśwież'}</span>
            </button>
            <button
              type="button"
              onClick={handleTestVoice}
              className="px-4 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 text-xs font-semibold hover:bg-indigo-100 transition-colors flex items-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Testuj głos</span>
            </button>
            <button
              type="button"
              onClick={stopSpeaking}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-rose-600 transition-colors"
              title="Zatrzymaj odtwarzanie"
            >
              <Square className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Currently Active Voice Summary */}
        <div className="p-3.5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-900/60 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 flex-wrap">
            <span className="font-bold text-indigo-700 dark:text-indigo-300">Aktywny lektor:</span>
            <span className="font-semibold">
              {activePreset
                ? `${activePreset.name} (${activePreset.regionLabel})`
                : preferences.selectedVoiceURI && !preferences.selectedVoiceURI.startsWith('gemini:')
                ? activeResolvedVoice.voice?.name || preferences.selectedVoiceURI
                : 'Automatyczny (Auto)'}
            </span>
            {activeResolvedVoice.voice && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                → silnik: {activeResolvedVoice.voice.name} ({activeResolvedVoice.voice.lang})
              </span>
            )}
          </div>
          {preferences.selectedVoiceURI && (
            <button
              type="button"
              onClick={() => onUpdatePreferences({ selectedVoiceURI: '', speechPitch: 1.0 })}
              className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              Przywróć Auto
            </button>
          )}
        </div>

        {/* 1. Curated System Voice Profiles (10 Ready-to-use Voices) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Gotowe profile lektorów systemowych (10 stylów US / UK / AU / IE)
            </label>
            <span className="text-[11px] text-slate-400">Kliknij kartę, aby wybrać, lub ▶ aby odsłuchać</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-2.5">
            {SYSTEM_VOICE_PRESETS.filter(p => !p.lang.toLowerCase().startsWith('pl')).map(preset => {
              const isSelected = preferences.selectedVoiceURI === preset.id;
              return (
                <div
                  key={preset.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectPreset(preset.id, true)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPreset(preset.id, true);
                    }
                  }}
                  className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start justify-between gap-2.5 ${
                    isSelected
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/50 ring-2 ring-indigo-500/15'
                      : 'border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 bg-slate-50/50 dark:bg-slate-800/40'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {preset.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200">
                        {preset.region}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          preset.gender === 'female'
                            ? 'bg-pink-100 dark:bg-pink-950/60 text-pink-700 dark:text-pink-300'
                            : 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {preset.gender === 'female' ? 'Kobiecy' : 'Męski'}
                      </span>
                      <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">
                        {preset.styleTag}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {preset.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={e => handlePreviewPreset(e, preset.id)}
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                      isSelected
                        ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                        : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50'
                    }`}
                    title={`Odsłuchaj próbkę: ${preset.name}`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* 2. Full Device System Voices Explorer */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-200">
              Wszystkie głosy systemowe zainstalowane na tym urządzeniu ({filteredSystemVoices.length})
            </label>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={voiceSearch}
                onChange={e => setVoiceSearch(e.target.value)}
                placeholder="Szukaj (np. Google, Aria, Daniel)..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-600"
              />
            </div>
          </div>

          {/* Region & Gender/Quality Filters */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL_EN', label: 'Wszystkie EN' },
                { id: 'US', label: 'US' },
                { id: 'UK', label: 'UK' },
                { id: 'AU', label: 'AU' },
                { id: 'IE', label: 'IE' },
                { id: 'CA', label: 'CA' },
                { id: 'IN', label: 'IN' },
                { id: 'ALL_LANGS', label: 'Wszystkie języki systemu' }
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setVoiceRegionFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                  voiceRegionFilter === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}

            <span className="mx-1 text-slate-300 dark:text-slate-700">|</span>

            {(
              [
                { id: 'all', label: 'Każda płeć' },
                { id: 'female', label: 'Kobiece' },
                { id: 'male', label: 'Męskie' },
                { id: 'hd', label: 'Natural / HD' }
              ] as const
            ).map(g => (
              <button
                key={g.id}
                type="button"
                onClick={() => setVoiceGenderFilter(g.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                  voiceGenderFilter === g.id
                    ? 'bg-purple-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          {/* Scrollable System Voices List */}
          <div className="max-h-56 overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80 bg-slate-50/40 dark:bg-slate-950/30">
            {filteredSystemVoices.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                Brak głosów systemowych dla wybranych filtrów. Kliknij „Wszystkie EN” lub „Odśwież”.
              </div>
            ) : (
              filteredSystemVoices.map(({ voice, regionLabel, gender, isNaturalHD }) => {
                const isSelected = preferences.selectedVoiceURI === voice.voiceURI;
                return (
                  <div
                    key={`${voice.voiceURI}-${voice.lang}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      const nextAccent: AccentType = voice.lang.toLowerCase().includes('gb')
                        ? 'british'
                        : preferences.accent;
                      onUpdatePreferences({
                        selectedVoiceURI: voice.voiceURI,
                        accent: nextAccent
                      });
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onUpdatePreferences({ selectedVoiceURI: voice.voiceURI });
                      }
                    }}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-indigo-50/90 dark:bg-indigo-950/50'
                        : 'hover:bg-white dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2 flex-wrap">
                      {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {voice.name}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
                        {voice.lang}
                      </span>
                      <span className="text-[10px] text-slate-400 hidden sm:inline">{regionLabel}</span>
                      {isNaturalHD && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                          HD / Natural
                        </span>
                      )}
                      {gender !== 'neutral' && (
                        <span className="text-[10px] text-slate-400">
                          {gender === 'female' ? 'Kobiecy' : 'Męski'}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={e => handlePreviewSystemVoice(e, voice)}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 text-[11px] font-semibold flex items-center gap-1 shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Odsłuchaj</span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 3. Speech Speed & Voice Pitch Controls */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Prędkość wypowiedzi AI (Speech Speed)
              </label>
              <span className="text-xs font-bold font-mono text-indigo-600 dark:text-indigo-400">
                {(preferences.speechRate || 0.95).toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.25}
              step={0.05}
              value={preferences.speechRate || 0.95}
              onChange={e => onUpdatePreferences({ speechRate: parseFloat(e.target.value) })}
              className="w-full accent-indigo-600 cursor-pointer"
            />
            <div className="grid grid-cols-6 gap-1.5">
              {[0.75, 0.85, 0.95, 1.05, 1.15, 1.25].map(rate => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => onUpdatePreferences({ speechRate: rate })}
                  className={`py-2 rounded-xl text-[11px] font-semibold border transition-all ${
                    Math.abs((preferences.speechRate || 0.95) - rate) < 0.01
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-2 flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
            <div>
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Automatyczne dopasowanie do poziomu (A1–C2)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Tempo lektora, czas ciszy i progi zaliczenia zmieniają się z poziomem (A2: 0,90x / 3 s / łagodne; B1+: 1,00x / 2,5 s / średnie).
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onUpdatePreferences({ autoTuneByLevel: preferences.autoTuneByLevel === false })
              }
              className={`w-11 h-6 rounded-full relative transition-colors shrink-0 cursor-pointer ${
                preferences.autoTuneByLevel !== false ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
              aria-pressed={preferences.autoTuneByLevel !== false}
            >
              <span
                className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${
                  preferences.autoTuneByLevel !== false ? 'left-5.5' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Barwa / Ton głosu (Voice Pitch)
              </label>
              <span className="text-xs font-bold font-mono text-purple-600 dark:text-purple-400">
                {(preferences.speechPitch ?? 1.0).toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min={0.75}
              max={1.25}
              step={0.05}
              value={preferences.speechPitch ?? 1.0}
              onChange={e => onUpdatePreferences({ speechPitch: parseFloat(e.target.value) })}
              className="w-full accent-purple-600 cursor-pointer"
            />
            <div className="grid grid-cols-4 gap-1.5">
              {[
                { val: 0.85, label: 'Głęboki' },
                { val: 0.95, label: 'Niższy' },
                { val: 1.0, label: 'Naturalny' },
                { val: 1.12, label: 'Wyższy' }
              ].map(p => (
                <button
                  key={p.val}
                  type="button"
                  onClick={() => onUpdatePreferences({ speechPitch: p.val })}
                  className={`py-2 rounded-xl text-[11px] font-semibold border transition-all ${
                    Math.abs((preferences.speechPitch ?? 1.0) - p.val) < 0.02
                      ? 'border-purple-600 bg-purple-600 text-white'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-purple-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4. Silence Timeout Slider (1.0s – 6.0s, step 0.2s) */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          {(() => {
            const silenceVal = Math.min(
              6,
              Math.max(1, Math.round((preferences.silenceTimeoutSeconds ?? 3) * 10) / 10)
            );
            return (
              <>
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Czas ciszy przed odpowiedzią AI (Hands-Free / Silence Timeout)
                  </label>
                  <span className="px-2.5 py-1 rounded-xl bg-indigo-600 text-white text-xs font-bold tabular-nums shadow-xs">
                    {silenceVal.toFixed(1).replace('.', ',')} s
                  </span>
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <span className="text-xs font-semibold text-slate-500 tabular-nums">1,0s</span>
                  <input
                    type="range"
                    min={1}
                    max={6}
                    step={0.2}
                    value={silenceVal}
                    onChange={e => {
                      const nextVal = Math.min(
                        6,
                        Math.max(1, Math.round(parseFloat(e.target.value) * 10) / 10)
                      );
                      if (!Number.isNaN(nextVal)) {
                        onUpdatePreferences({ silenceTimeoutSeconds: nextVal });
                      }
                    }}
                    className="w-full h-2 rounded-lg appearance-none cursor-pointer bg-slate-200 dark:bg-slate-800 accent-indigo-600"
                  />
                  <span className="text-xs font-semibold text-slate-500 tabular-nums">6,0s</span>
                </div>

                <div className="flex justify-between text-[11px] text-slate-400 px-1">
                  <span>Szybsza odpowiedź</span>
                  <span>Zakres: 1s – 6s · co 0,2s</span>
                  <span>Więcej czasu na namysł</span>
                </div>
              </>
            );
          })()}
        </div>
      </div>
      </SettingsSection>

      {/* Custom Prompt for AI Buddy Card */}
      <SettingsSection open={!collapsedSections['prompt']} title={t('settings.section.prompt')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('prompt')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Osobowość & Prompt dla AI Buddy ({preferences.personality})
              </h3>
              <p className="text-xs text-slate-500">
                Wybierz styl Buddy'ego (np. Friendly) lub zaznacz okienko poniżej, aby edytować i nadpisać jego prompt.
              </p>
            </div>
          </div>

          <span
            className={`px-3 py-1 rounded-full text-xs font-bold self-start sm:self-center ${
              preferences.useCustomPrompt && (preferences.customPrompt || '').trim().length > 0
                ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {preferences.useCustomPrompt && (preferences.customPrompt || '').trim().length > 0
              ? 'Aktywny: Własny Prompt'
              : `Aktywny: AI Buddy (${preferences.personality})`}
          </span>
        </div>

        {/* Quick Personality Selector inside Prompt Card */}
        <div>
          <label className="text-xs font-medium text-slate-500 block mb-2">
            Styl komunikacji AI Buddy (wyświetlany przy awatarze jako <code className="font-mono">AI Buddy ({preferences.personality})</code>):
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {(
              [
                { id: 'friendly', label: 'Friendly', desc: 'Luźny, ciepły przyjaciel' },
                { id: 'native', label: 'Native', desc: 'Idiomy i naturalny slang' },
                { id: 'patient', label: 'Patient', desc: 'Cierpliwy i wspierający' },
                { id: 'business', label: 'Business', desc: 'Język biznesowy i praca' },
                { id: 'travel', label: 'Travel', desc: 'Lotnisko, hotel, restauracja' },
                { id: 'funny', label: 'Funny', desc: 'Humor i luźne żarty' }
              ] as const
            ).map(p => (
              <button
                key={p.id}
                type="button"
                onClick={() => onUpdatePreferences({ personality: p.id })}
                className={`p-2.5 rounded-xl text-left border text-xs transition-all cursor-pointer ${
                  preferences.personality === p.id
                    ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold ring-2 ring-indigo-500/15'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-300'
                }`}
              >
                <div>AI Buddy ({p.label})</div>
                <div className="text-[10px] text-slate-400 font-normal mt-0.5">{p.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Checkbox to enable custom prompt */}
        <label className="flex items-center gap-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 cursor-pointer hover:border-indigo-500/50 transition-colors">
          <input
            type="checkbox"
            checked={!!preferences.useCustomPrompt}
            onChange={e => onUpdatePreferences({ useCustomPrompt: e.target.checked })}
            className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
          />
          <div className="text-xs">
            <span className="font-bold text-slate-900 dark:text-white">
              Korzystaj z ustawionego własnego promptu dla AI Buddy
            </span>
            <span className="block text-slate-500 dark:text-slate-400 mt-0.5">
              Zaznacz okienko i wpisz treść poniżej. Możesz używać zmiennych: <code className="font-mono">{'{{CEFR_LEVEL}}'}</code>, <code className="font-mono">{'{{CORRECTION_MODE}}'}</code>, <code className="font-mono">{'{{PERSONALITY}}'}</code>, <code className="font-mono">{'{{PERSONALITY_PROMPT}}'}</code>, <code className="font-mono">{'{{ENGLISH_VARIANT}}'}</code>.
            </span>
          </div>
        </label>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-slate-500">
              Treść własnego promptu systemowego (System Instruction):
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const std = buildStandardSystemPrompt({
                    personality: preferences.personality,
                    correctionIntensity: preferences.correctionIntensity,
                    examinerLevel: preferences.examinerLevel || 'medium',
                    level: preferences.level
                  });
                  onUpdatePreferences({ customPrompt: std, useCustomPrompt: true });
                }}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Wklej prompt wybranej osobowości ({preferences.personality}) jako wzór
              </button>
              {(preferences.customPrompt || '').length > 0 && (
                <button
                  type="button"
                  onClick={() => onUpdatePreferences({ customPrompt: '' })}
                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Wyczyść
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={5}
            value={preferences.customPrompt || ''}
            onChange={e => onUpdatePreferences({ customPrompt: e.target.value })}
            placeholder={`Pozostaw puste, aby korzystać ze standardowego promptu systemowego dla AI Buddy (${preferences.personality}):\n"${buildStandardSystemPrompt({
              personality: preferences.personality,
              correctionIntensity: preferences.correctionIntensity,
              examinerLevel: preferences.examinerLevel || 'medium',
              level: preferences.level
            })}"`}
            className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-xs text-slate-900 dark:text-white outline-none focus:border-indigo-600 leading-relaxed font-mono"
          />
        </div>
      </div>
      </SettingsSection>

      {/* Phrase Database Sync Card */}
      <SettingsSection
        open={!collapsedSections['drive']}
        title="Tryb Samochodowy"
        collapseLabel={t('settings.collapse')}
        expandLabel={t('settings.expand')}
        onToggle={() => toggleSection('drive')}
      >
        <DriveSettingsCard />
      </SettingsSection>

      <SettingsSection open={!collapsedSections['learning']} title="Tryb nauki (A/B/C/D)" collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('learning')}>
        <LearningModeCard />
      </SettingsSection>

      <SettingsSection open={!collapsedSections['sync']} title={t('settings.section.sync')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('sync')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 flex items-center justify-center">
            <RefreshCw className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Baza Zwrotów (200 zwrotów / 50 na poziom)
            </h3>
            <p className="text-xs text-slate-500">
              Załaduj wszystkie 50 zwrotów dla każdego poziomu (A1, A2, B1, B2).
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-slate-400">
            Pełna baza: 200 zwrotów w poziomach A1, A2, B1, B2.
          </span>
          <button
            onClick={handleResetPhrases}
            className={`px-5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all ${
              resetPhrasesMsg
                ? 'bg-emerald-500 text-white'
                : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
            }`}
          >
            <RefreshCw className="w-4 h-4" />
            <span>
              {resetPhrasesMsg ? 'Zsynchronizowano 200 zwrotów!' : 'Synchronizuj 200 zwrotów'}
            </span>
          </button>
        </div>
      </div>
      </SettingsSection>

      {/* Language & Accent Settings */}
      <SettingsSection open={!collapsedSections['examiner']} title={t('settings.section.examiner')} collapseLabel={t('settings.collapse')} expandLabel={t('settings.expand')} onToggle={() => toggleSection('examiner')}>
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 flex items-center justify-center">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Akcent i Poziom Językowy
            </h3>
            <p className="text-xs text-slate-500">
              Wybierz preferowany akcent angielski oraz poziom zaawansowania.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-medium text-slate-500 block mb-1.5">
              Preferowany Akcent
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['american', 'british'] as AccentType[]).map(acc => (
                <button
                  key={acc}
                  onClick={() => onUpdatePreferences({ accent: acc })}
                  className={`py-3 rounded-xl text-xs font-semibold capitalize border transition-all ${
                    preferences.accent === acc
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {acc} English
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-500 block mb-1.5">
              Poziom Zaawansowania
            </label>
            <select
              value={preferences.level}
              onChange={e => onUpdatePreferences({ level: e.target.value as EnglishLevel })}
              className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600"
            >
              {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as EnglishLevel[]).map(lvl => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Sprint C: Examiner Level Setting in Profile Settings */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 flex items-center justify-center">
              <GraduationCap className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Tryb Egzaminatora (<code className="font-mono text-xs text-indigo-600">examiner_level</code>)
              </h4>
              <p className="text-xs text-slate-500">
                Steruje rygorem promptu nauczyciela (<code className="font-mono">teachers.ts</code>) oraz progami błędów i skalą ocen w raporcie (<code className="font-mono">analysis.ts</code>).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['low', 'medium', 'high'] as ExaminerLevel[]).map(lvl => {
              const meta = EXAMINER_MODIFIERS[lvl];
              const active = (preferences.examinerLevel || 'medium') === lvl;
              return (
                <button
                  key={lvl}
                  onClick={() => onUpdatePreferences({ examinerLevel: lvl })}
                  className={`p-4 rounded-2xl border text-left transition-all space-y-1.5 ${
                    active
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 ring-2 ring-indigo-500/20'
                      : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{meta.label}</span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-indigo-600 text-white">
                      {lvl}
                    </span>
                  </div>
                  <div className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                    {meta.badge}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {meta.description}
                  </p>
                </button>
              );
            })}
          </div>

          <StrictnessThresholdsEditor
            activeMode={preferences.examinerLevel || 'medium'}
            thresholds={getResolvedExaminerThresholds(preferences.examinerThresholds)}
            onChangeThreshold={(mode, nextCfg) => {
              const current = getResolvedExaminerThresholds(preferences.examinerThresholds);
              onUpdatePreferences({
                examinerThresholds: {
                  ...current,
                  [mode]: nextCfg,
                },
              });
            }}
            onResetMode={mode => {
              const current = getResolvedExaminerThresholds(preferences.examinerThresholds);
              onUpdatePreferences({
                examinerThresholds: {
                  ...current,
                  [mode]: DEFAULT_EXAMINER_THRESHOLDS[mode],
                },
              });
            }}
            showModeTabs={false}
          />
        </div>
      </div>
      </SettingsSection>
    </div>
  );
};
