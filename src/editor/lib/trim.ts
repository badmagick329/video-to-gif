import { Selection } from './types';

/** Formats seconds as `m:ss.cc`, the form the typed In and Out fields accept. */
export function formatTime(seconds: number): string {
  const centiseconds = Math.round(Math.max(0, seconds) * 100);
  const minutes = Math.floor(centiseconds / 6000);
  const rest = (centiseconds % 6000) / 100;
  return `${minutes}:${rest < 10 ? '0' : ''}${rest.toFixed(2)}`;
}

/** Accepts `m:ss.cc`, `h:mm:ss` or plain seconds; returns null for anything else. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(':');
  if (
    parts.length > 3 ||
    parts.some((part) => !/^\d+(\.\d*)?$|^\.\d+$/.test(part))
  )
    return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * The frame boundary nearest `seconds`. Pointer edits on the timeline land on frames, so a handle
 * placed with the mouse sits exactly where a frame starts, which is the frame the player shows
 * there and the one export keeps (*Trim* in the architecture doc).
 */
export function snapToFrame(seconds: number, frameSeconds: number) {
  // Dividing by the rate gives k / rate correctly rounded, where k × frameSeconds drifts off it.
  const rate = 1 / frameSeconds;
  return Math.round(seconds * rate) / rate;
}

/** One frame, or the whole source when the source is shorter than a frame. */
export function shortestSelection(total: number, frameSeconds: number) {
  return Math.min(frameSeconds, total);
}

export function setSelectionStart(
  selection: Selection,
  start: number,
  total: number,
  frameSeconds: number
): Selection {
  const shortest = shortestSelection(total, frameSeconds);
  return {
    start: clamp(start, 0, Math.max(0, selection.end - shortest)),
    end: selection.end,
  };
}

export function setSelectionEnd(
  selection: Selection,
  end: number,
  total: number,
  frameSeconds: number
): Selection {
  const shortest = shortestSelection(total, frameSeconds);
  return {
    start: selection.start,
    end: clamp(end, Math.min(total, selection.start + shortest), total),
  };
}

/** Moves the span as a whole, keeping its length and stopping at the source's edges. */
export function moveSelection(
  selection: Selection,
  delta: number,
  total: number
): Selection {
  const length = selection.end - selection.start;
  const start = clamp(selection.start + delta, 0, total - length);
  return { start, end: start + length };
}

/**
 * A selection covering the whole source is stored as no trim, so export
 * skips the seek and duration arguments exactly as it did before any edit.
 */
export function toSelection(
  selection: Selection,
  total: number
): Selection | undefined {
  return selection.start <= 0 && selection.end >= total
    ? undefined
    : { start: selection.start, end: selection.end };
}
