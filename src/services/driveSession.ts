/**
 * Imperative session controller for Drive Mode.
 *
 * The audio engine is callback-based (speakText, UtteranceRecorder), so a plain
 * async loop is easier to reason about than effects. Dependencies are injected,
 * which lets validate-p5.ts run a full session without a browser or a mic.
 *
 * Invariants:
 *  - at most 2 repeat requests per item (3 attempts total),
 *  - a pause never consumes an attempt and never speaks over the pause,
 *  - finish() runs exactly once per session,
 *  - skipped items are not counted as missed.
 */

import {
  buildSessionResult,
  evaluateAnswer,
  parseDriveCommand,
  pickPraise,
  summarize
} from './driveEngine';
import {
  DEFAULT_DRIVE_CONFIG,
  type DriveConfig,
  type DriveItem,
  type DriveItemResult,
  type DrivePauseReason,
  type DrivePhase,
  type DrivePublicState,
  type DriveSessionResult
} from '../types/drive';

export interface DriveListenResult {
  transcript: string;
}

export interface DriveSessionDeps {
  speakPl(text: string, rate: number): Promise<void>;
  speakEn(text: string, rate: number): Promise<void>;
  listen(options: { maxMs: number; onLevel?: (level: number) => void }): Promise<DriveListenResult | null>;
  stopListening(): void;
  cancelSpeech(): void;
  chime(kind: 'prompt' | 'ok' | 'retry' | 'miss'): void;
  now(): number;
  onState(state: DrivePublicState): void;
  onFinish(result: DriveSessionResult): void;
}

const IDLE_STATE: DrivePublicState = {
  phase: 'idle',
  index: 0,
  total: 0,
  attempt: 0,
  promptPl: '',
  english: '',
  heard: '',
  micLevel: 0,
  deadlineAt: 0
};

export class DriveSession {
  private deps: DriveSessionDeps;
  private config: DriveConfig = { ...DEFAULT_DRIVE_CONFIG };
  private items: DriveItem[] = [];
  private state: DrivePublicState = { ...IDLE_STATE };
  private runId = 0;
  private paused = false;
  private pauseReason: DrivePauseReason | undefined;
  private phaseBeforePause: DrivePhase = 'prompt';
  private skipRequested = false;
  private repeatRequested = false;
  private lastPraiseIndex = -1;
  private startedAt = 0;
  private results: DriveItemResult[] = [];
  private finished = false;

  constructor(deps: DriveSessionDeps) {
    this.deps = deps;
  }

  getState(): DrivePublicState {
    return this.state;
  }

  getConfig(): DriveConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<DriveConfig>): void {
    this.config = { ...this.config, ...patch };
  }

  async start(items: DriveItem[], config?: Partial<DriveConfig>): Promise<void> {
    this.stopInternal();
    if (config) this.updateConfig(config);
    if (items.length === 0) return;

    this.items = items.slice(0, 30);
    this.results = [];
    this.startedAt = this.deps.now();
    this.paused = false;
    this.pauseReason = undefined;
    this.lastPraiseIndex = -1;
    this.finished = false;
    this.skipRequested = false;
    this.repeatRequested = false;
    const runId = ++this.runId;

    this.setState({
      phase: 'prompt',
      index: 0,
      total: this.items.length,
      attempt: 0,
      promptPl: this.items[0].polish,
      english: this.items[0].english,
      heard: '',
      micLevel: 0,
      deadlineAt: 0
    });
    this.deps.chime('prompt');

    void this.run(runId);
  }

  /** Ends the session; calling it after a natural finish is a no-op. */
  stop(): void {
    if (this.finished) return;
    this.stopInternal();
    this.finish();
  }

  pause(reason: DrivePauseReason): void {
    if (this.state.phase === 'idle' || this.state.phase === 'finished') return;
    if (!this.paused) this.phaseBeforePause = this.state.phase;
    this.paused = true;
    this.pauseReason = reason;
    // Resolvers settle pending speak/listen promises immediately (see hook).
    this.deps.stopListening();
    this.deps.cancelSpeech();
    this.setState({ ...this.state, phase: 'paused', pauseReason: reason, micLevel: 0 });
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.pauseReason = undefined;
    const phase = this.phaseBeforePause === 'paused' ? 'answer' : this.phaseBeforePause;
    this.setState({ ...this.state, phase, pauseReason: undefined });
  }

  skip(): void {
    this.skipRequested = true;
  }

  repeatPrompt(): void {
    this.repeatRequested = true;
  }

  /* ---------------------------------------------------------------- */

  private stopInternal(): void {
    this.runId += 1;
    this.paused = false;
    this.deps.stopListening();
    this.deps.cancelSpeech();
  }

  private setState(state: DrivePublicState): void {
    this.state = state;
    this.deps.onState(state);
  }

  private waitWhilePaused(runId: number): Promise<void> {
    return new Promise(resolve => {
      const tick = () => {
        if (!this.paused || runId !== this.runId) return resolve();
        setTimeout(tick, 200);
      };
      tick();
    });
  }

  /** True when the run may continue: same session, not paused. */
  private async gate(runId: number): Promise<boolean> {
    if (runId !== this.runId) return false;
    if (this.paused) await this.waitWhilePaused(runId);
    return runId === this.runId && !this.paused;
  }

  private outOfTime(): boolean {
    return this.deps.now() - this.startedAt > this.config.sessionLimitMs;
  }

  private async run(runId: number): Promise<void> {
    for (let index = 0; index < this.items.length; index++) {
      if (runId !== this.runId) return;
      if (this.outOfTime()) break;

      const item = this.items[index];
      const attempts: DriveItemResult['attempts'] = [];
      let skipped = false;
      let result: DriveItemResult['result'] = 'missed';

      this.setState({
        phase: 'prompt',
        index,
        total: this.items.length,
        attempt: 0,
        promptPl: item.polish,
        english: item.english,
        heard: '',
        micLevel: 0,
        deadlineAt: 0
      });

      this.deps.chime('prompt');
      await this.deps.speakPl(item.polish, this.config.promptRate);
      if (!(await this.gate(runId))) return;

      for (let attempt = 0; attempt <= 2; attempt++) {
        // Buttons/voice may have set flags while the previous audio was playing.
        if (this.skipRequested) {
          this.skipRequested = false;
          skipped = true;
          break;
        }
        if (this.repeatRequested) {
          this.repeatRequested = false;
          await this.deps.speakPl(item.polish, this.config.promptRate);
          if (!(await this.gate(runId))) return;
          attempt -= 1;
          continue;
        }

        // Shadow mode: play the model first, then the learner echoes it.
        if (this.config.mode === 'shadow' && attempt === 0) {
          await this.deps.speakEn(item.english, this.config.modelRate);
          if (!(await this.gate(runId))) return;
        }

        this.setState({
          ...this.state,
          phase: 'answer',
          attempt: attempt as 0 | 1 | 2,
          heard: '',
          deadlineAt: this.deps.now() + this.config.answerWindowMs
        });

        const heard = await this.deps.listen({
          maxMs: this.config.answerWindowMs,
          onLevel: level => {
            if (runId !== this.runId || this.paused) return;
            this.deps.onState({ ...this.state, micLevel: level });
          }
        });
        if (runId !== this.runId) return;

        // A pause cancels the listen; it must not cost an attempt.
        if (this.paused) {
          if (!(await this.gate(runId))) return;
          attempt -= 1;
          continue;
        }
        if (this.outOfTime()) break;

        if (this.skipRequested) {
          this.skipRequested = false;
          skipped = true;
          break;
        }
        if (this.repeatRequested) {
          this.repeatRequested = false;
          await this.deps.speakPl(item.polish, this.config.promptRate);
          if (!(await this.gate(runId))) return;
          attempt -= 1;
          continue;
        }

        const transcript = heard?.transcript?.trim() || '';
        this.setState({ ...this.state, heard: transcript, micLevel: 0 });

        if (transcript && this.config.voiceCommands) {
          const command = parseDriveCommand(transcript, item.english);
          if (command === 'stop') {
            this.finish();
            return;
          }
          if (command === 'skip') {
            skipped = true;
            break;
          }
          if (command === 'repeat') {
            await this.deps.speakPl(item.polish, this.config.promptRate);
            if (!(await this.gate(runId))) return;
            attempt -= 1;
            continue;
          }
          if (command === 'slower') {
            this.config.promptRate = Math.max(0.8, this.config.promptRate - 0.05);
            await this.deps.speakPl(item.polish, this.config.promptRate);
            if (!(await this.gate(runId))) return;
            attempt -= 1;
            continue;
          }
          if (command === 'louder') {
            await this.deps.speakPl('Głośniej', this.config.promptRate);
            if (!(await this.gate(runId))) return;
            attempt -= 1;
            continue;
          }
        }

        const evaluation = evaluateAnswer(item.english, transcript);
        attempts.push({ transcript, verdict: evaluation.verdict, ratio: evaluation.ratio, attempt: attempt as 0 | 1 | 2 });

        if (evaluation.verdict === 'ok') {
          this.deps.chime('ok');
          const praise = pickPraise(this.lastPraiseIndex);
          this.lastPraiseIndex = praise.index;
          this.setState({ ...this.state, phase: 'praise' });
          await this.deps.speakPl(praise.text, this.config.promptRate);
          if (!(await this.gate(runId))) return;
          result = attempt === 0 ? 'first' : 'repeat';
          break;
        }

        if (attempt < 2) {
          this.deps.chime('retry');
          this.setState({ ...this.state, phase: 'correct', attempt: (attempt + 1) as 1 | 2 });
          await this.deps.speakPl(
            attempt === 0 ? 'Posłuchaj i powtórz.' : 'Jeszcze raz. Posłuchaj i powtórz.',
            this.config.promptRate
          );
          if (!(await this.gate(runId))) return;
          await this.deps.speakEn(item.english, this.config.modelRate);
          if (!(await this.gate(runId))) return;
          continue;
        }

        this.deps.chime('miss');
        this.setState({ ...this.state, phase: 'missed' });
        await this.deps.speakPl('Zapamiętaj to zdanie.', this.config.promptRate);
        if (!(await this.gate(runId))) return;
        await this.deps.speakEn(item.english, this.config.modelRate);
        if (!(await this.gate(runId))) return;
        result = 'missed';
        break;
      }

      if (runId !== this.runId) return;
      if (!skipped) this.results.push({ phraseId: item.phraseId, attempts, result });
    }

    if (runId === this.runId && !this.finished) this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    const finishedAt = this.deps.now();
    const result = buildSessionResult({
      id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `drive-${finishedAt}`,
      startedAt: this.startedAt || finishedAt,
      finishedAt,
      mode: this.config.mode,
      items: this.results
    });
    this.setState({ ...IDLE_STATE, phase: 'finished', total: this.items.length, result });
    this.deps.onFinish(result);
  }
}

/** One-line Polish summary used by the narrator after a session. */
export function driveSummaryText(result: DriveSessionResult): string {
  const summary = summarize(result.items);
  return summary.spokenPl;
}
