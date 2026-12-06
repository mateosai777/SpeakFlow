import React, { useState, useEffect, useMemo } from 'react';
import {
  Award,
  Flame,
  Clock,
  TrendingUp,
  FileText,
  ChevronRight,
  Gauge,
  Mic,
  AlertCircle,
  Trash2,
  MessageSquarePlus
} from 'lucide-react';
import { ConversationSession, DailyStats, SessionMistake, UserPreferences } from '../types';
import { ReportView } from '../components/ReportView';
import { useLanguage } from '../i18n/LanguageContext';
import { computeSpeakingMetrics } from '../services/speakingMetrics';

interface AnalyticsViewProps {
  stats: DailyStats;
  preferences: UserPreferences;
  sessions: ConversationSession[];
  initialSelectedSessionId?: string | null;
  existingPhraseKeys?: Set<string>;
  onDeleteSession?: (sessionId: string) => void;
  onSavePhraseFromReport?: (item: { phrase: string; translation: string; example: string }) => void;
  onPracticeMistakes?: (sessionTitle: string, mistakes: SessionMistake[]) => void;
  onStartConversation?: () => void;
}

type TrendMetric = 'score' | 'wpm' | 'mistakes';

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  stats,
  preferences,
  sessions,
  initialSelectedSessionId,
  existingPhraseKeys,
  onDeleteSession,
  onSavePhraseFromReport,
  onPracticeMistakes,
  onStartConversation,
}) => {
  const { t } = useLanguage();
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSelectedSessionId || sessions[0]?.id || null
  );
  const [trendMetric, setTrendMetric] = useState<TrendMetric>('score');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedSessionId) {
      setSelectedSessionId(initialSelectedSessionId);
    }
  }, [initialSelectedSessionId]);

  const activeSession = sessions.find(s => s.id === selectedSessionId) || sessions[0] || null;

  // Real summed conversation duration from saved sessions
  const totalTalkMinutes = useMemo(
    () => sessions.reduce((acc, s) => acc + (Number(s.durationMinutes) || 0), 0),
    [sessions]
  );

  const speaking = useMemo(() => computeSpeakingMetrics(sessions, 30), [sessions]);
  const wpmTrendPoints = useMemo(() => {
    const pts = speaking.trend;
    if (pts.length < 2) return '';
    const max = Math.max(...pts.map(p => p.wpm), 1);
    return pts
      .map((p, i) => `${(i / (pts.length - 1)) * 100},${100 - (p.wpm / max) * 100}`)
      .join(' ');
  }, [speaking.trend]);

  // Chronological chart data (oldest -> newest, up to last 12 sessions)
  const chartPoints = useMemo(() => {
    const ordered = [...sessions].slice(0, 12).reverse();
    return ordered.map((s, idx) => ({
      id: s.id,
      index: idx,
      shortDate: (s.date || '').split(' ')[0].slice(5) || `#${idx + 1}`,
      title: s.title,
      score: Math.max(0, Math.min(100, s.overallScore || 0)),
      wpm: Math.max(0, s.avgWpm || 0),
      mistakes: Array.isArray(s.mistakes) ? s.mistakes.length : 0,
    }));
  }, [sessions]);

  const chartMax = useMemo(() => {
    if (trendMetric === 'score') return 100;
    if (trendMetric === 'wpm') {
      return Math.max(160, ...chartPoints.map(p => p.wpm + 15));
    }
    return Math.max(6, ...chartPoints.map(p => p.mistakes + 2));
  }, [chartPoints, trendMetric]);

  const svgWidth = 640;
  const svgHeight = 190;
  const padL = 36;
  const padR = 20;
  const padT = 18;
  const padB = 28;
  const innerW = svgWidth - padL - padR;
  const innerH = svgHeight - padT - padB;

  const plotted = chartPoints.map((pt, i) => {
    const val = pt[trendMetric];
    const x =
      chartPoints.length === 1
        ? padL + innerW / 2
        : padL + (i / (chartPoints.length - 1)) * innerW;
    const y = padT + innerH - (val / chartMax) * innerH;
    return { ...pt, x, y, val };
  });

  const polylinePoints = plotted.map(p => `${p.x},${p.y}`).join(' ');
  const strokeColor =
    trendMetric === 'score'
      ? '#0891b2'
      : trendMetric === 'wpm'
      ? '#0d9488'
      : '#e11d48';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-24 space-y-6">
      <div className="space-y-1">
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
          {t('analytics.title')}
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {t('analytics.subtitle')}
        </p>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-50 dark:bg-orange-950/50 text-orange-600 flex items-center justify-center shrink-0">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
              {t('dash.stat.days', { count: stats.streakDays })}
            </div>
            <div className="text-xs text-slate-500 font-medium">{t('analytics.stat.streak')}</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
              {totalTalkMinutes} min
            </div>
            <div className="text-xs text-slate-500 font-medium">{t('analytics.stat.talkTime')}</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-600 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.phrasesMastered}
            </div>
            <div className="text-xs text-slate-500 font-medium">{t('analytics.stat.mastered')}</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.confidenceScore}/100
            </div>
            <div className="text-xs text-slate-500 font-medium">{t('analytics.stat.confidence')}</div>
          </div>
        </div>
      </div>

      {/* Speaking metrics (30 days) — WPM, fillers, active vocabulary, trend */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {t('analytics.speakingTitle')}
          </h3>
          <span className="text-[11px] text-slate-400">
            {speaking.sessions} {t('analytics.sessionsShort')}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {speaking.avgWpm}
            </div>
            <div className="text-[11px] text-slate-500">
              {t('analytics.metricWpm')}
              {speaking.wpmDelta !== 0 && (
                <span className={speaking.wpmDelta > 0 ? ' text-emerald-600' : ' text-rose-600'}>
                  {' '}
                  {speaking.wpmDelta > 0 ? '+' : ''}
                  {speaking.wpmDelta}
                </span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {speaking.fillerRate}%
            </div>
            <div className="text-[11px] text-slate-500">{t('analytics.metricFillers')}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {speaking.uniqueWords}
            </div>
            <div className="text-[11px] text-slate-500">{t('analytics.metricActiveWords')}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
              {speaking.totalMinutes}
            </div>
            <div className="text-[11px] text-slate-500">{t('analytics.metricMinutes')}</div>
          </div>
        </div>
        {wpmTrendPoints && (
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-500">{t('analytics.wpmTrend')}</div>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-20">
              <polyline
                points={wpmTrendPoints}
                fill="none"
                stroke="#0891b2"
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
              />
            </svg>
          </div>
        )}
      </div>

      {/* Empty State when no sessions */}
      {sessions.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-8 sm:p-10 border border-slate-200/80 dark:border-slate-800 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            <MessageSquarePlus className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {t('analytics.emptyTitle')}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {t('analytics.emptyDesc')}
            </p>
          </div>
          {onStartConversation && (
            <button
              type="button"
              onClick={onStartConversation}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <span>{t('analytics.startFirst')}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Progress Trend Chart (Responsive SVG) */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {t('analytics.trendTitle')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('analytics.trendSubtitle')}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 self-start">
                {(
                  [
                    { id: 'score', label: t('analytics.metric.score') },
                    { id: 'wpm', label: t('analytics.metric.wpm') },
                    { id: 'mistakes', label: t('analytics.metric.mistakes') },
                  ] as const
                ).map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTrendMetric(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      trendMetric === tab.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                className="w-full min-w-[320px] h-48 select-none"
                role="img"
                aria-label={t('analytics.trendTitle')}
              >
                {/* Horizontal reference gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map(ratio => {
                  const y = padT + innerH * (1 - ratio);
                  const tickVal = Math.round(chartMax * ratio);
                  return (
                    <g key={ratio}>
                      <line
                        x1={padL}
                        x2={svgWidth - padR}
                        y1={y}
                        y2={y}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-400 text-[10px] font-mono"
                      >
                        {tickVal}
                      </text>
                    </g>
                  );
                })}

                {/* Trend line */}
                {plotted.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylinePoints}
                  />
                )}

                {/* Interactive points */}
                {plotted.map(pt => {
                  const isActive = activeSession?.id === pt.id;
                  return (
                    <g
                      key={pt.id}
                      className="cursor-pointer"
                      onClick={() => setSelectedSessionId(pt.id)}
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 7 : 5}
                        fill={strokeColor}
                        className="transition-all"
                      />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 12 : 10}
                        fill="transparent"
                      />
                      <text
                        x={pt.x}
                        y={pt.y - 10}
                        textAnchor="middle"
                        className="fill-slate-700 dark:fill-slate-200 text-[10px] font-bold font-mono"
                      >
                        {pt.val}
                        {trendMetric === 'score' ? '%' : ''}
                      </text>
                      <text
                        x={pt.x}
                        y={svgHeight - 8}
                        textAnchor="middle"
                        className="fill-slate-400 text-[10px] font-mono"
                      >
                        {pt.shortDate}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Session History List */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-indigo-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {t('analytics.sessionsTitle')}
                </h3>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {t('analytics.sessionsCount', { count: sessions.length })}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sessions.map(sess => {
                const isSelected = activeSession?.id === sess.id;
                const isConfirming = confirmDeleteId === sess.id;
                return (
                  <div
                    key={sess.id}
                    className={`p-4 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/35'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSessionId(sess.id)}
                      className="flex-1 min-w-0 text-left space-y-1.5 cursor-pointer"
                    >
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span>{sess.date}</span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase font-semibold text-indigo-600 dark:text-indigo-400">
                          {sess.examinerLevel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{sess.durationMinutes} min</span>
                      </div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {sess.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
                          {t('analytics.mistakesCount', { count: sess.mistakes.length })}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Gauge className="w-3.5 h-3.5 text-indigo-500" />
                          {sess.avgWpm} WPM
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Mic className="w-3.5 h-3.5 text-teal-500" />
                          {sess.avgConfidence}% STT
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right tabular-nums">
                        <div className="text-lg font-extrabold text-indigo-600 dark:text-indigo-400">
                          {sess.overallScore}%
                        </div>
                        <div className="text-[11px] text-slate-400">{t('analytics.scoreLabel')}</div>
                      </div>

                      {onDeleteSession && (
                        isConfirming ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteSession(sess.id);
                                setConfirmDeleteId(null);
                              }}
                              className="px-2 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              {t('analytics.confirmDelete')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold cursor-pointer"
                            >
                              {t('analytics.cancelDelete')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(sess.id)}
                            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            title={t('analytics.deleteSession')}
                            aria-label={t('analytics.deleteSession')}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Session Detailed Report */}
          {activeSession && (
            <ReportView
              session={activeSession}
              preferences={preferences}
              existingPhraseKeys={existingPhraseKeys}
              onSavePhraseFromReport={onSavePhraseFromReport}
              onPracticeMistakes={onPracticeMistakes}
            />
          )}
        </>
      )}
    </div>
  );
};
