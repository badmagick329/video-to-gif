// The running export as the Exports tab's running card and the footer's progress bar show it:
// where each ticked file type is, the overall progress, and the time left.
import type { ExportOutput } from '../../ipc/export';
import { fileTypeInfo, type FileType } from './output-settings';

/** The running export, from Export until `run_export` resolves. */
export type ExportRun = {
  /** The ticked file types in run order. */
  fileTypes: readonly FileType[];
  /** The one being made, or the last one once all have settled. */
  fileType: FileType;
  /** From 0 to 1 for that file type. */
  done: number;
  /** `Date.now()` at Export, and when the file type being made started. */
  startedAt: number;
  fileTypeStartedAt: number;
  /** Each file type that has settled, with how. */
  settled: Partial<Record<FileType, ExportOutput>>;
  /** The size estimate each file type had at Export, in bytes, where one was ready. */
  estimates: Partial<Record<FileType, number>>;
  cancelling: boolean;
};

/** Where one file type is in the run, for its row in the running card. */
export type RunRow =
  | { state: 'running'; done: number; secondsLeft: number | null; estimate?: number }
  | { state: 'queued' }
  | ExportOutput;

export function runRow(run: ExportRun, fileType: FileType, now: number): RunRow {
  const settled = run.settled[fileType];
  if (settled) return settled;
  if (fileType !== run.fileType) return { state: 'queued' };
  return {
    state: 'running',
    done: run.done,
    secondsLeft: secondsLeft(run.done, now - run.fileTypeStartedAt),
    estimate: run.estimates[fileType],
  };
}

/**
 * Seconds until the file type being made finishes, from its pace so far, or null while there is
 * too little to go on: under 2% done or under a second in, the guess swings wildly.
 */
export function secondsLeft(done: number, elapsedMs: number): number | null {
  if (done < 0.02 || elapsedMs < 1000) return null;
  return ((elapsedMs / 1000) * (1 - done)) / done;
}

/** `6.1 s left`, or `1:05 left` past a minute. */
export function formatSecondsLeft(seconds: number): string {
  return seconds < 60
    ? `${seconds.toFixed(1)} s left`
    : `${formatMinutes(Math.round(seconds))} left`;
}

/** Whole seconds as `m:ss`. */
export function formatMinutes(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The whole run's progress from 0 to 1: settled file types count in full. */
export function overallProgress(run: ExportRun): number {
  const settled = run.fileTypes.filter((type) => run.settled[type]).length;
  const running = run.settled[run.fileType] ? 0 : run.done;
  return Math.min(1, (settled + running) / run.fileTypes.length);
}

/** The footer bar's words: `Making WebP (2 of 3) · 42%`. */
export function progressText(run: ExportRun): string {
  const label = fileTypeInfo[run.fileType].label;
  const total = run.fileTypes.length;
  const index = Math.max(0, run.fileTypes.indexOf(run.fileType));
  const count = total > 1 ? ` (${index + 1} of ${total})` : '';
  // A GIF's palette pass reads every frame before the first is written.
  if (run.done === 0)
    return `Making ${label}${count}${run.fileType === 'gif' ? ', analysing colours' : ''}…`;
  return `Making ${label}${count} · ${Math.round(run.done * 100)}%`;
}
