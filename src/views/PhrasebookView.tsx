import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Plus,
  Volume2,
  CheckCircle2,
  Search,
  Check,
  Mic,
  MicOff,
  Sparkles,
  Play,
  Square,
  ShieldCheck,
  Loader2,
  Download,
  Pencil,
  Trash2,
  Clock,
  SlidersHorizontal,
  X,
  Eye,
  EyeOff,
  Headphones,
  Zap,
  Flame
} from 'lucide-react';
import {
  EnglishLevel,
  ExaminerLevel,
  PhraseItem,
  StrictnessThresholdConfig,
  UserPreferences,
} from '../types';
import { getPhraseLevel, matchesActivePhraseLevel } from '../data';
import { speakText, stopSpeaking } from '../services/aiService';
import { UtteranceRecorder, transcribeUtterance, wavBase64ToObjectUrl } from '../services/recordingEngine';
import { scorePhraseWords, type PhraseWordScore } from '../utils/wordMatch';
import type { CapturedUtterance } from '../services/voiceCapture';
import { translateAndExtractPhrase } from '../services/buddyApi';
import {
  DEFAULT_EXAMINER_THRESHOLDS,
  getResolvedExaminerThresholds,
  getTodayDateKey,
  isPhraseDueToday,
} from '../utils/storage';
import { useLanguage } from '../i18n/LanguageContext';
import { StrictnessThresholdsEditor } from '../components/StrictnessThresholdsEditor';
import { getResolvedAppearance } from '../utils/appearance';
import { PhraseLowFrictionDrawer } from '../components/PhraseLowFrictionDrawer';
import { HandsFreeAudioCoachModal } from '../components/HandsFreeAudioCoachModal';
import { MinimalPairsDrill } from '../components/MinimalPairsDrill';
import { AudioLevelMeter } from '../components/AudioLevelMeter';

interface PhrasebookViewProps {
  phrases: PhraseItem[];
  preferences: UserPreferences;
  onUpdatePreferences?: (prefs: Partial<UserPreferences>) => void;
  onAddPhrase: (phrase: PhraseItem) => void;
  onEditPhrase?: (phraseId: string, updates: Partial<PhraseItem>) => void;
  onDeletePhrase?: (phraseId: string) => void;
  onUpdatePhraseStatus?: (phraseId: string, status: PhraseItem['status']) => void;
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
  onLaunchFastTalk?: () => void;
  onStartPreChatPriming?: () => void;
  onFinishAudioSession?: (durationMinutes: number) => void;
}

type FeedbackTier = 'green' | 'yellow' | 'red';

interface PracticeFeedbackItem {
  passed: boolean;
  tier: FeedbackTier;
  failedByStt?: boolean;
  transcript: string;
  sttConfidence: number;
  wordAccuracy: number;
  speakingConfidence: number;
  confidenceLabel: string;
  audioUrl?: string;
  strictnessLabel: string;
  requiredWordPct: number;
  yellowMinPct: number;
  requiredSttPct: number;
  isShadowing?: boolean;
  userWpm?: number;
  nativeTargetWpm?: number;
  rhythmAccuracy?: number;
  /** Per-word hit/close/miss breakdown of the target phrase. */
  wordScores?: PhraseWordScore;
}

type StatusFilter = 'all' | 'due' | 'learning' | 'mastered';

const MODE_DISPLAY_LABELS: Record<ExaminerLevel, { labelPl: string; labelEn: string }> = {
  low: { labelPl: 'Łagodny (Low)', labelEn: 'Gentle (Low)' },
  medium: { labelPl: 'Standardowy (Medium)', labelEn: 'Standard (Medium)' },
  high: { labelPl: 'Rygorystyczny (High)', labelEn: 'Strict (High)' },
};

const CONTRACTIONS_MAP: Record<string, string> = {
  "i'm": 'i am',
  "you're": 'you are',
  "we're": 'we are',
  "they're": 'they are',
  "he's": 'he is',
  "she's": 'she is',
  "it's": 'it is',
  "that's": 'that is',
  "there's": 'there is',
  "here's": 'here is',
  "what's": 'what is',
  "who's": 'who is',
  "where's": 'where is',
  "let's": 'let us',
  "i've": 'i have',
  "you've": 'you have',
  "we've": 'we have',
  "they've": 'they have',
  "i'll": 'i will',
  "you'll": 'you will',
  "we'll": 'we will',
  "they'll": 'they will',
  "he'll": 'he will',
  "she'll": 'she will',
  "i'd": 'i would',
  "you'd": 'you would',
  "we'd": 'we would',
  "they'd": 'they would',
  "don't": 'do not',
  "doesn't": 'does not',
  "didn't": 'did not',
  "can't": 'cannot',
  "won't": 'will not',
  "wouldn't": 'would not',
  "couldn't": 'could not',
  "shouldn't": 'should not',
  "isn't": 'is not',
  "aren't": 'are not',
  "wasn't": 'was not',
  "weren't": 'were not',
  "haven't": 'have not',
  "hasn't": 'has not',
  "hadn't": 'had not',
  "gonna": 'going to',
  "wanna": 'want to',
  "gotta": 'got to',
};

function tokenizePhrase(input: string): string[] {
  let text = input
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.,!?;:"()[\]{}/–—-]/g, ' ');

  for (const [shortForm, expanded] of Object.entries(CONTRACTIONS_MAP)) {
    const pattern = new RegExp(`\\b${shortForm}\\b`, 'g');
    text = text.replace(pattern, expanded);
  }

  return text
    .replace(/'/g, '')
    .split(/\s+/)
    .filter(w => w.length > 0);
}

function lcsLength(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;
  let prev = new Array<number>(n + 1).fill(0);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] > curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return prev[n];
}

function bagOverlapCount(a: string[], b: string[]): number {
  const counts = new Map<string, number>();
  for (const w of b) {
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  let matched = 0;
  for (const w of a) {
    const left = counts.get(w) || 0;
    if (left > 0) {
      matched += 1;
      counts.set(w, left - 1);
    }
  }
  return matched;
}

function computePhraseWordRatio(
  targetPhrase: string,
  spoken: string,
  mode: ExaminerLevel
): number {
  const spokenTokens = tokenizePhrase(spoken);
  if (spokenTokens.length === 0) return 0;

  const variants = targetPhrase.split('/').map(v => v.trim()).filter(Boolean);
  let bestRatio = 0;

  for (const variant of variants) {
    const targetTokens = tokenizePhrase(variant);
    if (targetTokens.length === 0) continue;

    // Exact normalized match
    if (
      targetTokens.length === spokenTokens.length &&
      targetTokens.every((t, i) => t === spokenTokens[i])
    ) {
      return 1;
    }

    const lcs = lcsLength(targetTokens, spokenTokens);
    const bag = bagOverlapCount(targetTokens, spokenTokens);

    const recallOrder = lcs / targetTokens.length;
    const precisionOrder = lcs / spokenTokens.length;
    const f1Order =
      lcs > 0 ? (2 * recallOrder * precisionOrder) / (recallOrder + precisionOrder) : 0;

    const recallBag = bag / targetTokens.length;
    const precisionBag = bag / spokenTokens.length;
    const f1Bag =
      bag > 0 ? (2 * recallBag * precisionBag) / (recallBag + precisionBag) : 0;

    let ratio = 0;
    if (mode === 'high') {
      // Strict exam mode: order, exact tokens, and penalizes missing/extra/repeated words
      ratio = f1Order;
    } else if (mode === 'medium') {
      // Standard mode: strong preference for exact order with light tolerance for minor slips
      ratio = f1Order * 0.75 + f1Bag * 0.25;
    } else {
      // Gentle mode: mostly checks whether target words were said clearly
      ratio = recallBag * 0.65 + f1Order * 0.35;
    }

    if (ratio > bestRatio) bestRatio = ratio;
  }

  return Math.max(0, Math.min(1, bestRatio));
}

function csvEscape(val: string): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

export const PhrasebookView: React.FC<PhrasebookViewProps> = ({
  phrases,
  preferences,
  onUpdatePreferences,
  onAddPhrase,
  onEditPhrase,
  onDeletePhrase,
  onUpdatePhraseStatus,
  onPracticePhraseSuccess,
  onLaunchFastTalk,
  onStartPreChatPriming,
  onFinishAudioSession,
}) => {
  const { lang, t } = useLanguage();
  const appearance = getResolvedAppearance(preferences.appearance);
  const [showAudioCoachModal, setShowAudioCoachModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'All' | PhraseItem['category']>('All');
  const [showAllLevels, setShowAllLevels] = useState(false);
  const [visibleCount, setVisibleCount] = useState(40);
  const [hideEnglish, setHideEnglish] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fluent_buddy_hide_english') === 'true';
    } catch {
      return false;
    }
  });
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});

  const handleToggleHideEnglish = () => {
    setHideEnglish(prev => {
      const next = !prev;
      try {
        localStorage.setItem('fluent_buddy_hide_english', String(next));
      } catch {}
      if (next) setRevealedIds({});
      return next;
    });
  };

  const toggleRevealCard = (id: string) => {
    setRevealedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Add / Edit modal state
  const [showModal, setShowModal] = useState(false);
  const [editingPhraseId, setEditingPhraseId] = useState<string | null>(null);
  const [newPhraseText, setNewPhraseText] = useState('');
  const [newPhraseTranslation, setNewPhraseTranslation] = useState('');
  const [newPhraseExample, setNewPhraseExample] = useState('');
  const [isTranslatingNew, setIsTranslatingNew] = useState(false);
  const [translateHint, setTranslateHint] = useState('');
  const [category, setCategory] = useState<PhraseItem['category']>('Everyday');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Strictness thresholds modal state
  const [showStrictnessModal, setShowStrictnessModal] = useState(false);
  const [showMinimalPairs, setShowMinimalPairs] = useState(false);

  // Voice practice state (unified 16 kHz WAV engine — no MediaRecorder/SpeechRecognition)
  const [practicingId, setPracticingId] = useState<string | null>(null);
  const [practiceTranscribingId, setPracticeTranscribingId] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [playingRecordingId, setPlayingRecordingId] = useState<string | null>(null);
  const [practiceFeedback, setPracticeFeedback] = useState<Record<string, PracticeFeedbackItem>>({});

  const practiceRecorderRef = useRef<UtteranceRecorder | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const playbackAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlsRef = useRef<Record<string, string>>({});

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {}
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      mediaStreamRef.current?.getTracks().forEach(t => t.stop());
      practiceRecorderRef.current?.cancel();
      playbackAudioRef.current?.pause();
      Object.values(audioUrlsRef.current).forEach((url: string) => URL.revokeObjectURL(url));
    };
  }, []);

  const activeExaminerLevel: ExaminerLevel = preferences.examinerLevel || 'medium';
  const resolvedThresholds = useMemo(
    () => getResolvedExaminerThresholds(preferences.examinerThresholds),
    [preferences.examinerThresholds]
  );
  const activeThreshold = resolvedThresholds[activeExaminerLevel];
  const strictnessLabel =
    lang === 'en'
      ? MODE_DISPLAY_LABELS[activeExaminerLevel].labelEn
      : MODE_DISPLAY_LABELS[activeExaminerLevel].labelPl;

  const handleSelectExaminerMode = (mode: ExaminerLevel) => {
    onUpdatePreferences?.({ examinerLevel: mode });
  };

  const handleChangeThreshold = (mode: ExaminerLevel, nextCfg: StrictnessThresholdConfig) => {
    onUpdatePreferences?.({
      examinerThresholds: {
        ...resolvedThresholds,
        [mode]: nextCfg,
      },
    });
  };

  const handleResetThresholdMode = (mode: ExaminerLevel) => {
    onUpdatePreferences?.({
      examinerThresholds: {
        ...resolvedThresholds,
        [mode]: DEFAULT_EXAMINER_THRESHOLDS[mode],
      },
    });
  };

  const effectiveLevel: EnglishLevel = preferences.level || 'B1';

  const todayKey = getTodayDateKey();

  // Keep exact stable list order — never re-sort completed phrases to the bottom!
  const scopedPhrases = useMemo(
    () => (showAllLevels ? phrases : phrases.filter(p => matchesActivePhraseLevel(p, effectiveLevel))),
    [phrases, showAllLevels, effectiveLevel]
  );

  const dueCount = useMemo(
    () => scopedPhrases.filter(p => isPhraseDueToday(p, todayKey)).length,
    [scopedPhrases, todayKey]
  );
  const masteredCount = useMemo(
    () => scopedPhrases.filter(p => p.status === 'Mastered').length,
    [scopedPhrases]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {
      All: scopedPhrases.length,
      Everyday: 0,
      Business: 0,
      Travel: 0,
      Social: 0,
      Work: 0,
      Personal: 0,
      Custom: 0,
    };
    for (const p of scopedPhrases) {
      counts[p.category] = (counts[p.category] || 0) + 1;
    }
    return counts;
  }, [scopedPhrases]);

  const categoryTabs = useMemo(() => {
    const base: Array<'All' | PhraseItem['category']> = [
      'All',
      'Everyday',
      'Business',
      'Travel',
      'Social',
      'Work',
      'Personal',
    ];
    if ((categoryCounts.Custom || 0) > 0) {
      base.push('Custom');
    }
    return base;
  }, [categoryCounts.Custom]);

  useEffect(() => {
    setVisibleCount(40);
  }, [statusFilter, categoryFilter, showAllLevels, effectiveLevel, searchQuery]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedPhrases.filter(p => {
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (statusFilter === 'due' && !isPhraseDueToday(p, todayKey)) return false;
      if (statusFilter === 'mastered' && p.status !== 'Mastered') return false;
      if (statusFilter === 'learning' && p.status === 'Mastered') return false;
      if (q) {
        return (
          p.phrase.toLowerCase().includes(q) ||
          p.translation.toLowerCase().includes(q) ||
          p.example.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedPhrases, categoryFilter, statusFilter, searchQuery, todayKey]);

  const visiblePhrases = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount]
  );

  const handleExportCsv = () => {
    const header = ['Phrase', 'Translation', 'Example', 'Level', 'Category', 'Status', 'NextReview'];
    const rows = scopedPhrases.map(p => [
      csvEscape(p.phrase),
      csvEscape(p.translation),
      csvEscape(p.example),
      csvEscape(getPhraseLevel(p)),
      csvEscape(p.category),
      csvEscape(p.status),
      csvEscape(p.nextReviewAt || ''),
    ]);
    const csvContent = '\uFEFF' + [header.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `speakflow-phrasebook-${showAllLevels ? 'all' : effectiveLevel}-${todayKey}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const stopRecordingAndCleanup = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop());
      mediaStreamRef.current = null;
    }
  };

  const handleTogglePlayRecording = (phraseId: string, audioUrl: string) => {
    if (playingRecordingId === phraseId && playbackAudioRef.current) {
      playbackAudioRef.current.pause();
      playbackAudioRef.current.currentTime = 0;
      playbackAudioRef.current = null;
      setPlayingRecordingId(null);
      return;
    }

    if (playbackAudioRef.current) {
      playbackAudioRef.current.pause();
      playbackAudioRef.current = null;
    }

    const audio = new Audio(audioUrl);
    playbackAudioRef.current = audio;
    setPlayingRecordingId(phraseId);
    audio.onended = () => {
      if (playbackAudioRef.current === audio) playbackAudioRef.current = null;
      setPlayingRecordingId(null);
    };
    audio.onerror = () => setPlayingRecordingId(null);
    audio.play().catch(() => setPlayingRecordingId(null));
  };

  const finalizePracticeUtterance = async (
    item: PhraseItem,
    utterance: CapturedUtterance,
    nativeTargetWpm: number
  ) => {
    setPracticingId(null);
    setPracticeTranscribingId(item.id);
    setMicLevel(0);

    const audioUrl = wavBase64ToObjectUrl(utterance.wavBase64);
    if (audioUrl) {
      if (audioUrlsRef.current[item.id]) URL.revokeObjectURL(audioUrlsRef.current[item.id]);
      audioUrlsRef.current[item.id] = audioUrl;
    }

    let spoken = '';
    let sttConfidence = 0;
    try {
      const res = await transcribeUtterance(utterance, {
        apiKey: preferences.apiKey,
        groqApiKey: preferences.groqApiKey,
        timeoutMs: 20000
      });
      spoken = (res.transcript || '').trim();
      if (spoken) sttConfidence = res.source === 'android-native' ? 94 : 92;
    } catch {
      spoken = '';
    }
    setPracticeTranscribingId(null);

    const failWith = (message: string) => {
      setPracticeFeedback(prev => ({
        ...prev,
        [item.id]: {
          passed: false,
          tier: 'red',
          transcript: message,
          sttConfidence: 0,
          wordAccuracy: 0,
          speakingConfidence: 0,
          confidenceLabel: lang === 'en' ? 'No speech detected' : 'Nie wykryto mowy',
          strictnessLabel,
          requiredWordPct: activeThreshold.greenMin,
          yellowMinPct: activeThreshold.yellowMin,
          requiredSttPct: activeThreshold.minStt,
          audioUrl: audioUrlsRef.current[item.id]
        }
      }));
    };

    if (!spoken || spoken.replace(/[^\p{L}\p{N}\s']/gu, '').trim().length < 2) {
      failWith(
        lang === 'en'
          ? 'No speech detected — speak clearly, closer to the microphone.'
          : 'Nie wykryto mowy — powiedz zwrot wyraźnie bliżej mikrofonu.'
      );
      return;
    }

    const elapsedMs = Math.max(400, utterance.durationMs);
    const wordScores = scorePhraseWords(item.phrase, spoken);
    const bestWordRatio = computePhraseWordRatio(item.phrase, spoken, activeExaminerLevel);
    const wordAccuracy = Math.round(bestWordRatio * 100);
    const spokenWordCount = Math.max(1, spoken.split(/\s+/).length);
    const estimatedWpm = Math.min(240, Math.max(35, Math.round((spokenWordCount / elapsedMs) * 60000)));
    const wpmDiff = Math.abs(estimatedWpm - nativeTargetWpm);
    const rhythmAccuracy = Math.max(40, Math.min(100, Math.round(100 - (wpmDiff / nativeTargetWpm) * 85)));
    const paceScore = estimatedWpm >= 75 && estimatedWpm <= 185 ? 100 : estimatedWpm >= 50 ? 82 : 65;

    const rawComposite = Math.round(wordAccuracy * 0.7 + sttConfidence * 0.2 + paceScore * 0.1);
    const speakingConfidence = Math.min(100, Math.max(0, Math.min(rawComposite, wordAccuracy + 12)));

    const passed =
      wordAccuracy >= activeThreshold.greenMin && sttConfidence >= activeThreshold.minStt;
    const failedByStt =
      !passed && wordAccuracy >= activeThreshold.greenMin && sttConfidence < activeThreshold.minStt;
    const tier: FeedbackTier = passed
      ? 'green'
      : wordAccuracy < activeThreshold.yellowMin
      ? 'red'
      : 'yellow';

    const confidenceLabel =
      lang === 'en'
        ? tier === 'green'
          ? speakingConfidence >= 90
            ? 'Excellent'
            : 'Passed'
          : tier === 'yellow'
          ? 'Close — refine pronunciation'
          : 'Needs retry'
        : tier === 'green'
        ? speakingConfidence >= 90
          ? 'Świetna wymowa'
          : 'Zaliczone'
        : tier === 'yellow'
        ? 'Blisko — dopracuj wymowę'
        : 'Do poprawy';

    setPracticeFeedback(prev => ({
      ...prev,
      [item.id]: {
        passed,
        tier,
        failedByStt,
        transcript: spoken,
        sttConfidence,
        wordAccuracy,
        speakingConfidence,
        confidenceLabel,
        audioUrl: audioUrlsRef.current[item.id],
        strictnessLabel,
        requiredWordPct: activeThreshold.greenMin,
        yellowMinPct: activeThreshold.yellowMin,
        requiredSttPct: activeThreshold.minStt,
        isShadowing: false,
        userWpm: estimatedWpm,
        nativeTargetWpm,
        rhythmAccuracy,
        wordScores
      }
    }));

    if (passed && onPracticePhraseSuccess) onPracticePhraseSuccess(item.id, item.phrase);
  };

  /** A/B: native model first, then the learner's own recording. */
  const handleCompareAB = (item: PhraseItem) => {
    const ownUrl = audioUrlsRef.current[item.id] || practiceFeedback[item.id]?.audioUrl;
    if (!ownUrl) return;
    stopSpeaking();
    if (playbackAudioRef.current) {
      playbackAudioRef.current.pause();
      playbackAudioRef.current = null;
    }
    speakText(
      item.phrase,
      preferences.accent,
      preferences.speechRate || 0.95,
      preferences.selectedVoiceURI,
      preferences.speechPitch,
      {
        onEnd: () => {
          setTimeout(() => {
            const audio = new Audio(ownUrl);
            playbackAudioRef.current = audio;
            setPlayingRecordingId(item.id);
            audio.onended = () => {
              if (playbackAudioRef.current === audio) playbackAudioRef.current = null;
              setPlayingRecordingId(null);
            };
            void audio.play().catch(() => setPlayingRecordingId(null));
          }, 250);
        }
      }
    );
  };

  const handlePracticeVoice = async (item: PhraseItem, isShadowing: boolean = false) => {
    // Second tap on the same card: finish now and transcribe what was captured.
    if (practicingId === item.id) {
      const activeRecorder = practiceRecorderRef.current;
      practiceRecorderRef.current = null;
      if (activeRecorder) activeRecorder.stop();
      return;
    }

    practiceRecorderRef.current?.cancel();
    practiceRecorderRef.current = null;
    stopRecordingAndCleanup();

    const nativeTargetWpm = Math.round(125 * (preferences.speechRate || 0.95));

    // Pillar 3: Shadowing — play the native model first, then open the mic.
    if (isShadowing) {
      setPracticingId(item.id);
      await new Promise<void>(resolve => {
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        const safetyTimer = setTimeout(done, 4500);
        speakText(
          item.phrase,
          preferences.accent,
          preferences.speechRate || 0.95,
          preferences.selectedVoiceURI,
          preferences.speechPitch,
          {
            onEnd: () => {
              clearTimeout(safetyTimer);
              setTimeout(done, 180);
            }
          }
        );
      });
    }

    const recorder = new UtteranceRecorder();
    practiceRecorderRef.current = recorder;
    setPracticingId(item.id);

    const started = await recorder.start({
      silenceTimeoutMs: 1800,
      onLevel: level => setMicLevel(level),
      onError: message => {
        practiceRecorderRef.current = null;
        setPracticingId(null);
        setMicLevel(0);
        setPracticeFeedback(prev => ({
          ...prev,
          [item.id]: {
            passed: false,
            tier: 'red',
            transcript: message,
            sttConfidence: 0,
            wordAccuracy: 0,
            speakingConfidence: 0,
            confidenceLabel: lang === 'en' ? 'Mic error' : 'Błąd mikrofonu',
            strictnessLabel,
            requiredWordPct: activeThreshold.greenMin,
            yellowMinPct: activeThreshold.yellowMin,
            requiredSttPct: activeThreshold.minStt
          }
        }));
      },
      onUtterance: utterance => {
        practiceRecorderRef.current = null;
        void finalizePracticeUtterance(item, utterance, nativeTargetWpm);
      }
    });

    if (!started) {
      practiceRecorderRef.current = null;
      setPracticingId(null);
    }
  };

  const openAddModal = () => {
    setEditingPhraseId(null);
    setNewPhraseText('');
    setNewPhraseTranslation('');
    setNewPhraseExample('');
    setCategory('Everyday');
    setTranslateHint('');
    setShowModal(true);
  };

  const openEditModal = (item: PhraseItem) => {
    setEditingPhraseId(item.id);
    setNewPhraseText(item.phrase);
    setNewPhraseTranslation(item.translation);
    setNewPhraseExample(item.example);
    setCategory(item.category);
    setTranslateHint('');
    setShowModal(true);
  };

  const handleAutoTranslateNew = async () => {
    const clean = newPhraseText.trim();
    if (!clean || isTranslatingNew) return;
    setIsTranslatingNew(true);
    setTranslateHint('');
    try {
      const result = await translateAndExtractPhrase({
        selectedText: clean,
        fullMessage: clean,
        cefrLevel: effectiveLevel,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel,
        fallbackModel: preferences.fallbackModel,
      });
      if (result.translation) setNewPhraseTranslation(result.translation);
      if (result.example) setNewPhraseExample(result.example);
      setTranslateHint(lang === 'en' ? 'Translated with AI.' : 'Przetłumaczono za pomocą AI.');
    } catch {
      setTranslateHint(
        lang === 'en'
          ? 'Could not auto-translate — please enter translation manually.'
          : 'Nie udało się przetłumaczyć przez AI — wpisz tłumaczenie ręcznie.'
      );
    } finally {
      setIsTranslatingNew(false);
    }
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhrase = newPhraseText.trim();
    if (!cleanPhrase || isTranslatingNew) return;

    let finalTranslation = newPhraseTranslation.trim();
    let finalExample = newPhraseExample.trim();

    if (!finalTranslation) {
      setIsTranslatingNew(true);
      try {
        const result = await translateAndExtractPhrase({
          selectedText: cleanPhrase,
          fullMessage: cleanPhrase,
          cefrLevel: effectiveLevel,
          apiKey: preferences.apiKey,
          primaryModel: preferences.primaryModel,
          fallbackModel: preferences.fallbackModel,
        });
        finalTranslation =
          result.translation?.trim() ||
          (lang === 'en' ? 'Custom user phrase' : 'Własny zwrot użytkownika');
        if (!finalExample && result.example?.trim()) {
          finalExample = result.example.trim();
        }
      } catch {
        finalTranslation = lang === 'en' ? 'Custom user phrase' : 'Własny zwrot użytkownika';
      } finally {
        setIsTranslatingNew(false);
      }
    }

    if (editingPhraseId && onEditPhrase) {
      onEditPhrase(editingPhraseId, {
        phrase: cleanPhrase,
        translation: finalTranslation,
        example: finalExample || `I often say "${cleanPhrase}" in everyday conversation.`,
        category,
      });
    } else {
      const newItem: PhraseItem = {
        id: `${effectiveLevel.toLowerCase()}_custom_${Date.now()}`,
        phrase: cleanPhrase,
        translation: finalTranslation,
        context:
          lang === 'en'
            ? 'Practical phrase added by user.'
            : 'Praktyczny zwrot dodany przez użytkownika.',
        example: finalExample || `I often say "${cleanPhrase}" in everyday conversation.`,
        category,
        status: 'New',
        correctUses: 0,
        level: effectiveLevel,
        nextReviewAt: todayKey,
      };
      onAddPhrase(newItem);
    }

    setShowModal(false);
    setEditingPhraseId(null);
    setNewPhraseText('');
    setNewPhraseTranslation('');
    setNewPhraseExample('');
    setTranslateHint('');
  };

  const isCustomOrEditable = (id: string) =>
    id.includes('_custom_') || id.startsWith('chat-') || id.startsWith('recovery-') || id.startsWith('report-');

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-24 space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
            {t('phrasebook.title')}
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="font-semibold text-indigo-600 dark:text-indigo-400">
              {showAllLevels ? t('phrasebook.scope.all') : t('phrasebook.scope.level', { level: effectiveLevel })}
            </span>
            <span aria-hidden="true">·</span>
            <span>{t('phrasebook.masteredSummary', { done: masteredCount, total: scopedPhrases.length })}</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setShowMinimalPairs(true)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/60 hover:bg-indigo-100 font-semibold cursor-pointer"
              title={lang === 'en' ? 'Minimal pairs: /θ/, /ð/, /æ/, /ɪ/ vs /iː/' : 'Pary minimalne: /θ/, /ð/, /æ/, /ɪ/ vs /iː/'}
            >
              <Mic className="w-3 h-3" />
              {lang === 'en' ? 'Minimal pairs' : 'Pary minimalne'}
            </button>
            <button
              type="button"
              onClick={() => setShowStrictnessModal(true)}
              className="inline-flex flex-wrap items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer underline-offset-2 hover:underline"
              title={
                lang === 'en'
                  ? 'Click to switch strictness mode or customize Red / Yellow / Green % thresholds'
                  : 'Kliknij, aby zmienić tryb rygoru lub ustawić widełki % (czerwony / żółty / zielony)'
              }
            >
              <ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />
              <span className="font-semibold">{strictnessLabel}</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] tabular-nums">
                <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                  &lt;{activeThreshold.yellowMin}%
                </span>
                <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  {activeThreshold.yellowMin}–{activeThreshold.greenMin - 1}%
                </span>
                <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  ≥{activeThreshold.greenMin}%
                </span>
              </span>
              <SlidersHorizontal className="w-3 h-3 text-indigo-500" />
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('phrasebook.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-center">
          {appearance.enablePillar1AudioCoach && (
            <button
              type="button"
              onClick={() => setShowAudioCoachModal(true)}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-teal-500 hover:opacity-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap"
              title={
                lang === 'en'
                  ? 'Pillar 1: Pocket Audio Coach (Pimsleur Hands-Free Loop)'
                  : 'Filar 1: Słuchawki w Kieszeni (Audio Coach — Styl Pimsleur bez patrzenia w ekran)'
              }
            >
              <Headphones className="w-4 h-4" />
              <span>{lang === 'en' ? '🎧 Audio Coach' : '🎧 Audio Coach'}</span>
            </button>
          )}
          {appearance.enablePillar4PreChatPriming && onStartPreChatPriming && (
            <button
              type="button"
              onClick={onStartPreChatPriming}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap"
              title={
                lang === 'en'
                  ? 'Pillar 4: 3-Phrase Mission in AI Buddy Chat'
                  : 'Filar 4: Misja 3 Zwrotów w Czacie z AI Buddy'
              }
            >
              <Flame className="w-4 h-4" />
              <span>{lang === 'en' ? '🔥 3-Phrase Chat' : '🔥 Misja 3 Zwrotów'}</span>
            </button>
          )}
          {onLaunchFastTalk && (
            <button
              type="button"
              onClick={onLaunchFastTalk}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:opacity-95 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap"
              title={
                lang === 'en'
                  ? 'Launch Fast-Talk Reflex Challenge (3s / 5s / 10s)'
                  : 'Uruchom Fast-Talk (Refleks na czas: 3s / 5s / 10s)'
              }
            >
              <Zap className="w-4 h-4" />
              <span>Fast-Talk</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="Anki / CSV"
          >
            <Download className="w-4 h-4" />
            <span>{t('phrasebook.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t('phrasebook.addBtn', { level: effectiveLevel })}</span>
          </button>
        </div>
      </div>

      {/* SRS Status Filters + Level Scope Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
          {(
            [
              { id: 'all', label: t('phrasebook.filter.all'), count: scopedPhrases.length },
              { id: 'due', label: t('phrasebook.filter.due'), count: dueCount },
              {
                id: 'learning',
                label: t('phrasebook.filter.learning'),
                count: scopedPhrases.length - masteredCount,
              },
              { id: 'mastered', label: t('phrasebook.filter.mastered'), count: masteredCount },
            ] as const
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span className="tabular-nums opacity-75">({tab.count})</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
          <button
            type="button"
            onClick={() => setShowAllLevels(false)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              !showAllLevels
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {t('phrasebook.scope.level', { level: effectiveLevel })}
          </button>
          <button
            type="button"
            onClick={() => setShowAllLevels(true)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              showAllLevels
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {t('phrasebook.scope.all')}
          </button>
        </div>
      </div>

      {/* Category Filter Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
        {categoryTabs.map(cat => {
          const isActive = categoryFilter === cat;
          const catKey = `phrasebook.cat.${cat}` as const;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer border ${
                isActive
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-indigo-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{t(catKey)}</span>
              <span className={`tabular-nums ${isActive ? 'text-indigo-100' : 'opacity-70'}`}>
                ({categoryCounts[cat] || 0})
              </span>
            </button>
          );
        })}
      </div>

      {/* Search Input + Hide English Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t('phrasebook.searchPlaceholder', { count: filtered.length })}
            className="w-full pl-11 pr-4 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600 transition-colors"
          />
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={hideEnglish}
          onClick={handleToggleHideEnglish}
          className={`min-h-[46px] px-4 py-2.5 rounded-2xl border flex items-center justify-between sm:justify-start gap-3 transition-colors cursor-pointer shrink-0 ${
            hideEnglish
              ? 'bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-400 dark:border-indigo-700 text-indigo-950 dark:text-indigo-100'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-400'
          }`}
          title={t('phrasebook.hideEnglishHint')}
        >
          <span className="flex items-center gap-2 text-xs font-semibold whitespace-nowrap">
            {hideEnglish ? (
              <EyeOff className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            ) : (
              <Eye className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <span>{t('phrasebook.hideEnglish')}</span>
          </span>
          <span
            aria-hidden="true"
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors shrink-0 ${
              hideEnglish ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                hideEnglish ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Phrase Cards List — Stable order, completed highlighted green */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 border border-slate-200/80 dark:border-slate-800 text-center text-sm text-slate-500">
          {t('phrasebook.emptyFilter')}
        </div>
      ) : (
        <div className="space-y-3">
          {visiblePhrases.map((item, index) => {
            const isMastered = item.status === 'Mastered';
            const itemLvl = getPhraseLevel(item);
            const isListeningCard = practicingId === item.id;
            const isTranscribingCard = practiceTranscribingId === item.id;
            const feedback = practiceFeedback[item.id];
            const isRedHighlight = feedback?.tier === 'red';
            const isYellowHighlight = feedback?.tier === 'yellow';
            const isGreenHighlight = feedback ? feedback.tier === 'green' : isMastered;
            const isPlayingOwnAudio = playingRecordingId === item.id;
            const isDue = isPhraseDueToday(item, todayKey);
            const editable = isCustomOrEditable(item.id);
            const isConfirmingDel = confirmDeleteId === item.id;

            const cardToneClass = isRedHighlight
              ? 'bg-rose-50/80 dark:bg-rose-950/35 border-rose-400/90 dark:border-rose-700/80'
              : isYellowHighlight
              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-400/80 dark:border-amber-700/70'
              : isGreenHighlight
              ? 'bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-400/80 dark:border-emerald-700/70'
              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-indigo-500/50';

            return (
              <div
                key={`${item.id}-${index}`}
                className={`p-5 rounded-2xl border flex flex-col gap-3 transition-colors ${cardToneClass}`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    {/* Clean unboxed metadata */}
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="font-bold text-slate-700 dark:text-slate-200">{itemLvl}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          isMastered
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'font-medium text-slate-600 dark:text-slate-300'
                        }
                      >
                        {isMastered ? t('phrasebook.knowItDone') : item.status}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{t('phrasebook.uses', { count: item.correctUses || 0 })}</span>
                      {isDue ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                            <Clock className="w-3 h-3" />
                            {t('phrasebook.dueTag')}
                          </span>
                        </>
                      ) : (
                        item.nextReviewAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{t('phrasebook.nextReview', { date: item.nextReviewAt })}</span>
                          </>
                        )
                      )}
                    </div>

                    {(() => {
                      const isManuallyRevealed = !!revealedIds[item.id];
                      const isEnglishHidden =
                        hideEnglish && !isManuallyRevealed && feedback?.tier !== 'green';
                      const headingToneClass = isRedHighlight
                        ? 'text-rose-950 dark:text-rose-100'
                        : isYellowHighlight
                        ? 'text-amber-950 dark:text-amber-100'
                        : isGreenHighlight
                        ? 'text-emerald-950 dark:text-emerald-100'
                        : 'text-slate-900 dark:text-white';

                      if (isEnglishHidden) {
                        return (
                          <>
                            <h3 className={`fb-phrase-pl text-base font-bold ${headingToneClass}`}>
                              {item.translation}
                            </h3>
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span className="text-xs text-slate-500 dark:text-slate-400 italic">
                                {t('phrasebook.sayInEnglish')}
                              </span>
                              <button
                                type="button"
                                onClick={() => toggleRevealCard(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 transition-colors cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{t('phrasebook.revealAnswer')}</span>
                              </button>
                            </div>
                          </>
                        );
                      }

                      return (
                        <>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className={`fb-phrase-en text-base font-bold ${headingToneClass}`}>
                              {item.phrase}
                            </h3>
                            {hideEnglish && isManuallyRevealed && feedback?.tier !== 'green' && (
                              <button
                                type="button"
                                onClick={() => toggleRevealCard(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-500 dark:text-slate-300 transition-colors cursor-pointer"
                              >
                                <EyeOff className="w-3 h-3" />
                                <span>{t('phrasebook.hideAnswer')}</span>
                              </button>
                            )}
                          </div>
                          <p className="fb-phrase-pl text-sm font-medium text-slate-700 dark:text-slate-300">
                            {item.translation}
                          </p>
                          {appearance.showExampleSentences && (
                            <p className="fb-phrase-example text-xs text-slate-500 dark:text-slate-400 italic">
                              "{item.example}"
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {appearance.showPronunciationButton && (
                      <button
                        type="button"
                        onClick={() => handlePracticeVoice(item, false)}
                        disabled={isTranscribingCard}
                        className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-wait ${
                          isListeningCard
                            ? 'bg-rose-500 text-white'
                            : isTranscribingCard
                            ? 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/60 hover:bg-indigo-100'
                        }`}
                      >
                        {isTranscribingCard ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>{lang === 'en' ? 'Analyzing…' : 'Analizuję…'}</span>
                          </>
                        ) : isListeningCard ? (
                          <>
                            <MicOff className="w-4 h-4" />
                            <span>{t('phrasebook.recording')}</span>
                            <span className="scale-75 origin-left">
                              <AudioLevelMeter level={micLevel} active={isListeningCard} bars={8} warnOnSilence={false} />
                            </span>
                          </>
                        ) : (
                          <>
                            <Mic className="w-4 h-4" />
                            <span>
                              {isGreenHighlight
                                ? t('phrasebook.repeatVoice')
                                : t('phrasebook.practiceVoice')}
                            </span>
                          </>
                        )}
                      </button>
                    )}

                    {/* Pillar 3: Shadowing Mode (Listen Native First -> Immediate Imitation + WPM Rhythm) */}
                    {appearance.showShadowingButton && (
                      <button
                        type="button"
                        onClick={() => handlePracticeVoice(item, true)}
                        disabled={isListeningCard}
                        className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60 hover:bg-amber-100 disabled:opacity-60"
                        title={
                          lang === 'en'
                            ? 'Shadowing Mode: Listen to native pronunciation first, then immediately repeat to measure rhythm & WPM'
                            : 'Tryb Shadowing: Najpierw odsłuchaj wzorca, a zaraz po nim powtórz z zachowaniem tempa (WPM)'
                        }
                      >
                        <Headphones className="w-3.5 h-3.5" />
                        <span>Shadowing</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onUpdatePhraseStatus?.(
                          item.id,
                          isMastered ? 'Learning' : 'Mastered'
                        )
                      }
                      className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                        isMastered
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100'
                      }`}
                    >
                      {isMastered ? (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{t('phrasebook.knowItDone')}</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          <span>{t('phrasebook.knowIt')}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        speakText(
                          item.phrase,
                          preferences.accent,
                          preferences.speechRate || 0.95,
                          preferences.selectedVoiceURI,
                          preferences.speechPitch
                        )
                      }
                      className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 transition-colors flex items-center justify-center cursor-pointer"
                      title={t('report.listen')}
                      aria-label={t('report.listen')}
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>

                    {editable && onEditPhrase && (
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-indigo-600 flex items-center justify-center transition-colors cursor-pointer"
                        title={t('phrasebook.edit')}
                        aria-label={t('phrasebook.edit')}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}

                    {editable && onDeletePhrase && (
                      isConfirmingDel ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeletePhrase(item.id);
                              setConfirmDeleteId(null);
                            }}
                            className="px-2.5 py-2 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                          >
                            {t('analytics.confirmDelete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-2 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                          >
                            {t('analytics.cancelDelete')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-rose-600 flex items-center justify-center transition-colors cursor-pointer"
                          title={t('phrasebook.delete')}
                          aria-label={t('phrasebook.delete')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Pillar 2 (3 Lego Variants) & Pillar 6 (Memory Hook & Polish Native Trap) */}
                <PhraseLowFrictionDrawer
                  item={item}
                  preferences={preferences}
                  showPillar2PatternDrill={appearance.enablePillar2PatternDrill}
                  showPillar6MemoryHooks={appearance.enablePillar6MemoryHooks}
                  onPracticePhraseSuccess={onPracticePhraseSuccess}
                />

                {/* Voice Practice Result Banner */}
                {feedback && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs space-y-2.5 animate-in fade-in ${
                      feedback.tier === 'green'
                        ? 'bg-white/90 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-100'
                        : feedback.tier === 'red'
                        ? 'bg-rose-100/80 dark:bg-rose-950/60 border-rose-400 dark:border-rose-700 text-rose-950 dark:text-rose-100'
                        : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-100'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 shrink-0" />
                        <span>
                          {feedback.tier === 'green' ? (
                            <>
                              <strong>{lang === 'en' ? 'Passed' : 'Zaliczone'} ({feedback.strictnessLabel}):</strong>{' '}
                              <em>"{feedback.transcript}"</em>
                            </>
                          ) : feedback.tier === 'red' ? (
                            <>
                              <strong>{lang === 'en' ? 'Needs improvement' : 'Do poprawy'} ({feedback.strictnessLabel}):</strong>{' '}
                              <em>"{feedback.transcript}"</em>{' '}
                              <span className="opacity-85">
                                ({lang === 'en' ? 'Red below' : 'Czerwony poniżej'} {feedback.yellowMinPct}% · {lang === 'en' ? 'Pass' : 'Zalicz'} ≥ {feedback.requiredWordPct}%)
                              </span>
                            </>
                          ) : (
                            <>
                              <strong>{lang === 'en' ? 'Almost there' : 'Blisko'} ({feedback.strictnessLabel}):</strong>{' '}
                              <em>"{feedback.transcript}"</em>{' '}
                              <span className="opacity-85">
                                ({feedback.failedByStt
                                  ? lang === 'en'
                                    ? `Speak clearer — STT ≥ ${feedback.requiredSttPct}%`
                                    : `Powiedz wyraźniej — STT ≥ ${feedback.requiredSttPct}%`
                                  : `${lang === 'en' ? 'Pass' : 'Zalicz'} ≥ ${feedback.requiredWordPct}% / STT ≥ ${feedback.requiredSttPct}%`})
                              </span>
                            </>
                          )}
                        </span>
                      </div>

                      {feedback.audioUrl && (
                        <button
                          type="button"
                          onClick={() => handleCompareAB(item)}
                          className="px-2 py-1.5 rounded-lg text-[11px] font-bold border border-current/30 hover:bg-current/10 flex items-center gap-1 cursor-pointer"
                          title={lang === 'en' ? 'Native model, then your voice' : 'Wzorzec native, potem Twój głos'}
                        >
                          <Headphones className="w-3 h-3" />
                          {lang === 'en' ? 'A/B' : 'A/B'}
                        </button>
                      )}

                      {feedback.audioUrl && (
                        <button
                          type="button"
                          onClick={() => handleTogglePlayRecording(item.id, feedback.audioUrl!)}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isPlayingOwnAudio
                              ? 'bg-rose-600 text-white'
                              : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                          }`}
                        >
                          {isPlayingOwnAudio ? (
                            <>
                              <Square className="w-3 h-3 fill-current" />
                              <span>{lang === 'en' ? 'Stop' : 'Zatrzymaj'}</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3 fill-current" />
                              <span>{lang === 'en' ? 'Play my voice' : 'Odsłuchaj siebie'}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] tabular-nums">
                      <span className="font-bold">
                        {lang === 'en' ? 'Word accuracy' : 'Dokładność słów'}: {feedback.wordAccuracy}%
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {lang === 'en' ? 'Overall' : 'Ocena'}: {feedback.speakingConfidence}% ({feedback.confidenceLabel})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        title={
                          lang === 'en'
                            ? 'STT (Speech-to-Text): how clearly the browser recognized your speech sounds'
                            : 'STT (Speech-to-Text): pewność, z jaką przeglądarka rozpoznała dźwięk Twojej mowy'
                        }
                        className="underline decoration-dotted underline-offset-2 cursor-help"
                      >
                        {lang === 'en' ? 'Speech clarity (STT)' : 'Wyraźność mowy (STT)'}: {feedback.sttConfidence}%
                      </span>
                    </div>

                    {/* Per-word pronunciation chips (hit / close / miss) */}
                    {feedback.wordScores && feedback.wordScores.words.length > 0 && (
                      <div className="pt-2 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide opacity-70">
                          <span>{lang === 'en' ? 'Word by word' : 'Słowo po słowie'}</span>
                          <span className="tabular-nums">
                            {feedback.wordScores.hits}
                            {lang === 'en' ? ' ok · ' : ' ok · '}
                            {feedback.wordScores.close}
                            {lang === 'en' ? ' close · ' : ' blisko · '}
                            {feedback.wordScores.misses}
                            {lang === 'en' ? ' missed' : ' brak'}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {feedback.wordScores.words.map((wordScore, idx) => (
                            <span
                              key={`${wordScore.word}-${idx}`}
                              title={
                                wordScore.heard
                                  ? `${lang === 'en' ? 'heard' : 'usłyszano'}: ${wordScore.heard}`
                                  : lang === 'en'
                                  ? 'not detected'
                                  : 'nie wykryto'
                              }
                              className={`px-1.5 py-0.5 rounded-md text-[11px] font-medium border ${
                                wordScore.status === 'hit'
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                  : wordScore.status === 'close'
                                  ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                                  : 'bg-rose-50 dark:bg-rose-950/60 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 line-through decoration-2'
                              }`}
                            >
                              {wordScore.word}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Pillar 3: Shadowing Rhythm & Tempo WPM Comparison Bar */}
                    {typeof feedback.userWpm === 'number' && typeof feedback.nativeTargetWpm === 'number' && (
                      <div className="pt-2 border-t border-current/15 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-bold flex items-center gap-1.5">
                            <Headphones className="w-3.5 h-3.5" />
                            <span>
                              {feedback.isShadowing
                                ? lang === 'en'
                                  ? 'Shadowing Rhythm & Pace:'
                                  : 'Shadowing — Rytm i Tempo WPM:'
                                : lang === 'en'
                                ? 'Speaking Pace (WPM):'
                                : 'Tempo wymowy (WPM):'}
                            </span>
                          </span>
                          <span>
                            {lang === 'en' ? 'Your pace:' : 'Twoje tempo:'}{' '}
                            <strong>{feedback.userWpm} WPM</strong> ·{' '}
                            {lang === 'en' ? 'Native target:' : 'Wzorzec Native:'}{' '}
                            <strong>{feedback.nativeTargetWpm} WPM</strong> (
                            {feedback.rhythmAccuracy ?? 85}%{' '}
                            {lang === 'en' ? 'rhythm match' : 'zgodności rytmu'})
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-indigo-600 dark:bg-indigo-400 rounded-full transition-all"
                            style={{ width: `${feedback.rhythmAccuracy ?? 85}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Smooth pagination footer when more phrases match */}
          {filtered.length > visibleCount && (
            <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-3 px-1">
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {t('phrasebook.showingCount', {
                  shown: visiblePhrases.length,
                  total: filtered.length,
                })}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setVisibleCount(prev => prev + 40)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('phrasebook.showMore', {
                    step: Math.min(40, filtered.length - visibleCount),
                  })}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(filtered.length)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('phrasebook.showAll', { total: filtered.length })}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Phrase Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 max-w-md w-full border border-slate-200 dark:border-slate-800 shadow-2xl space-y-5 animate-in zoom-in-95">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {editingPhraseId
                  ? t('phrasebook.modalEditTitle')
                  : t('phrasebook.modalAddTitle', { level: effectiveLevel })}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowModal(false);
                  setEditingPhraseId(null);
                  setTranslateHint('');
                }}
                className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                {t('topics.cancel')}
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-500">
                    {t('phrasebook.phraseLabel')}
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoTranslateNew}
                    disabled={!newPhraseText.trim() || isTranslatingNew}
                    className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    {isTranslatingNew ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>{t('phrasebook.translating')}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        <span>{t('phrasebook.translateAi')}</span>
                      </>
                    )}
                  </button>
                </div>
                <input
                  type="text"
                  value={newPhraseText}
                  onChange={e => setNewPhraseText(e.target.value)}
                  placeholder="e.g. I'm keeping my fingers crossed."
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">
                  {t('phrasebook.translationLabel')}
                </label>
                <input
                  type="text"
                  value={newPhraseTranslation}
                  onChange={e => setNewPhraseTranslation(e.target.value)}
                  placeholder="np. Trzymam kciuki."
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600"
                />
                {translateHint && (
                  <p className="text-[11px] text-indigo-600 dark:text-indigo-400 mt-1">
                    {translateHint}
                  </p>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">
                  {t('phrasebook.exampleLabel')}
                </label>
                <input
                  type="text"
                  value={newPhraseExample}
                  onChange={e => setNewPhraseExample(e.target.value)}
                  placeholder="e.g. I'm keeping my fingers crossed for your interview!"
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">
                  {t('phrasebook.categoryLabel')}
                </label>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value as any)}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white outline-none focus:border-indigo-600"
                >
                  <option value="Everyday">Everyday</option>
                  <option value="Business">Business</option>
                  <option value="Travel">Travel</option>
                  <option value="Social">Social</option>
                  <option value="Work">Work</option>
                  <option value="Personal">Personal</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={isTranslatingNew || !newPhraseText.trim()}
                className="w-full min-h-[46px] py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {isTranslatingNew ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t('phrasebook.savingBtn')}</span>
                  </>
                ) : (
                  <span>
                    {editingPhraseId
                      ? t('phrasebook.saveEdit')
                      : t('phrasebook.saveBtn', { level: effectiveLevel })}
                  </span>
                )}
              </button>
            </form>
          </div>
        </div>
      )}
      {/* Strictness Mode & Color Thresholds Modal */}
      <MinimalPairsDrill
        open={showMinimalPairs}
        preferences={preferences}
        onClose={() => setShowMinimalPairs(false)}
      />

      {showStrictnessModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowStrictnessModal(false)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-7 max-w-lg w-full max-h-[90vh] overflow-y-auto border border-slate-200 dark:border-slate-800 shadow-2xl space-y-5 animate-in zoom-in-95"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {lang === 'en'
                    ? 'Strictness & Color Thresholds'
                    : 'Tryb rygoru i widełki kolorów'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {lang === 'en'
                    ? 'Select a mode and customize exact % ranges for Red, Yellow, and Green feedback.'
                    : 'Wybierz tryb i ustaw własne widełki procentowe dla koloru czerwonego, żółtego i zielonego.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStrictnessModal(false)}
                className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center justify-center cursor-pointer"
                aria-label={lang === 'en' ? 'Close' : 'Zamknij'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <StrictnessThresholdsEditor
              activeMode={activeExaminerLevel}
              thresholds={resolvedThresholds}
              onSelectMode={handleSelectExaminerMode}
              onChangeThreshold={handleChangeThreshold}
              onResetMode={handleResetThresholdMode}
              showModeTabs={true}
            />

            <button
              type="button"
              onClick={() => setShowStrictnessModal(false)}
              className="w-full min-h-[44px] py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-colors cursor-pointer"
            >
              {lang === 'en' ? 'Done' : 'Gotowe'}
            </button>
          </div>
        </div>
      )}

      {/* Pillar 1: Hands-Free Audio Coach Modal (Pimsleur Style) */}
      <HandsFreeAudioCoachModal
        isOpen={showAudioCoachModal}
        onClose={() => setShowAudioCoachModal(false)}
        phrases={scopedPhrases}
        preferences={preferences}
        onPracticePhraseSuccess={onPracticePhraseSuccess}
        onFinishAudioSession={onFinishAudioSession}
      />
    </div>
  );
};
