# video-to-gif

A Windows desktop app for turning videos into GIF, WebP and MP4 using your own `ffmpeg` and optional `gifski`.

https://github.com/user-attachments/assets/4f427af9-6431-43d9-9f0b-c3ba5f278da7

- **Visual editor:** Trim, crop, resize and preview the output live beside the source.
- **Multi-format export:** Export GIF, WebP and MP4 in one run, with background size estimates beforehand and copy-to-clipboard files after.
- **Editable commands:** Inspect, copy or edit the `ffmpeg` and `gifski` arguments for each format, then export with your version.

## Requirements

- Windows 10 or 11
- `ffmpeg` and `ffprobe` 6.1+ on `PATH`
- Optional: [gifski](https://gif.ski) on `PATH` for higher-quality GIFs (`cargo install gifski`)

## Install

Download `video-to-gif_0.3.0_x64-setup.exe` from [Releases](https://github.com/badmagick329/video-to-gif/releases/latest) and run it.

## Development

Requires stable Rust, Node.js and pnpm.

```sh
pnpm install     # install frontend dependencies
pnpm tauri dev   # run with hot reload
pnpm check       # fmt, clippy, cargo test, tsc, eslint, vitest
pnpm tauri build # build the Windows installer
```

Built with Tauri 2 (Rust backend, React and TypeScript frontend). Architecture notes and design decisions live in [docs/](docs/README.md).
