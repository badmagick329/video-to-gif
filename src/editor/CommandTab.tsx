import { useEffect, useState, type ReactNode } from 'react';

import type { ExportCommand } from '../ipc/export';
import { ErrorDetails } from './SessionResults';
import { fileTypeInfo } from './lib/output-settings';
import { useExportCommands } from './useExportCommands';
import type { EstimateInput } from './useSizeEstimate';

/**
 * The inspector's Command tab: the ffmpeg command each ticked file type's export runs, for people
 * who know ffmpeg, with the arguments exactly as the app passes them. The blocks show the app's
 * paths as tokens so the arguments stay readable; Copy puts in the real source and output.
 */
export default function CommandTab({
  input,
  destination,
}: {
  input: EstimateInput;
  /** The folder Export saves into, which the copied command's output goes to. */
  destination: string;
}) {
  const commands = useExportCommands(input, destination);
  const nothingTicked = input.settings.fileTypes.length === 0;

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
            <CommandBlock key={command.fileType} command={command} />
          ))}
        </div>
      </>
    );

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3'>
      <p className='text-sm text-muted'>
        The ffmpeg command each ticked file type&apos;s export runs. <Token>{'{input}'}</Token>{' '}
        is the video and <Token>{'{output}'}</Token> the file it makes; Copy puts in their real
        paths.
      </p>
      {body}
    </div>
  );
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

function CommandBlock({ command }: { command: ExportCommand }) {
  const label = fileTypeInfo[command.fileType].label;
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
    navigator.clipboard.writeText(command.runnable).then(
      () => setCopied(true),
      (error: unknown) =>
        setProblem(`The clipboard refused the command: ${String(error)}`)
    );
  };

  return (
    <section aria-label={`${label} command`} className='flex flex-col gap-1.5'>
      <div className='flex items-center justify-between gap-3'>
        <h3 className='text-md font-medium'>
          {label}
          {command.gifski !== undefined && (
            <span className='font-normal text-muted'> · gifski</span>
          )}
        </h3>
        <button
          type='button'
          className='inline-flex h-6 items-center rounded-[5px] border border-line-strong bg-control px-2 text-[11.5px] hover:bg-control-hover'
          aria-label={`Copy the ${label} command`}
          title='Copy the command with the real source and output paths'
          onClick={copy}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {/* Filter graphs run long without spaces, so lines break anywhere to fit the 340 px
          inspector rather than scroll sideways. */}
      <pre className='select-text whitespace-pre-wrap break-all rounded-md border border-line bg-well p-2 font-mono text-xs leading-relaxed text-fg'>
        {`ffmpeg ${command.ffmpeg}`}
        {command.gifski !== undefined && `\n| gifski ${command.gifski}`}
      </pre>
      {problem && (
        <p role='alert' className='text-xs text-danger'>
          {problem}
        </p>
      )}
    </section>
  );
}
