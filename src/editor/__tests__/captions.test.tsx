// Copied from mgck's __tests__/discordgifs-captions.test.tsx, with the source opened through the
// app's source loading and the caption image read from the export request.
import { act, fireEvent, screen } from '@testing-library/react';

import Editor from '../Editor';
import {
  Captions,
  captionBasePixels,
  captionFont,
  drawCaptions,
  fitCaptionPixels,
} from '../lib/captions';
import { renderSourceEditor } from './harness';
import {
  sourceBackend,
  drop,
  dropSource,
  renderWithListeners,
  resetTauri,
  sourceInfo,
  toolsFound,
} from './tauri';

vi.mock('@tauri-apps/api/core', async () => (await import('./tauri')).core);
vi.mock('@tauri-apps/api/event', async () => (await import('./tauri')).event);
vi.mock('@tauri-apps/api/webview', async () => (await import('./tauri')).webview);
vi.mock('@tauri-apps/plugin-dialog', async () => (await import('./tauri')).dialog);

type Stroke = {
  text: string;
  x: number;
  y: number;
  font: string;
  lineWidth: number;
  baseline: string;
};

/**
 * A 2D context that records the captions it is asked to draw and measures
 * text as half the font size per character, so fitting is predictable.
 */
function recordingContext() {
  const strokes: Stroke[] = [];
  const context = {
    font: '',
    lineWidth: 1,
    textBaseline: 'alphabetic',
    textAlign: 'start',
    lineJoin: 'miter',
    strokeStyle: '',
    fillStyle: '',
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    // Each frame starts with a clear, so the record holds the latest frame.
    clearRect: () => {
      strokes.length = 0;
    },
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText(text: string) {
      return { width: text.length * fontPixels(this.font) * 0.5 };
    },
    strokeText(text: string, x: number, y: number) {
      strokes.push({
        text,
        x,
        y,
        font: this.font,
        lineWidth: this.lineWidth,
        baseline: this.textBaseline,
      });
    },
  };
  return { context, strokes };
}

const fontPixels = (font: string) => Number(font.match(/([\d.]+)px/)![1]);

const captions = (patch: Partial<Captions> = {}): Captions => ({
  topText: '',
  bottomText: '',
  captionSize: 12,
  ...patch,
});

describe('caption fitting', () => {
  test('the size is a share of the shorter side, never under 8 px', () => {
    expect(captionBasePixels({ width: 480, height: 270 }, 12)).toBe(32);
    expect(captionBasePixels({ width: 270, height: 480 }, 12)).toBe(32);
    expect(captionBasePixels({ width: 480, height: 270 }, 30)).toBe(81);
    expect(captionBasePixels({ width: 40, height: 40 }, 5)).toBe(8);
  });

  test('a line that fits keeps its size; a wider one shrinks to 94% of the width', () => {
    // 80 px of text plus a sixth of 32 for the outline fits in 451.2 px.
    expect(fitCaptionPixels(80, 32, 480)).toBe(32);
    expect(fitCaptionPixels(451.2 - 32 / 6, 32, 480)).toBe(32);
    // 640 + 5.33 px shrinks by 451.2 / 645.33.
    expect(fitCaptionPixels(640, 32, 480)).toBe(22);
    expect(fitCaptionPixels(100_000, 32, 480)).toBe(8);
  });

  test('Latin text uses the display face; Korean and emoji switch the line to bold system faces', () => {
    expect(captionFont('WHEN THE BASS DROPS', 32)).toMatch(
      /^32px Anton, "Malgun Gothic"/
    );
    expect(captionFont('“Ça va” — déjà', 32)).toMatch(/^32px Anton,/);
    expect(captionFont('안녕하세요', 32)).toMatch(/^bold 32px "Malgun Gothic"/);
    expect(captionFont('LOL 😂', 32)).toMatch(/^bold 32px /);
  });
});

describe('caption drawing', () => {
  test('lines are centred white on black, top from the top and bottom from the bottom', () => {
    const { context, strokes } = recordingContext();
    const output = { width: 480, height: 270 };
    drawCaptions(
      context as unknown as CanvasRenderingContext2D,
      captions({ topText: '  TOP  ', bottomText: 'BOTTOM' }),
      output,
      output
    );
    expect(strokes).toEqual([
      // 32 px: a margin of round(9.6) and an outline of round(32 / 12) a side.
      {
        text: 'TOP',
        x: 240,
        y: 10,
        font: expect.stringMatching(/^32px /),
        lineWidth: 6,
        baseline: 'top',
      },
      {
        text: 'BOTTOM',
        x: 240,
        y: 260,
        font: expect.stringMatching(/^32px /),
        lineWidth: 6,
        baseline: 'bottom',
      },
    ]);
    expect(context.fillText).toHaveBeenCalledTimes(2);
    expect(context.fillStyle).toBe('#fff');
    expect(context.strokeStyle).toBe('#000');
  });

  test('a long caption shrinks to fit the width', () => {
    const { context, strokes } = recordingContext();
    const output = { width: 480, height: 270 };
    drawCaptions(
      context as unknown as CanvasRenderingContext2D,
      captions({ topText: 'X'.repeat(40) }),
      output,
      output
    );
    expect(fontPixels(strokes[0]!.font)).toBe(22);
    // At its fitted size the line takes 440 of the 451 px allowed.
    expect(strokes[0]!.text.length * 22 * 0.5).toBeLessThanOrEqual(480 * 0.94);
  });

  test('a smaller canvas scales the same layout, so the output preview matches the file', () => {
    const output = { width: 480, height: 270 };
    const preview = { width: 300, height: 168.75 };
    const full = recordingContext();
    const small = recordingContext();
    const text = captions({ topText: 'X'.repeat(40), bottomText: 'END' });
    drawCaptions(
      full.context as unknown as CanvasRenderingContext2D,
      text,
      output,
      output
    );
    drawCaptions(
      small.context as unknown as CanvasRenderingContext2D,
      text,
      output,
      preview
    );
    const k = preview.width / output.width;
    small.strokes.forEach((stroke, i) => {
      const fileStroke = full.strokes[i]!;
      expect(stroke.x).toBeCloseTo(fileStroke.x * k);
      expect(stroke.y).toBeCloseTo(fileStroke.y * k);
      expect(stroke.lineWidth).toBeCloseTo(fileStroke.lineWidth * k);
      expect(fontPixels(stroke.font)).toBeCloseTo(
        fontPixels(fileStroke.font) * k
      );
    });
  });

  test('blank captions draw nothing', () => {
    const { context, strokes } = recordingContext();
    drawCaptions(
      context as unknown as CanvasRenderingContext2D,
      captions({ topText: '   ' }),
      { width: 480, height: 270 },
      { width: 480, height: 270 }
    );
    expect(strokes).toEqual([]);
    expect(context.save).not.toHaveBeenCalled();
  });
});

describe('Captions', () => {
  let recorders: WeakMap<
    HTMLCanvasElement,
    ReturnType<typeof recordingContext>
  >;
  /** Captions on the output preview's latest frame. */
  const previewStrokes = () =>
    recorders.get(
      screen.getByRole('img', {
        name: 'Output preview drawing',
      }) as HTMLCanvasElement
    )?.strokes ?? [];

  beforeEach(() => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
    recorders = new WeakMap();
    vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(function (this: HTMLCanvasElement, type: string) {
        // jsdom has no WebGL, so the output previews take the 2D route.
        if (type !== '2d') return null;
        if (!recorders.has(this)) recorders.set(this, recordingContext());
        return recorders.get(this)!.context as unknown as RenderingContext;
      });
    // The encoded image stands in as its own size, which is what matters here.
    vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(function (
        this: HTMLCanvasElement,
        callback: BlobCallback
      ) {
        const bytes = Uint8Array.from(`png ${this.width}x${this.height}`, (c) =>
          c.charCodeAt(0)
        );
        const blob = new Blob([bytes], { type: 'image/png' });
        Object.defineProperty(blob, 'arrayBuffer', {
          value: async () => bytes.buffer,
        });
        callback(blob);
      });
  });
  afterEach(() => {
    resetTauri();
    vi.restoreAllMocks();
    delete (document as { fonts?: unknown }).fonts;
  });

  /** Opens a 1280 × 720 source in the editor with a decoded frame. */
  async function openEditor() {
    sourceBackend(sourceInfo());
    await renderWithListeners(<Editor tools={toolsFound} />);
    await dropSource('C:/videos/one.mp4', { width: 1280, height: 720 });
  }
  const type = (name: 'Top text' | 'Bottom text', value: string) =>
    fireEvent.change(screen.getByRole('textbox', { name }), {
      target: { value },
    });
  const runExport = () =>
    act(async () =>
      fireEvent.click(screen.getByRole('button', { name: /^Export / }))
    );
  const renderEditor = () => renderSourceEditor({ info: sourceInfo() });

  test('the output preview draws both captions and follows the text size', async () => {
    await openEditor();
    type('Top text', 'TOP');
    type('Bottom text', '안녕');
    expect(
      previewStrokes().map(({ text, baseline }) => [text, baseline])
    ).toEqual([
      ['TOP', 'top'],
      ['안녕', 'bottom'],
    ]);
    // 12% of the 270 px side is 32 output pixels, drawn at the 474 px
    // output preview's 474 / 480 scale (the side-by-side half of jsdom's stage).
    expect(fontPixels(previewStrokes()[0]!.font)).toBeCloseTo(32 * (474 / 480));

    fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), {
      target: { value: '24' },
    });
    expect(screen.getByText('24%')).toBeInTheDocument();
    expect(fontPixels(previewStrokes()[0]!.font)).toBeCloseTo(65 * (474 / 480));
  });

  test('the output preview waits for the caption font before drawing captions', async () => {
    let finishLoading: () => void = () => {};
    let loaded = false;
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        check: () => loaded,
        load: () =>
          new Promise<void>((resolve) => {
            finishLoading = () => {
              loaded = true;
              resolve();
            };
          }),
      },
    });
    await openEditor();
    type('Top text', 'TOP');
    expect(previewStrokes()).toEqual([]);
    await act(async () => finishLoading());
    expect(previewStrokes().map(({ text }) => text)).toEqual(['TOP']);
  });

  test('exporting sends a caption image at the exact output size', async () => {
    const { request } = renderEditor();
    type('Bottom text', 'BOTTOM');
    fireEvent.click(screen.getByRole('button', { name: 'Rotate right' }));
    await runExport();
    const sent = request();
    expect(String.fromCharCode(...sent.captions!)).toBe('png 480x854');
    expect(sent.settings).toMatchObject({ bottomText: 'BOTTOM', rotation: 90 });
  });

  test('without captions no image is sent', async () => {
    const { request } = renderEditor();
    type('Top text', '   ');
    await runExport();
    expect(request().captions).toBeUndefined();
  });

  test('a new source clears the captions but keeps the text size', async () => {
    await openEditor();
    type('Top text', 'TOP');
    fireEvent.change(screen.getByRole('slider', { name: 'Text size' }), {
      target: { value: '20' },
    });
    await drop('C:/videos/two.mp4');
    await screen.findByRole('button', { name: 'Close two.mp4' });
    expect(screen.getByRole('textbox', { name: 'Top text' })).toHaveValue('');
    expect(screen.getByText('20%')).toBeInTheDocument();
  });
});
