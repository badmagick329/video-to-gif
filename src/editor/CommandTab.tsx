import { useEffect, useState, type ReactNode } from 'react';

import {
  checkExportCommand,
  copyText,
  isExportError,
  isOutputError,
  type ExportCommand,
} from '../ipc/export';
import CommandEditDialog from './CommandEditDialog';
import { ErrorDetails } from './SessionResults';
import { fileTypeInfo, fileTypeOrder, type FileType } from './lib/output-settings';
import type { CommandEdit, CommandOverride, CommandOverrides } from './lib/types';
import { useExportCommands } from './useExportCommands';
import { startFailure } from './useExport';
import { exportRequest, type EstimateInput } from './useSizeEstimate';

/**
 * The inspector's Command tab: the ffmpeg command each ticked file type's export runs, for people
 * who know ffmpeg, with the arguments exactly as the app passes them. The blocks show the app's
 * paths as tokens so the arguments stay readable; Copy puts in the real source and output.
 *
 * Edit replaces a file type's command with the user's own arguments, checked by Rust before it is
 * saved. The edit is a snapshot: the block shows it, with a notice once the generated command
 * has moved on, until Reset to generated drops it.
 */
export default function CommandTab({
  input,
  destination,
  overrides,
  onOverride,
}: {
  input: EstimateInput;
  /** The folder Export saves into, which the copied command's output goes to. */
  destination: string;
  overrides: CommandOverrides;
  /** Saves `fileType`'s edit, or drops it with undefined. */
  onOverride: (fileType: FileType, override: CommandOverride | undefined) => void;
}) {
  const commands = useExportCommands(input, destination);
  const [editing, setEditing] = useState<ExportCommand | null>(null);
  const nothingTicked = input.settings.fileTypes.length === 0;

  const save = async (command: ExportCommand, edit: CommandEdit) => {
    try {
      const fileTypes = fileTypeOrder.filter((type) =>
        input.settings.fileTypes.includes(type)
      );
      const request = await exportRequest(input, fileTypes);
      await checkExportCommand(request, command.fileType, edit);
    } catch (error) {
      return refusal(error);
    }
    onOverride(command.fileType, { edit, from: generatedLines(command) });
    setEditing(null);
    return null;
  };

  let body: ReactNode;
  if (nothingTicked)
    body = (
      <p className='text-md text-dim'>
        Tick a file type in the Output tab to see the command its export runs.
      </p>
    );
  else if (commands.state === 'loading')
    body = <p className='text-md text-dim'>Working out the commands…</p>;
  else if (commands.state === 'failed')
    body = (
      <div
        role='alert'
        aria-busy={commands.stale}
        className={`flex flex-col gap-1 text-sm text-muted ${commands.stale ? 'opacity-60' : ''}`}
      >
        <p className='text-danger'>{commands.failure.text}</p>
        {commands.failure.details && (
          <ErrorDetails summary='Details' details={commands.failure.details} />
        )}
      </div>
    );
  else
    body = (
      <>
        {commands.captions && (
          <p role='note' className='text-sm text-muted'>
            <Token>{'{captions}'}</Token> is the caption image, which exists only during an
            export. Replace it with a PNG of your own before running a copied command.
          </p>
        )}
        <div
          aria-busy={commands.stale}
          // Commands for earlier settings stay readable, greyed, until the new ones land.
          className={`flex flex-col gap-3.5 ${commands.stale ? 'opacity-60' : ''}`}
        >
          {commands.commands.map((command) => (
            <CommandBlock
              key={command.fileType}
              command={command}
              override={overrides[command.fileType]}
              onEdit={() => setEditing(command)}
              onReset={() => onOverride(command.fileType, undefined)}
            />
          ))}
        </div>
      </>
    );

  const editingOverride = editing && overrides[editing.fileType];
  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3'>
      <p className='text-sm text-muted'>
        The ffmpeg command each ticked file type&apos;s export runs. <Token>{'{input}'}</Token>{' '}
        is the video and <Token>{'{output}'}</Token> the file it makes; Copy puts in their real
        paths. Edit makes Export run your own arguments instead.
      </p>
      {body}
      {editing && (
        <CommandEditDialog
          label={fileTypeInfo[editing.fileType].label}
          initial={
            editingOverride
              ? fieldsFor(editingOverride.edit, editing)
              : generatedLines(editing)
          }
          onSave={(edit) => save(editing, edit)}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** The lines Rust generated for `command`, as an edit starts from them. */
function generatedLines(command: ExportCommand): CommandEdit {
  return command.gifski === undefined
    ? { ffmpeg: command.ffmpeg }
    : { ffmpeg: command.ffmpeg, gifski: command.gifski };
}

/**
 * The saved `edit` in the fields the current command has: the encoder may have changed since,
 * adding or removing the gifski line, which then starts from the generated one or is dropped.
 */
function fieldsFor(edit: CommandEdit, command: ExportCommand): CommandEdit {
  return command.gifski === undefined
    ? { ffmpeg: edit.ffmpeg }
    : { ffmpeg: edit.ffmpeg, gifski: edit.gifski ?? command.gifski };
}

function sameLines(a: CommandEdit, b: CommandEdit): boolean {
  return a.ffmpeg === b.ffmpeg && a.gifski === b.gifski;
}

/** Why Rust refused an edit, for the dialog: the reason names what to fix. */
function refusal(error: unknown): string {
  if (isExportError(error) && error.kind === 'invalidRequest') return error.reason;
  const notice = startFailure(error);
  return notice.details ? `${notice.text} ${notice.details}` : notice.text;
}

/** The Command tab with no video open: what it will show. */
export function NoCommand() {
  return (
    <div className='flex h-full flex-col items-center justify-center gap-2 px-10 text-center text-dim'>
      <p>
        Once a video is open, this lists the ffmpeg command each ticked file type&apos;s export
        runs, to copy and run yourself.
      </p>
    </div>
  );
}

function Token({ children }: { children: string }) {
  return <code className='font-mono text-fg-label'>{children}</code>;
}

/** Marks a file type whose command the user edited, here and in the export footer. */
export function CustomBadge() {
  return (
    <span className='ml-1.5 rounded bg-accent/20 px-1 py-px align-middle text-2xs font-semibold text-accent-soft'>
      Custom
    </span>
  );
}

function CommandBlock({
  command,
  override,
  onEdit,
  onReset,
}: {
  command: ExportCommand;
  /** The user's saved edit, which the block then shows in place of the generated lines. */
  override: CommandOverride | undefined;
  onEdit: () => void;
  onReset: () => void;
}) {
  const label = fileTypeInfo[command.fileType].label;
  const shown = override ? override.edit : command;
  const moved = override !== undefined && !sameLines(override.from, generatedLines(command));
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState('');

  // "Copied" confirms the copy for a moment, then the button reads Copy again, as in Exports.
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    setProblem('');
    setCopied(false);
    copyText(command.runnable).then(
      () => setCopied(true),
      (error: unknown) =>
        setProblem(
          `The clipboard is busy or refused the command: ${
            isOutputError(error) && error.kind === 'clipboardFailed'
              ? error.reason
              : String(error)
          }`
        )
    );
  };

  const button =
    'inline-flex h-6 items-center rounded-[5px] border border-line-strong bg-control px-2 text-[11.5px] hover:bg-control-hover';
  return (
    <section aria-label={`${label} command`} className='flex flex-col gap-1.5'>
      <div className='flex items-center justify-between gap-3'>
        <h3 className='text-md font-medium'>
          {label}
          {command.gifski !== undefined && (
            <span className='font-normal text-muted'> · gifski</span>
          )}
          {override && <CustomBadge />}
        </h3>
        <div className='flex gap-1.5'>
          <button
            type='button'
            className={button}
            aria-label={`Edit the ${label} command`}
            onClick={onEdit}
          >
            Edit
          </button>
          {override ? (
            <button
              type='button'
              className={button}
              aria-label={`Reset the ${label} command to generated`}
              onClick={onReset}
            >
              Reset to generated
            </button>
          ) : (
            // An edit has no runnable line: the real output name is Rust's to give, and Rust
            // renders runnable lines only for the commands it generates.
            <button
              type='button'
              className={button}
              aria-label={`Copy the ${label} command`}
              title='Copy the command with the real source and output paths'
              onClick={copy}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>
      </div>
      {/* Filter graphs run long without spaces, so lines break anywhere to fit the 340 px
          inspector rather than scroll sideways. */}
      <pre className='select-text whitespace-pre-wrap break-all rounded-md border border-line bg-well p-2 font-mono text-xs leading-relaxed text-fg'>
        {`ffmpeg ${shown.ffmpeg}`}
        {shown.gifski !== undefined && `\n| gifski ${shown.gifski}`}
      </pre>
      {moved && (
        <p className='text-xs text-warn'>
          The settings have changed since you edited this command. Export still runs your edit;
          Reset to generated to use the new settings.
        </p>
      )}
      {problem && (
        <p role='alert' className='text-xs text-danger'>
          {problem}
        </p>
      )}
    </section>
  );
}
