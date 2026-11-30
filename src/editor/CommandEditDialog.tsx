import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

import type { CommandEdit } from './lib/types';

/**
 * Edits one file type's command, over the window like the Shortcuts overlay: the 340 px inspector
 * is too narrow to work on a filter graph. Each line is the arguments only; the program beside it
 * is fixed, since the app runs ffmpeg and gifski itself. `onSave` checks the edit and answers why
 * it was refused, or null once it is saved; the dialog stays open on a refusal. Escape cancels.
 */
export default function CommandEditDialog({
  label,
  initial,
  onSave,
  onCancel,
}: {
  /** The file type's label, for the title. */
  label: string;
  /** What the fields start with; a gifski line gets its own field. */
  initial: CommandEdit;
  onSave: (edit: CommandEdit) => Promise<string | null>;
  onCancel: () => void;
}) {
  const headingId = useId();
  const first = useRef<HTMLTextAreaElement>(null);
  const [ffmpeg, setFfmpeg] = useState(initial.ffmpeg);
  const [gifski, setGifski] = useState(initial.gifski);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  // A check may answer after Escape closed the dialog; its answer then has nowhere to go.
  const open = useRef(true);
  const cancel = useRef(onCancel);
  useEffect(() => {
    cancel.current = onCancel;
  });

  // Once per opening: rerunning on a new onCancel would pull focus back to the first field.
  useEffect(() => {
    open.current = true;
    first.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancel.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      open.current = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setProblem('');
    const edit: CommandEdit = { ffmpeg: oneLine(ffmpeg) };
    if (gifski !== undefined) edit.gifski = oneLine(gifski);
    const refused = await onSave(edit);
    if (!open.current) return;
    setSaving(false);
    if (refused) setProblem(refused);
  };

  const button =
    'inline-flex h-7 items-center rounded-md px-3 text-md disabled:opacity-50';
  // Portalled out of the editor, so its clip shortcuts never see keys typed here.
  return createPortal(
    <div className='fixed inset-0 z-50 grid place-items-center bg-black/60 p-4'>
      <form
        role='dialog'
        aria-modal='true'
        aria-labelledby={headingId}
        className='flex w-full max-w-3xl flex-col gap-3 rounded-lg border border-line-control bg-panel p-4 shadow-2xl'
        onSubmit={(event) => void save(event)}
      >
        <h2 id={headingId} className='font-semibold'>
          Edit the {label} command
        </h2>
        <p className='text-sm text-muted'>
          Arguments only: the app runs the program itself. Keep{' '}
          <code className='font-mono text-fg-label'>{'{input}'}</code> and{' '}
          <code className='font-mono text-fg-label'>{'{output}'}</code> as whole arguments; they
          stand for the video and the file it makes. Line breaks count as spaces.
        </p>
        <Line program='ffmpeg' value={ffmpeg} onChange={setFfmpeg} rows={7} field={first} />
        {gifski !== undefined && (
          <Line program='| gifski' value={gifski} onChange={setGifski} rows={2} />
        )}
        {problem && (
          <p role='alert' className='text-sm text-danger'>
            Export would refuse this: {problem}
          </p>
        )}
        <div className='flex justify-end gap-2'>
          <button
            type='button'
            className={`${button} text-fg-soft hover:bg-hover hover:text-fg`}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type='submit'
            disabled={saving}
            className={`${button} bg-accent font-semibold text-accent-fg hover:bg-accent-hover`}
          >
            {saving ? 'Checking…' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}

/** One program's arguments, with the program's name beside them. */
function Line({
  program,
  value,
  onChange,
  rows,
  field,
}: {
  program: string;
  value: string;
  onChange: (value: string) => void;
  rows: number;
  field?: RefObject<HTMLTextAreaElement>;
}) {
  const name = program.replace('| ', '');
  return (
    <div className='flex items-start gap-2'>
      <span className='w-16 shrink-0 pt-2 text-right font-mono text-xs text-muted'>
        {program}
      </span>
      <textarea
        ref={field}
        aria-label={`${name} arguments`}
        spellCheck={false}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className='min-w-0 flex-1 resize-y rounded-md border border-line bg-well p-2 font-mono text-xs leading-relaxed text-fg outline-none focus:border-accent'
      />
    </div>
  );
}

/**
 * A field's text as one line. The fields wrap long filter graphs for reading, and a line break
 * typed into one means nothing more than a space would.
 */
function oneLine(text: string): string {
  return text.replace(/\r\n|\r|\n/g, ' ');
}
