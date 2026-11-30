import { useEffect, useRef, useState } from 'react';

import { exportCommand, isExportError, type ExportCommand } from '../ipc/export';
import { fileTypeOrder } from './lib/output-settings';
import { startFailure, type ExportNotice } from './useExport';
import {
  ESTIMATE_SETTLE_MS,
  exportRequest,
  type EstimateInput,
} from './useSizeEstimate';

/** What the Command tab shows. */
export type ExportCommands =
  | { state: 'loading' }
  | {
      state: 'ready';
      /** One per ticked file type, in run order. */
      commands: ExportCommand[];
      /** The request carried a caption image, so the commands name `{captions}`. */
      captions: boolean;
      /** For earlier settings; the commands for the current ones are on their way. */
      stale: boolean;
    }
  | { state: 'failed'; failure: ExportNotice; stale: boolean };

type Answer = { signature: string } & (
  | { commands: ExportCommand[]; captions: boolean }
  | { failure: ExportNotice }
);

/**
 * The command each ticked file type's export into `destination` would run, from Rust's
 * `export_command`. The first load starts at once; after that a change to the selection, crop,
 * settings or captions reloads them once things have been still for `ESTIMATE_SETTLE_MS`, as the
 * size estimate does, since a drag changes them on every step and each load draws the captions.
 * An answer for anything but the latest values is dropped.
 */
export function useExportCommands(
  input: EstimateInput,
  destination: string
): ExportCommands {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const { path, trim, crop, settings, size } = input;
  // Every setting goes in, not just the ones a size depends on: the commands spell them all out.
  const signature = JSON.stringify([path, trim, crop, settings, size, destination]);

  // The latest render's values, for the timer that fires after them. Declared before the
  // loading effect, so it is current whenever that effect runs.
  const latest = useRef({ input, destination, answered: answer !== null });
  useEffect(() => {
    latest.current = { input, destination, answered: answer !== null };
  });

  useEffect(() => {
    let current = true;
    const load = async () => {
      const { input, destination } = latest.current;
      const fileTypes = fileTypeOrder.filter((type) =>
        input.settings.fileTypes.includes(type)
      );
      let next: Answer;
      try {
        // The generated commands, whatever the user edited: Rust answers the same either way,
        // but would refuse outright over an edit the current settings make invalid, which
        // would hide the block whose Reset to generated fixes it.
        const request = await exportRequest({ ...input, commands: {} }, fileTypes);
        const commands = await exportCommand(request, destination);
        next = { signature, commands, captions: request.captions !== undefined };
      } catch (error) {
        next = { signature, failure: commandFailure(error) };
      }
      if (current) setAnswer(next);
    };
    // Opening the tab should not keep the user waiting; only later changes settle first.
    const timer = setTimeout(
      () => void load(),
      latest.current.answered ? ESTIMATE_SETTLE_MS : 0
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [signature]);

  if (!answer) return { state: 'loading' };
  const stale = answer.signature !== signature;
  return 'failure' in answer
    ? { state: 'failed', failure: answer.failure, stale }
    : { state: 'ready', commands: answer.commands, captions: answer.captions, stale };
}

/** Rust's refusal in the words Export uses for it, or what went wrong before Rust was asked. */
function commandFailure(error: unknown): ExportNotice {
  if (isExportError(error)) return startFailure(error);
  return {
    text: 'The commands could not be worked out.',
    details: error instanceof Error ? error.message : String(error),
    failed: true,
  };
}
