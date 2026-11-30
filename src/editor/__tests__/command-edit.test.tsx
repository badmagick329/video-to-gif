// Editing a file type's command in the Command tab: the dialog, Rust's check on Save, and the
// saved edit as every request, the block and the export footer then carry it. Rust is played by
// ./tauri; the whole window is rendered, since the edits live with it.
import { act, fireEvent, screen, within } from '@testing-library/react';

import Editor from '../Editor';
import type { CommandEdit, ExportRequest } from '../lib/types';
import type { ExportCommand, MemoryRequest } from '../../ipc/export';
import {
  sourceBackend,
  estimateAnswers,
  estimatedSize,
  exportButton,
  invoked,
  mock2dCanvas,
  dropSource,
  renderWithListeners,
  resetTauri,
  sourceInfo,
  tauri,
  toolsFound,
  toolsWithGifski,
} from './tauri';

vi.mock('@tauri-apps/api/core', async () => (await import('./tauri')).core);
vi.mock('@tauri-apps/api/event', async () => (await import('./tauri')).event);
vi.mock('@tauri-apps/api/webview', async () => (await import('./tauri')).webview);
vi.mock('@tauri-apps/plugin-dialog', async () => (await import('./tauri')).dialog);

type CommandArgs = { request: ExportRequest; destination: string };
type CheckArgs = { request: ExportRequest; fileType: string; command: CommandEdit };

/** What Rust would answer: per ticked file type, arguments that show the fps. */
function commandsFor({ request, destination }: CommandArgs): ExportCommand[] {
  const { fps, gifEncoder } = request.settings;
  return request.settings.fileTypes.map((fileType) => {
    const output = `${destination}\\one.${fileType}`;
    if (fileType === 'gif' && gifEncoder === 'gifski')
      return {
        fileType,
        ffmpeg: `-i {input} -vf fps=${fps} -f yuv4mpegpipe -`,
        gifski: '--quality 90 -o {output} -',
        runnable: `ffmpeg -i ${request.path} -vf fps=${fps} -f yuv4mpegpipe - | gifski --quality 90 -o ${output} -`,
      };
    return {
      fileType,
      ffmpeg: `-i {input} -vf fps=${fps} {output}`,
      runnable: `ffmpeg -i ${request.path} -vf fps=${fps} ${output}`,
    };
  });
}

const argsOf = <T,>(command: string) => invoked(command).map(([, args]) => args as T);
const lastExport = () => argsOf<CommandArgs>('run_export').at(-1)!.request;
const lastMemory = () =>
  argsOf<{ request: MemoryRequest }>('estimate_export_memory').at(-1)!.request;

/** Lets `ms` of fake time pass and the promises it starts settle. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const showTab = async (name: 'Output' | 'Command') => {
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));
  await wait(0);
};

/** Opens a 4-second 1280 × 720 source from C:\videos in the window. */
async function openEditor({ gifski = false } = {}) {
  sourceBackend(sourceInfo());
  Object.assign(tauri.commands, {
    export_command: async (args: Record<string, unknown>) =>
      commandsFor(args as CommandArgs),
    check_export_command: async () => {},
    run_export: async () => [],
    estimate_output_size: estimateAnswers({ gif: 1_000_000, webp: 2_000_000 }),
  });
  await renderWithListeners(<Editor tools={gifski ? toolsWithGifski : toolsFound} />);
  await dropSource('C:\\videos\\one.mp4', { width: 1280, height: 720 });
  await wait(0);
}

const block = (label: string) => screen.getByRole('region', { name: `${label} command` });
const commandText = (label: string) => block(label).querySelector('pre')!.textContent;
const dialog = () => screen.getByRole('dialog', { name: /^Edit the / });
const field = (program: 'ffmpeg' | 'gifski') =>
  within(dialog()).getByRole('textbox', { name: `${program} arguments` });

async function save() {
  await act(async () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Save' })));
  await wait(0);
}

/** Saves `ffmpeg` as the GIF's edited arguments from the Command tab. */
async function editGif(ffmpeg: string) {
  await showTab('Command');
  fireEvent.click(screen.getByRole('button', { name: 'Edit the GIF command' }));
  fireEvent.change(field('ffmpeg'), { target: { value: ffmpeg } });
  await save();
}

async function runExport() {
  await showTab('Output');
  await act(async () => fireEvent.click(exportButton()));
  await wait(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
  mock2dCanvas();
});

afterEach(() => {
  resetTauri();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('Edit opens a dialog pre-filled with the generated lines, the programs fixed beside them; Escape cancels', async () => {
  await openEditor({ gifski: true });
  fireEvent.change(screen.getByRole('combobox', { name: 'GIF encoder' }), {
    target: { value: 'gifski' },
  });
  await showTab('Command');
  fireEvent.click(screen.getByRole('button', { name: 'Edit the GIF command' }));

  expect(dialog()).toHaveAccessibleName('Edit the GIF command');
  expect(field('ffmpeg')).toHaveValue('-i {input} -vf fps=15 -f yuv4mpegpipe -');
  expect(field('ffmpeg')).toHaveFocus();
  expect(field('gifski')).toHaveValue('--quality 90 -o {output} -');
  // The program names are shown, not edited: only the arguments are fields.
  expect(within(dialog()).getByText('ffmpeg')).toBeVisible();
  expect(within(dialog()).getByText('| gifski')).toBeVisible();
  expect(within(dialog()).getAllByRole('textbox')).toHaveLength(2);

  fireEvent.change(field('ffmpeg'), { target: { value: '-i {input} -f yuv4mpegpipe -' } });
  fireEvent.keyDown(field('ffmpeg'), { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(invoked('check_export_command')).toHaveLength(0);
  expect(within(block('GIF')).queryByText('Custom')).toBeNull();
});

test('Save checks the edit with Rust and stores it: the block, the footer and every request carry it', async () => {
  await openEditor();
  await wait(1500);
  expect(within(estimatedSize()).getByLabelText(/^GIF about/)).toBeVisible();
  // A line break typed into the field counts as a space.
  await editGif('-i {input}\n-vf fps=10 {output}');

  const edit = { ffmpeg: '-i {input} -vf fps=10 {output}' };
  const [check] = argsOf<CheckArgs>('check_export_command');
  expect(check).toMatchObject({
    fileType: 'gif',
    command: edit,
    request: { path: 'C:\\videos\\one.mp4', settings: { fileTypes: ['gif'] } },
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(within(block('GIF')).getByRole('heading')).toHaveTextContent('Custom');
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=10 {output}');
  // The Command tab still asks for the generated command.
  expect(argsOf<CommandArgs>('export_command').at(-1)!.request.commands).toEqual({});
  expect(screen.queryByRole('button', { name: 'Copy the GIF command' })).toBeNull();

  await showTab('Output');
  const gifRow = within(estimatedSize()).getByText('GIF').closest('p')!;
  expect(gifRow).toHaveTextContent('Custom');
  expect(gifRow).toHaveTextContent('Custom command');
  expect(within(estimatedSize()).queryByLabelText(/^GIF about/)).toBeNull();
  await wait(150);
  expect(lastMemory().commands).toEqual({ gif: edit });

  await runExport();
  expect(lastExport().commands).toEqual({ gif: edit });
});

test('the size estimate leaves an edited file type out and still measures the others', async () => {
  await openEditor();
  await editGif('-i {input} -vf fps=10 {output}');
  await showTab('Output');
  fireEvent.click(screen.getByRole('button', { name: 'WebP' }));
  await wait(1500);

  const requests = argsOf<CommandArgs>('estimate_output_size').map((args) => args.request);
  expect(requests.at(-1)!.settings.fileTypes).toEqual(['webp']);
  expect(requests.at(-1)!.commands).toEqual({});
  expect(within(estimatedSize()).getByLabelText(/^WebP about/)).toBeVisible();
  expect(within(estimatedSize()).getByText('Custom command')).toBeVisible();
});

test('an edit Rust refuses shows why and stays open', async () => {
  await openEditor();
  tauri.commands.check_export_command = async () => {
    throw {
      kind: 'invalidRequest',
      reason: 'the GIF command: {output} must appear exactly once, in the ffmpeg line',
    };
  };
  await editGif('-i {input} -vf fps=10');

  expect(within(dialog()).getByRole('alert')).toHaveTextContent(
    'Export would refuse this: the GIF command: {output} must appear exactly once, in the ffmpeg line'
  );
  expect(field('ffmpeg')).toHaveValue('-i {input} -vf fps=10');
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
  expect(within(block('GIF')).queryByText('Custom')).toBeNull();
  await runExport();
  expect(lastExport().commands).toEqual({});
});

test('a setting changed after the edit leaves it as saved and the block says so', async () => {
  await openEditor();
  await editGif('-i {input} -vf fps=10 {output}');
  expect(screen.queryByText(/settings have changed/)).toBeNull();

  await showTab('Output');
  fireEvent.change(screen.getByRole('slider', { name: 'Frame rate' }), {
    target: { value: '24' },
  });
  await showTab('Command');

  expect(within(block('GIF')).getByText(/settings have changed since you edited/)).toBeVisible();
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=10 {output}');
  // Editing again starts from the saved edit, not the new generated line.
  fireEvent.click(screen.getByRole('button', { name: 'Edit the GIF command' }));
  expect(field('ffmpeg')).toHaveValue('-i {input} -vf fps=10 {output}');
  fireEvent.keyDown(field('ffmpeg'), { key: 'Escape' });
  await runExport();
  expect(lastExport().commands).toEqual({ gif: { ffmpeg: '-i {input} -vf fps=10 {output}' } });
});

test('Reset to generated drops the edit', async () => {
  await openEditor();
  await editGif('-i {input} -vf fps=10 {output}');
  fireEvent.click(screen.getByRole('button', { name: 'Reset the GIF command to generated' }));

  expect(within(block('GIF')).queryByText('Custom')).toBeNull();
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=15 {output}');
  expect(screen.getByRole('button', { name: 'Copy the GIF command' })).toBeVisible();
  await showTab('Output');
  expect(within(estimatedSize()).queryByText('Custom command')).toBeNull();
  await runExport();
  expect(lastExport().commands).toEqual({});
});

test('an unticked file type keeps its edit for when it is ticked again, and no request carries it meanwhile', async () => {
  await openEditor();
  await editGif('-i {input} -vf fps=10 {output}');
  await showTab('Output');
  fireEvent.click(screen.getByRole('button', { name: 'WebP' }));
  fireEvent.click(screen.getByRole('button', { name: 'GIF' }));
  await wait(150);
  expect(lastMemory().commands).toEqual({});
  await runExport();
  expect(lastExport()).toMatchObject({ settings: { fileTypes: ['webp'] }, commands: {} });

  fireEvent.click(screen.getByRole('button', { name: 'GIF' }));
  await runExport();
  expect(lastExport().commands).toEqual({ gif: { ffmpeg: '-i {input} -vf fps=10 {output}' } });
  expect(within(estimatedSize()).getByText('Custom command')).toBeVisible();
});

test('opening another video clears every edit', async () => {
  await openEditor();
  await editGif('-i {input} -vf fps=10 {output}');

  await dropSource('C:\\videos\\two.mp4', { width: 1280, height: 720 });
  await wait(0);
  await showTab('Command');
  expect(within(block('GIF')).queryByText('Custom')).toBeNull();
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=15 {output}');
  await runExport();
  expect(lastExport()).toMatchObject({ path: 'C:\\videos\\two.mp4', commands: {} });
});
