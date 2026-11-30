# The export command is editable; the programs are not

Status: Accepted (2026-11-30). Supersedes [Rust owns ffmpeg](2026-11-24-rust-owns-ffmpeg.md).

## Context

[Rust owns ffmpeg](2026-11-24-rust-owns-ffmpeg.md) kept every command line inside Rust: the frontend sent intent and could never run an arbitrary command. Epic VTG-16 shows each file type's ffmpeg command in the Command tab (VTG-17), and the owner asked to edit it and export with the edit (VTG-18), e.g. MP4's `-crf 20` to `-crf 17`, or gifski's `--quality`. That needs user-written arguments to reach ffmpeg and gifski. The owner settled the terms on 2026-11-30 (VTG-16).

## Decision

The frontend still sends intent, plus, per file type, an optional override: the arguments the user edited, as VTG-17's token lines (`{input}`, `{output}`, `{captions}`, quoted by the `CommandLineToArgvW` rules and split by the same `split`). An override is a snapshot that replaces that file type's whole command: trim input, filters and encoder.

What the user may change is the arguments only. What stays fixed:

- **The programs.** The app runs `ffmpeg` from PATH, and `gifski` from PATH for a gifski GIF, as argument lists through `std::process::Command`, never through a shell. A line names no program; a pipe, redirect or `&&` in it is an argument like any other.
- **`RUNNER_ARGS`** go first on every ffmpeg run, and frame-time reporting is added before the output, as for the app's own commands.
- **The paths.** Tokens stand for the source, the partial file and the caption PNG, and must be whole arguments. Rust substitutes them; the user never names the output. The output keeps the file type's extension and name (`ExportPlan::output_name`) through the partial file, and is published, numbered, cancelled and cleaned up as any other output.
- **Validation.** Rust checks each override at the IPC boundary before anything runs: the file type is ticked, each line is at most 32 KiB, has no NUL and splits cleanly, each token appears where and as often as the file type needs, and a gifski line is present exactly when the GIF is made by gifski.

## Consequences

- The residual risk is accepted: an ffmpeg argument can read and write any file the user can (another output, `-dump_attachment`, a filter that opens a file). The user writes these arguments on their own machine, as they could run ffmpeg themselves; nothing beyond PATH's own programs is executed, and the app loads no remote content into the webview that could write them.
- A custom command gives up its size estimate, the frame-memory guard for that file type, and exact progress: progress is the encoded seconds over the plan's output seconds, best effort.
- `split` and `render` are one quoting style for display, Copy and parsing, so a pasted-back line means what it showed.
- Code that builds arguments still lives in Rust's `export` slice ([architecture](../context/architecture.md) *Exporting*); the frontend holds overrides as text and never assembles a command.
