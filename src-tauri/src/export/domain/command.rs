//! The Command tab's text: the arguments an export runs, rendered as one line a user can read,
//! copy and paste into a shell, and split back into arguments.
//!
//! The lines come from the export's own builder ([`SinglePass::from_plan`], [`single_pass_args`],
//! [`gifski_args`]) given paths named after tokens, so what the tab shows cannot drift from what
//! an export runs. They leave out what changes no output byte:
//! [`crate::export::domain::args::RUNNER_ARGS`] and progress reporting.
//!
//! One quoting style serves display, Copy and parsing a user's edits: the Windows
//! `CommandLineToArgvW` rules, which ffmpeg reads its own command line with and
//! `std::process::Command` writes. Rendering and splitting both live here so their round trip is
//! tested in one place.

use std::ffi::OsString;
use std::path::Path;

use serde::Serialize;

use crate::export::domain::args::{SinglePass, gifski_args, single_pass_args};
use crate::export::domain::plan::ExportPlan;
use crate::export::domain::settings::FileType;

/// Stands for the source file, which the app owns.
pub const INPUT_TOKEN: &str = "{input}";
/// Stands for the output file: ffmpeg's for MP4, WebP and an ffmpeg GIF, gifski's `-o` for a
/// gifski GIF (whose ffmpeg writes `-`, stdout).
pub const OUTPUT_TOKEN: &str = "{output}";
/// Stands for the caption PNG, which exists only while an export runs.
pub const CAPTIONS_TOKEN: &str = "{captions}";

const TOKENS: [&str; 3] = [INPUT_TOKEN, OUTPUT_TOKEN, CAPTIONS_TOKEN];

/// The arguments of the runs that make one file type: ffmpeg's, and gifski's for a gifski GIF.
#[derive(Debug, Clone, PartialEq)]
pub struct Runs {
    pub ffmpeg: Vec<OsString>,
    pub gifski: Option<Vec<OsString>>,
}

/// The runs that make `file_type` from `plan`, reading `input` and writing `output`, with
/// `captions` when the plan has captions. The export's own builder with other paths: the token
/// lines and the runnable line differ from the export only in the paths they name.
pub fn runs(
    plan: &ExportPlan,
    file_type: FileType,
    input: &Path,
    output: &Path,
    captions: &Path,
) -> Runs {
    let captions = plan.captions.is_some().then_some(captions);
    let pass = SinglePass {
        input,
        ..SinglePass::from_plan(plan, file_type, output, captions)
    };
    let settings = &plan.selection.settings;
    Runs {
        ffmpeg: single_pass_args(&pass),
        gifski: settings
            .piped_to_gifski(file_type)
            .then(|| gifski_args(settings, plan.selection.size.width, output)),
    }
}

/// One file type's arguments as the Command tab shows them, without program names, with the
/// app's paths as [`INPUT_TOKEN`], [`OUTPUT_TOKEN`] and [`CAPTIONS_TOKEN`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenLines {
    pub ffmpeg: String,
    /// gifski's arguments, for a gifski GIF only.
    pub gifski: Option<String>,
}

/// The token lines for `file_type` of `plan`.
pub fn token_lines(plan: &ExportPlan, file_type: FileType) -> TokenLines {
    let runs = runs(
        plan,
        file_type,
        Path::new(INPUT_TOKEN),
        Path::new(OUTPUT_TOKEN),
        Path::new(CAPTIONS_TOKEN),
    );
    TokenLines {
        ffmpeg: render(&runs.ffmpeg),
        gifski: runs.gifski.as_deref().map(render),
    }
}

/// ffmpeg and gifski as found on PATH: the runnable line names the programs the way a user types
/// them, not the paths the app resolved.
const FFMPEG: &str = "ffmpeg";
const GIFSKI: &str = "gifski";

/// One ticked file type's command, as `export_command` returns it over IPC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportCommand {
    pub file_type: FileType,
    /// ffmpeg's [`TokenLines`] line.
    pub ffmpeg: String,
    /// gifski's [`TokenLines`] line, for a gifski GIF only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gifski: Option<String>,
    /// The whole line to paste into a shell: `ffmpeg <args>`, or `ffmpeg <args> | gifski <args>`
    /// for a gifski GIF, naming the real source and `<destination>\<output name>`. The caption
    /// PNG stays [`CAPTIONS_TOKEN`], since it exists only while an export runs.
    pub runnable: String,
}

/// Each ticked file type's command, in run order.
pub fn export_commands(plan: &ExportPlan) -> Vec<ExportCommand> {
    plan.selection
        .settings
        .file_types
        .iter()
        .map(|&file_type| {
            let TokenLines { ffmpeg, gifski } = token_lines(plan, file_type);
            // Rendered from the arguments rather than by swapping paths into the token line, so
            // the real paths get their own quoting.
            let output = plan.destination.join(plan.output_name(file_type));
            let runs = runs(
                plan,
                file_type,
                &plan.source,
                &output,
                Path::new(CAPTIONS_TOKEN),
            );
            let mut runnable = format!("{FFMPEG} {}", render(&runs.ffmpeg));
            if let Some(gifski) = &runs.gifski {
                runnable.push_str(&format!(" | {GIFSKI} {}", render(gifski)));
            }
            ExportCommand {
                file_type,
                ffmpeg,
                gifski,
                runnable,
            }
        })
        .collect()
}

/// `args` as one line that [`split`] turns back into exactly `args`, and that runs unchanged when
/// pasted after the program name into PowerShell 7 or cmd.
///
/// An argument made only of characters both shells pass through literally (ASCII letters and
/// digits and `-_.:/\=+`) stays bare, and so do the three tokens, so the line reads `-i {input}`.
/// Every other argument, the empty one included, is wrapped in `"` by the `CommandLineToArgvW`
/// rules: backslashes are doubled where they precede a `"` or the closing quote, and a `"` becomes
/// `\"`. Inside double quotes both shells leave spaces and `,;|&@(){}[]'<>^` alone.
///
/// Limits, none of which the app's own export meets: inside double quotes PowerShell still
/// expands `$` and a backtick and cmd still expands `%VAR%`, so a source path holding those may
/// not paste cleanly; and PowerShell reads neither `\"` nor a doubled backslash before the closing
/// quote the way `CommandLineToArgvW` does, so an argument holding `"` (which no Windows path can)
/// or a quoted one ending in `\` pastes wrong there. The tokens themselves are not shell syntax: a
/// line still holding one is for reading, not running.
pub fn render(args: &[OsString]) -> String {
    let mut line = String::new();
    for (index, arg) in args.iter().enumerate() {
        if index > 0 {
            line.push(' ');
        }
        // Every argument is built from UTF-8: the request's paths arrive as strings over IPC.
        let arg = arg.to_str().expect("arguments are UTF-8");
        if TOKENS.contains(&arg) || is_bare(arg) {
            line.push_str(arg);
        } else {
            quote(arg, &mut line);
        }
    }
    line
}

fn is_bare(arg: &str) -> bool {
    !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.:/\\=+".contains(c))
}

fn quote(arg: &str, line: &mut String) {
    line.push('"');
    let mut backslashes = 0;
    for c in arg.chars() {
        match c {
            '\\' => backslashes += 1,
            '"' => {
                push_backslashes(line, 2 * backslashes + 1);
                line.push('"');
                backslashes = 0;
            }
            _ => {
                push_backslashes(line, backslashes);
                line.push(c);
                backslashes = 0;
            }
        }
    }
    push_backslashes(line, 2 * backslashes);
    line.push('"');
}

fn push_backslashes(line: &mut String, count: usize) {
    line.extend(std::iter::repeat_n('\\', count));
}

/// Why a line could not be split into arguments. Nothing is refused yet; VTG-18, which parses
/// the user's edits, adds what it must refuse (an unclosed quote, a NUL).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SplitError {}

/// The arguments in `line`, by the `CommandLineToArgvW` rules for every argument after the
/// program name: spaces and tabs separate arguments outside quotes; `"` opens and closes quoting
/// and is dropped; inside quotes `""` is a literal `"` that also closes them; 2n backslashes before a `"` are n
/// backslashes and the `"` quotes, 2n+1 are n backslashes and a literal `"`; backslashes before
/// anything else are literal. The inverse of [`render`].
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "VTG-18 parses the user's edits with it")
)]
pub fn split(line: &str) -> Result<Vec<String>, SplitError> {
    let mut args = Vec::new();
    let mut chars = line.chars().peekable();
    loop {
        while chars.next_if(|&c| c == ' ' || c == '\t').is_some() {}
        if chars.peek().is_none() {
            return Ok(args);
        }
        let mut arg = String::new();
        let mut quoted = false;
        while let Some(&c) = chars.peek() {
            match c {
                ' ' | '\t' if !quoted => break,
                '\\' => {
                    let mut count = 0;
                    while chars.next_if_eq(&'\\').is_some() {
                        count += 1;
                    }
                    if chars.peek() == Some(&'"') {
                        push_backslashes(&mut arg, count / 2);
                        if count % 2 == 1 {
                            arg.push('"');
                            chars.next();
                        }
                        // An even run leaves the `"` to open or close quoting.
                    } else {
                        push_backslashes(&mut arg, count);
                    }
                }
                '"' => {
                    chars.next();
                    if quoted && chars.next_if_eq(&'"').is_some() {
                        // Windows also closes the quoting here, unlike the C runtime since 2008
                        // and Rust's std, which stay inside. ffmpeg reads its arguments with
                        // CommandLineToArgvW; the renderer never writes `""` inside quotes.
                        arg.push('"');
                        quoted = false;
                    } else {
                        quoted = !quoted;
                    }
                }
                _ => {
                    arg.push(c);
                    chars.next();
                }
            }
        }
        args.push(arg);
    }
}

#[cfg(test)]
mod tests;
