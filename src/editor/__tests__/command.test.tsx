// The inspector's Command tab: the ffmpeg command each ticked file type's export runs, from Rust's
// export_command (played here by ./tauri), reloaded as the selection and settings change, with
// Copy putting the runnable line on the clipboard.
import { act, fireEvent, render, screen, within } from '@testing-library/react';

import Inspector from '../Inspector';
import type { ExportCommand } from '../../ipc/export';
import type { ExportRequest } from '../lib/types';
import { renderSourceEditor } from './harness';
import { invoked, resetTauri, sourceInfo, tauri } from './tauri';

vi.mock('@tauri-apps/api/core', async () => (await import('./tauri')).core);
vi.mock('@tauri-apps/api/event', async () => (await import('./tauri')).event);
vi.mock('@tauri-apps/api/webview', async () => (await import('./tauri')).webview);
vi.mock('@tauri-apps/plugin-dialog', async () => (await import('./tauri')).dialog);

type CommandArgs = { request: ExportRequest; destination: string };

/** What Rust would answer: per ticked file type, arguments that show the fps and encoder. */
function commandsFor({ request, destination }: CommandArgs): ExportCommand[] {
  const { fps, gifEncoder } = request.settings;
  return request.settings.fileTypes.map((fileType) => {
    const output = `${destination}\\clip.${fileType}`;
    if (fileType === 'gif' && gifEncoder === 'gifski')
      return {
        fileType,
        ffmpeg: `-i {input} -vf fps=${fps} -f yuv4mpegpipe -`,
        gifski: '--quality 90 -o {output} -',
        runnable: `ffmpeg -i ${request.path} -vf fps=${fps} -f yuv4mpegpipe - | gifski --quality 90 -o ${output} -`,
      };
    const captions = request.captions ? ' -i {captions}' : '';
    return {
      fileType,
      ffmpeg: `-i {input}${captions} -vf fps=${fps} {output}`,
      runnable: `ffmpeg -i ${request.path}${captions} -vf fps=${fps} ${output}`,
    };
  });
}

const commandCalls = () =>
  invoked('export_command').map(([, args]) => args as CommandArgs);

/** Lets `ms` of fake time pass and the promises it starts settle. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const showTab = (name: 'Output' | 'Exports' | 'Command') =>
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${name}`) }));

/** Opens a 1280 × 720 source in the editor, answering export_command as Rust would. */
function openEditor({ gifskiFound = false } = {}) {
  const view = renderSourceEditor({ info: sourceInfo({ duration: 10 }), gifskiFound });
  tauri.commands.export_command = async (args) => commandsFor(args as CommandArgs);
  return view;
}

const block = (label: string) => screen.getByRole('region', { name: `${label} command` });
const commandText = (label: string) => block(label).querySelector('pre')!.textContent;

beforeEach(() => {
  resetTauri();
  vi.useFakeTimers();
  // The canvas jsdom lacks: enough 2D context to draw captions, and a PNG of a few bytes.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) =>
    type === '2d'
      ? new Proxy(
          { measureText: () => ({ width: 10 }) },
          {
            get: (target, name) =>
              name in target ? target[name as keyof typeof target] : vi.fn(),
            set: () => true,
          }
        )
      : null) as unknown as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
    const bytes = Uint8Array.from([137, 80, 78, 71]);
    const blob = new Blob([bytes], { type: 'image/png' });
    Object.defineProperty(blob, 'arrayBuffer', { value: async () => bytes.buffer });
    callback(blob);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('lists one block per ticked file type, with a gifski GIF’s pipe on its own line', async () => {
  openEditor({ gifskiFound: true });
  fireEvent.change(screen.getByRole('combobox', { name: 'GIF encoder' }), {
    target: { value: 'gifski' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'WebP' }));
  showTab('Command');
  await wait(0);

  expect(commandCalls()).toHaveLength(1);
  expect(commandCalls()[0]).toMatchObject({
    destination: 'C:/videos',
    request: { path: 'C:/videos/clip.mp4', settings: { fileTypes: ['gif', 'webp'] } },
  });
  const blocks = screen.getAllByRole('region', { name: / command$/ });
  expect(blocks.map((section) => section.getAttribute('aria-label'))).toEqual([
    'GIF command',
    'WebP command',
  ]);
  expect(within(block('GIF')).getByRole('heading')).toHaveTextContent('GIF · gifski');
  expect(commandText('GIF')).toBe(
    'ffmpeg -i {input} -vf fps=15 -f yuv4mpegpipe -\n| gifski --quality 90 -o {output} -'
  );
  expect(commandText('WebP')).toBe('ffmpeg -i {input} -vf fps=15 {output}');
});

test('settings changed on the Output tab show in the commands on coming back', async () => {
  openEditor();
  showTab('Command');
  await wait(0);
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=15 {output}');

  showTab('Output');
  fireEvent.change(screen.getByRole('slider', { name: 'Frame rate' }), {
    target: { value: '24' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'MP4' }));
  showTab('Command');
  await wait(0);

  expect(commandCalls()).toHaveLength(2);
  expect(commandCalls()[1]!.request.settings).toMatchObject({
    fps: 24,
    fileTypes: ['gif', 'mp4'],
  });
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=24 {output}');
  expect(commandText('MP4')).toBe('ffmpeg -i {input} -vf fps=24 {output}');
});

test('a selection change reloads the commands 1.5 s after it settles, the old ones greyed meanwhile', async () => {
  openEditor();
  showTab('Command');
  await wait(0);
  expect(commandCalls()).toHaveLength(1);

  fireEvent.keyDown(screen.getByRole('slider', { name: 'In point' }), {
    key: 'ArrowRight',
    shiftKey: true,
  });
  await wait(1499);
  expect(commandCalls()).toHaveLength(1);
  expect(block('GIF').parentElement).toHaveAttribute('aria-busy', 'true');
  await wait(1);
  expect(commandCalls()).toHaveLength(2);
  expect(commandCalls()[1]!.request.trim).toMatchObject({ start: 1 });
  expect(block('GIF').parentElement).toHaveAttribute('aria-busy', 'false');
});

test('an answer for earlier settings never replaces the latest one', async () => {
  openEditor();
  const answers: Array<() => void> = [];
  // Each call answers only when the test says so.
  tauri.commands.export_command = (args) =>
    new Promise((resolve) =>
      answers.push(() => resolve(commandsFor(args as CommandArgs)))
    );
  showTab('Command');
  await wait(0);
  showTab('Output');
  fireEvent.change(screen.getByRole('slider', { name: 'Frame rate' }), {
    target: { value: '24' },
  });
  showTab('Command');
  await wait(0);
  expect(answers).toHaveLength(2);

  await act(async () => answers[1]!());
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=24 {output}');
  await act(async () => answers[0]!());
  expect(commandText('GIF')).toBe('ffmpeg -i {input} -vf fps=24 {output}');
});

test('Copy puts the runnable line on the clipboard and says so', async () => {
  openEditor();
  tauri.commands.copy_text = async () => {};
  showTab('Command');
  await wait(0);

  const copy = screen.getByRole('button', { name: 'Copy the GIF command' });
  await act(async () => fireEvent.click(copy));
  expect(invoked('copy_text').map(([, args]) => args)).toEqual([
    { text: 'ffmpeg -i C:/videos/clip.mp4 -vf fps=15 C:/videos\\clip.gif' },
  ]);
  expect(copy).toHaveTextContent('Copied');
  await wait(1500);
  expect(copy).toHaveTextContent('Copy');
});

test('a Copy the clipboard refuses says why under the block', async () => {
  openEditor();
  tauri.commands.copy_text = async () => {
    throw { kind: 'clipboardFailed', reason: 'Access is denied.' };
  };
  showTab('Command');
  await wait(0);

  const copy = screen.getByRole('button', { name: 'Copy the GIF command' });
  await act(async () => fireEvent.click(copy));
  expect(copy).toHaveTextContent('Copy');
  expect(within(block('GIF')).getByRole('alert')).toHaveTextContent(
    'The clipboard is busy or refused the command: Access is denied.'
  );
});

test('the {captions} note appears only when the request has captions', async () => {
  openEditor();
  showTab('Command');
  await wait(0);
  expect(commandCalls()[0]!.request.captions).toBeUndefined();
  expect(screen.queryByRole('note')).toBeNull();

  showTab('Output');
  fireEvent.change(screen.getByRole('textbox', { name: 'Top text' }), {
    target: { value: 'TOP' },
  });
  showTab('Command');
  await wait(0);

  expect(commandCalls()[1]!.request.captions).toBeInstanceOf(Uint8Array);
  expect(commandText('GIF')).toContain('{captions}');
  expect(screen.getByRole('note')).toHaveTextContent(
    '{captions} is the caption image, which exists only during an export.'
  );
});

test('a request Rust refuses shows why, worded as Export words it', async () => {
  openEditor();
  tauri.commands.export_command = async () => {
    throw { kind: 'invalidRequest', reason: 'the crop lies outside the frame' };
  };
  showTab('Command');
  await wait(0);

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('These settings cannot be exported.');
  expect(alert.querySelector('pre')).toHaveTextContent('the crop lies outside the frame');
  expect(screen.queryByRole('region', { name: / command$/ })).toBeNull();
});

test('with no video open the tab says what it will show', () => {
  render(
    <Inspector entries={[]} run={null} onCancel={() => {}} output={<p>Nothing open</p>} />
  );
  showTab('Command');
  expect(
    screen.getByText(/lists the ffmpeg command each ticked file type.s export runs/)
  ).toBeVisible();
  expect(invoked('export_command')).toHaveLength(0);
});
