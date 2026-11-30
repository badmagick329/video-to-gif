import { Crop } from './types';
import type { Size } from './output-preview';

/**
 * An encoded output's format. Called "file type" because "output format"
 * named one of mgck's simple-mode presets.
 */
export type FileType = 'gif' | 'webp' | 'mp4';

export const fileTypeOrder: readonly FileType[] = ['gif', 'webp', 'mp4'];

export const fileTypeInfo: Record<
  FileType,
  { label: string; extension: string; mimeType: string; note: string }
> = {
  gif: {
    label: 'GIF',
    extension: '.gif',
    mimeType: 'image/gif',
    note: 'Works everywhere',
  },
  webp: {
    label: 'WebP',
    extension: '.webp',
    mimeType: 'image/webp',
    note: 'Smaller, sharper',
  },
  mp4: {
    label: 'MP4',
    extension: '.mp4',
    mimeType: 'video/mp4',
    note: 'Tiny, can have sound',
  },
};

/**
 * What makes the GIF: ffmpeg's palette filters, or the user's own gifski fed frames by ffmpeg.
 * gifski is offered only when the startup check found it on PATH.
 */
export type GifEncoder = 'ffmpeg' | 'gifski';

export const gifEncoderOptions: ReadonlyArray<{
  value: GifEncoder;
  label: string;
}> = [
  { value: 'ffmpeg', label: 'FFmpeg (palette)' },
  { value: 'gifski', label: 'gifski (high quality)' },
];

/** The encoder a GIF is made with: gifski only while it is on PATH, FFmpeg otherwise. */
export function usableGifEncoder(
  settings: OutputSettings,
  gifskiFound: boolean
): OutputSettings {
  return settings.gifEncoder === 'gifski' && !gifskiFound
    ? { ...settings, gifEncoder: 'ffmpeg' }
    : settings;
}

export type GifDither = 'sierra2_4a' | 'floyd_steinberg' | 'bayer' | 'none';

export const gifDitherOptions: ReadonlyArray<{
  value: GifDither;
  label: string;
}> = [
  { value: 'sierra2_4a', label: 'Smooth (recommended)' },
  { value: 'floyd_steinberg', label: 'Fine grain' },
  { value: 'bayer', label: 'Pattern (smallest files)' },
  { value: 'none', label: 'None (flat colours)' },
];

/** Times an animation plays; 0 is forever. */
export const playsOptions: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Forever' },
  { value: 1, label: 'Play once' },
  { value: 2, label: 'Play twice' },
  { value: 3, label: 'Play 3 times' },
];

/** Clockwise quarter turns, in degrees. */
export type Rotation = 0 | 90 | 180 | 270;

/**
 * Forward plays the selection as recorded; Boomerang plays it forward, then
 * backward, so the file is twice as long.
 */
export type Direction = 'forward' | 'reverse' | 'boomerang';

export const directionOptions: ReadonlyArray<{
  value: Direction;
  label: string;
}> = [
  { value: 'forward', label: 'Forward' },
  { value: 'reverse', label: 'Reverse' },
  { value: 'boomerang', label: 'Boomerang' },
];

/** gif-studio's speed slider steps. */
export const speedSteps = [
  0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 1.75, 2, 2.5, 3,
] as const;

/** FFmpeg's `atempo` keeps sound in step only between these speeds. */
const soundSpeedRange = { min: 0.5, max: 2 } as const;

/** Explicit user choices. Nothing here targets a file size. */
export type OutputSettings = {
  /** Output width before capping at the crop, or the crop's own width. */
  width: number | 'original';
  fps: number;
  /** Playback speed; one of `speedSteps`. */
  speed: number;
  direction: Direction;
  rotation: Rotation;
  flipHorizontal: boolean;
  flipVertical: boolean;
  /** Caption lines; blank draws nothing (`captions.ts`). */
  topText: string;
  bottomText: string;
  /** Caption size as a percentage of the output's shorter side. */
  captionSize: number;
  fileTypes: FileType[];
  gifEncoder: GifEncoder;
  /** FFmpeg's palette size and dithering; gifski picks its own palettes. */
  gifColors: number;
  gifDither: GifDither;
  /** gifski's `--quality`, 1 to 100. */
  gifskiQuality: number;
  /** gifski's `--motion-quality`, 1 to 100: lower drops more motion detail for a smaller file. */
  gifskiMotionQuality: number;
  /** Applies to GIF (either encoder) and WebP; MP4 players decide looping themselves. */
  plays: number;
  webpQuality: number;
  keepSound: boolean;
};

export const widthChoices = [240, 320, 400, 480, 640] as const;

export const settingLimits = {
  width: { min: 16, max: 4096 },
  fps: { min: 1, max: 60 },
  gifColors: { min: 2, max: 256 },
  gifskiQuality: { min: 1, max: 100 },
  gifskiMotionQuality: { min: 1, max: 100 },
  webpQuality: { min: 1, max: 100 },
  captionSize: { min: 5, max: 30 },
} as const;

export const defaultOutputSettings: OutputSettings = {
  width: 480,
  fps: 15,
  speed: 1,
  direction: 'forward',
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
  topText: '',
  bottomText: '',
  captionSize: 12,
  fileTypes: ['gif'],
  gifEncoder: 'ffmpeg',
  gifColors: 256,
  gifDither: 'sierra2_4a',
  // gifski's own default; its motion quality follows its quality when not given.
  gifskiQuality: 90,
  gifskiMotionQuality: 90,
  plays: 0,
  webpQuality: 80,
  keepSound: false,
};

/**
 * gif-studio starts each source unrotated, unflipped, forward and uncaptioned,
 * since those suit one recording; width, timing, quality, speed and caption
 * size carry over.
 */
export function forNewSource(settings: OutputSettings): OutputSettings {
  return {
    ...settings,
    direction: defaultOutputSettings.direction,
    rotation: defaultOutputSettings.rotation,
    flipHorizontal: defaultOutputSettings.flipHorizontal,
    flipVertical: defaultOutputSettings.flipVertical,
    topText: defaultOutputSettings.topText,
    bottomText: defaultOutputSettings.bottomText,
  };
}

/** The settings a new source starts with, in a line: file types, width and frame rate. */
export function carriedOverSummary(settings: OutputSettings): string {
  const types =
    fileTypeOrder
      .filter((type) => settings.fileTypes.includes(type))
      .map((type) => fileTypeInfo[type].label)
      .join(' + ') || 'No file type';
  const width =
    settings.width === 'original' ? 'original width' : `${settings.width} px`;
  return `${types} · ${width} · ${settings.fps} fps`;
}

export function rotate(rotation: Rotation, turn: 'left' | 'right'): Rotation {
  return ((rotation + (turn === 'right' ? 90 : 270)) % 360) as Rotation;
}

/** A quarter turn swaps the output's width and height. */
export function isSideways(rotation: Rotation): boolean {
  return rotation % 180 !== 0;
}

/**
 * Why MP4 sound can't follow these settings, or null when it can: `atempo`
 * keeps it in step only between 0.5× and 2×, and nothing plays sound backward.
 */
export function soundDropReason(
  settings: Pick<OutputSettings, 'speed' | 'direction'>
): string | null {
  if (settings.direction !== 'forward')
    return `No sound in ${settings.direction === 'reverse' ? 'Reverse' : 'Boomerang'}.`;
  if (
    settings.speed < soundSpeedRange.min ||
    settings.speed > soundSpeedRange.max
  )
    return `No sound at ${formatSpeed(settings.speed)}; it keeps up from ${formatSpeed(soundSpeedRange.min)} to ${formatSpeed(soundSpeedRange.max)}.`;
  return null;
}

export function formatSpeed(speed: number): string {
  return `${speed}×`;
}

/** Seconds of output: speed changes the length and Boomerang doubles it. */
export function outputSeconds(
  selectionSeconds: number,
  settings: Pick<OutputSettings, 'speed' | 'direction'>
): number {
  return (
    (selectionSeconds / settings.speed) *
    (settings.direction === 'boomerang' ? 2 : 1)
  );
}

export function clampSetting(
  name: keyof typeof settingLimits,
  value: number
): number {
  const { min, max } = settingLimits[name];
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** H.264 needs even sides; rounding down keeps the width within the crop. */
export function evenDown(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

/**
 * Source pixels FFmpeg's crop filter keeps. It truncates `iw*fraction`, so
 * this does too, which keeps the output preview's numbers equal to the file's.
 */
export function croppedSourceSize(
  crop: Crop | undefined,
  frame: Size
): Size {
  const fraction = crop ?? { x: 0, y: 0, width: 1, height: 1 };
  return {
    width: Math.max(1, Math.floor(frame.width * fraction.width)),
    height: Math.max(1, Math.floor(frame.height * fraction.height)),
  };
}

/** The crop as it leaves the rotate step, which runs before scaling. */
export function orientedSize(size: Size, rotation: Rotation): Size {
  return isSideways(rotation)
    ? { width: size.height, height: size.width }
    : size;
}

/**
 * Exact encoded size. The width is even and never wider than the rotated
 * crop; the height follows from `scale=W:-2`, which rounds to the nearest even
 * number.
 */
export function outputSize(
  width: OutputSettings['width'],
  cropped: Size,
  rotation: Rotation = 0
): Size & { native: number } {
  const turned = orientedSize(cropped, rotation);
  const native = evenDown(turned.width);
  const outWidth = width === 'original' ? native : Math.min(evenDown(width), native);
  const height = Math.max(
    2,
    Math.round((outWidth * turned.height) / turned.width / 2) * 2
  );
  return { width: outWidth, height, native };
}

export function frameCount(seconds: number, fps: number): number {
  return Math.max(1, Math.round(seconds * fps));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
  // Memory figures for the frame-memory guard run to gigabytes.
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}
