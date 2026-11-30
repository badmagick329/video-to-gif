//! The Command tab's lines: every argument the builder makes survives rendering and splitting, the
//! tokens read bare, and the splitter agrees with Windows' own `CommandLineToArgvW`.

use std::path::PathBuf;

use serde_json::{Value, json};

use super::*;
use crate::export::domain::plan::ExportRequest;

/// A source path holding what the shells would otherwise act on.
const SOURCE: &str = r"C:\My Videos\it's 50% done; a|b & c (1).mp4";

/// A PNG header of `width` × `height`, all the request's caption check reads.
fn caption_png(width: u32, height: u32) -> Vec<u8> {
    let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
    png.extend(width.to_be_bytes());
    png.extend(height.to_be_bytes());
    png
}

fn merge(target: &mut Value, patch: Value) {
    match (target, patch) {
        (Value::Object(target), Value::Object(patch)) => {
            for (key, value) in patch {
                merge(target.entry(key).or_insert(Value::Null), value);
            }
        }
        (target, patch) => *target = patch,
    }
}

/// A 1920×1080 source with sound, exported 480 wide as every file type, plus `patch`.
fn plan(patch: Value) -> ExportPlan {
    let mut request = json!({
        "path": SOURCE,
        "info": {
            "duration": 10.0, "width": 1920, "height": 1080, "frameRate": 25.0,
            "videoCodec": "h264", "container": "mov,mp4,m4a,3gp,3g2,mj2", "audioCodec": "aac"
        },
        "settings": {
            "width": 480, "fps": 15, "speed": 1, "direction": "forward", "rotation": 0,
            "flipHorizontal": false, "flipVertical": false, "topText": "", "bottomText": "",
            "captionSize": 12, "fileTypes": ["gif", "webp", "mp4"], "gifColors": 256,
            "gifDither": "sierra2_4a", "gifEncoder": "ffmpeg", "gifskiQuality": 90,
            "gifskiMotionQuality": 90, "plays": 0, "webpQuality": 80, "keepSound": false
        },
        "keepSound": false,
        "commands": {}
    });
    merge(&mut request, patch);
    serde_json::from_value::<ExportRequest>(request)
        .unwrap()
        .validate(PathBuf::from(r"C:\out"))
        .unwrap()
}

/// Every combination the brief names: both GIF encoders, each direction, and a plain export or
/// one with a trim, a crop, captions, a speed change and sound kept.
fn plans() -> Vec<(String, ExportPlan)> {
    let extras = [
        ("plain", json!({})),
        (
            "trimmed, cropped, captioned, sped up, with sound",
            json!({
                "trim": { "start": 1.25, "end": 3.5 },
                "crop": { "x": 0.1, "y": 0.2, "width": 0.5, "height": 0.6 },
                "captions": caption_png(480, 324),
                "keepSound": true,
                "settings": { "speed": 1.5, "plays": 3 }
            }),
        ),
    ];
    let mut plans = Vec::new();
    for encoder in ["ffmpeg", "gifski"] {
        for direction in ["forward", "reverse", "boomerang"] {
            for (extra, patch) in &extras {
                let mut patch = patch.clone();
                merge(
                    &mut patch,
                    json!({ "settings": { "gifEncoder": encoder, "direction": direction } }),
                );
                plans.push((format!("{encoder} {direction} {extra}"), plan(patch)));
            }
        }
    }
    plans
}

fn strings(args: &[OsString]) -> Vec<String> {
    args.iter()
        .map(|arg| arg.to_str().unwrap().to_owned())
        .collect()
}

#[test]
fn each_ticked_file_type_gets_its_lines_and_a_runnable_line_with_the_real_paths() {
    for (what, plan) in plans() {
        let commands = export_commands(&plan);
        assert_eq!(
            commands.iter().map(|c| c.file_type).collect::<Vec<_>>(),
            plan.selection.settings.file_types,
            "{what}"
        );
        for command in commands {
            let file_type = command.file_type;
            let what = format!("{what} {file_type:?}");
            let lines = token_lines(&plan, file_type);
            assert_eq!(
                (&command.ffmpeg, &command.gifski),
                (&lines.ffmpeg, &lines.gifski),
                "{what}"
            );

            let output = PathBuf::from(r"C:\out").join(format!(
                "it's 50% done; a|b & c (1).{}",
                file_type.extension()
            ));
            let expected = runs(
                &plan,
                file_type,
                Path::new(SOURCE),
                &output,
                Path::new(CAPTIONS_TOKEN),
            );
            let mut words = split(&command.runnable).unwrap();
            assert_eq!(words.remove(0), "ffmpeg", "{what}");
            match expected.gifski {
                Some(gifski) => {
                    let pipe = words.iter().position(|w| w == "|").expect("a pipe");
                    let gifski_words = words.split_off(pipe);
                    assert_eq!(gifski_words[..2], ["|", "gifski"], "{what}");
                    assert_eq!(gifski_words[2..], strings(&gifski), "{what}");
                }
                None => assert!(!command.runnable.contains(" | "), "{what}"),
            }
            assert_eq!(words, strings(&expected.ffmpeg), "{what}");
            assert_eq!(
                command.runnable.contains("-i {captions}"),
                plan.captions.is_some(),
                "{what}"
            );
        }
    }
}

#[test]
fn a_command_crosses_ipc_in_camel_case_with_gifski_only_for_a_gifski_gif() {
    let plan = plan(json!({ "settings": { "gifEncoder": "gifski" } }));
    let commands = serde_json::to_value(export_commands(&plan)).unwrap();
    let keys = |i: usize| {
        let mut keys: Vec<&str> = commands[i]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        keys.sort_unstable();
        keys
    };
    assert_eq!(commands[0]["fileType"], "gif");
    assert_eq!(keys(0), ["ffmpeg", "fileType", "gifski", "runnable"]);
    assert_eq!(commands[2]["fileType"], "mp4");
    assert_eq!(keys(2), ["ffmpeg", "fileType", "runnable"]);
}

#[test]
fn the_token_lines_split_back_into_the_builders_arguments() {
    for (what, plan) in plans() {
        for &file_type in &plan.selection.settings.file_types {
            let what = format!("{what} {file_type:?}");
            let captions = plan.captions.is_some().then_some(Path::new(CAPTIONS_TOKEN));
            let pass = SinglePass {
                input: Path::new(INPUT_TOKEN),
                ..SinglePass::from_plan(&plan, file_type, Path::new(OUTPUT_TOKEN), captions)
            };
            let settings = &plan.selection.settings;
            let lines = token_lines(&plan, file_type);

            assert_eq!(
                split(&lines.ffmpeg).unwrap(),
                strings(&single_pass_args(&pass)),
                "{what}"
            );
            assert!(lines.ffmpeg.contains("-i {input}"), "{what}: {lines:?}");
            assert_eq!(
                lines.ffmpeg.contains("-i {captions}"),
                plan.captions.is_some(),
                "{what}"
            );
            if settings.piped_to_gifski(file_type) {
                let gifski = lines.gifski.as_deref().expect("a gifski line");
                assert_eq!(
                    split(gifski).unwrap(),
                    strings(&gifski_args(
                        settings,
                        plan.selection.size.width,
                        Path::new(OUTPUT_TOKEN)
                    )),
                    "{what}"
                );
                assert!(lines.ffmpeg.ends_with(" -"), "{what}: {lines:?}");
                assert!(gifski.ends_with("-o {output} -"), "{what}: {lines:?}");
            } else {
                assert_eq!(lines.gifski, None, "{what}");
                assert!(lines.ffmpeg.ends_with(" {output}"), "{what}: {lines:?}");
            }
        }
    }
}

#[test]
fn arguments_with_real_paths_split_back_into_themselves() {
    let output = Path::new(r"C:\Saved Clips\it's 50% done; a|b & c (1).gif");
    let captions = Path::new(r"C:\Users\me\AppData\Local\Temp\vtg 1\captions-1.png");
    for (what, plan) in plans() {
        for &file_type in &plan.selection.settings.file_types {
            let runs = runs(&plan, file_type, &plan.source, output, captions);
            for args in [Some(&runs.ffmpeg), runs.gifski.as_ref()]
                .into_iter()
                .flatten()
            {
                assert_eq!(
                    split(&render(args)).unwrap(),
                    strings(args),
                    "{what} {file_type:?}"
                );
            }
        }
    }
}

fn args(args: &[&str]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

/// Arguments that need quoting or escaping, and some that need neither.
const AWKWARD: &[&[&str]] = &[
    &["two words", "x"],
    &[r#"say "hi""#, r#""quoted""#, r#"a\"b"#, r#"a\\"b"#],
    &[
        r"C:\dir\",
        r"C:\my dir\",
        r"C:\my dir\\",
        r"\\server\share\x y",
    ],
    &[r"a\\b", r"\", r"\\", r"\ \"],
    &[
        "a;b", "a|b", "50%", "%PATH%", "a&b", "a,b", "$HOME", "it's", "a^b", "<x>",
    ],
    &["", "x", ""],
    &["a\tb", "\t", " ", "trailing "],
    &["{input}", "{output}", "{captions}", "{input}x", "{}"],
    &["-c:v", "libx264", "--repeat=-1", "+faststart", "0:a:0?"],
    &["naïve", "日本語 名前"],
];

#[test]
fn awkward_arguments_survive_the_round_trip() {
    for case in AWKWARD {
        let args = args(case);
        let line = render(&args);
        assert_eq!(split(&line).unwrap(), strings(&args), "{line}");
    }
}

#[test]
fn only_arguments_both_shells_pass_through_stay_bare() {
    let rendered = |arg: &str| render(&args(&[arg]));
    for bare in [
        "-i",
        "{input}",
        "{output}",
        "{captions}",
        r"C:\out\clip.gif",
        "--repeat=-1",
        "+faststart",
        "-c:v",
        "0.95",
    ] {
        assert_eq!(rendered(bare), bare);
    }
    assert_eq!(rendered(""), r#""""#);
    assert_eq!(rendered("two words"), r#""two words""#);
    assert_eq!(rendered("a;b"), r#""a;b""#);
    assert_eq!(rendered("{input}x"), r#""{input}x""#);
    assert_eq!(rendered(r"C:\my dir\"), r#""C:\my dir\\""#);
    assert_eq!(rendered(r#"a\"b"#), r#""a\\\"b""#);
    assert_eq!(
        render(&args(&["-i", r"C:\a b.mp4", "-y"])),
        r#"-i "C:\a b.mp4" -y"#
    );
}

#[test]
fn splitting_follows_the_windows_rules() {
    let split = |line: &str| split(line).unwrap();
    assert_eq!(split(""), Vec::<String>::new());
    assert_eq!(split(" \t a \t b  "), ["a", "b"]);
    assert_eq!(split(r#""a b" c"#), ["a b", "c"]);
    assert_eq!(split(r#"a"b c"d"#), ["ab cd"]);
    assert_eq!(split(r"a\\b"), [r"a\\b"]);
    assert_eq!(split(r#"a\\\"b"#), [r#"a\"b"#]);
    assert_eq!(split(r#""a\\" b"#), [r"a\", "b"]);
    assert_eq!(split(r#""" x"#), ["", "x"]);
    // `""` inside quotes is a `"` and closes them, so the space ends the argument.
    assert_eq!(split(r#""a""b c" d""#), [r#"a"b"#, "c d"]);
}

#[test]
fn an_edit_runs_with_the_apps_paths_and_reports_frame_times_just_before_its_output() {
    use crate::export::domain::args::{RUNNER_ARGS, custom_job_args};
    let with_runner = |rest: &[&str]| -> Vec<String> {
        RUNNER_ARGS
            .iter()
            .chain(rest)
            .map(|arg| (*arg).to_owned())
            .collect()
    };
    let source = Path::new(r"C:\My Videos\a b.mp4");
    let partial = Path::new(r"C:\out\a b.part-1-1.mp4");

    // A second output after the file's: the reporting belongs to the file's, so it goes before
    // `{output}`, not at the end.
    let edit = CommandEdit {
        ffmpeg: "-i {input} -c:v libx264 -crf 17 {output} -f null -".to_owned(),
        gifski: None,
    };
    let custom = CustomCommand::check(&edit, false, false).unwrap();
    let runs = custom.runs(source, partial, None);
    assert_eq!(runs.gifski, None);
    let args = custom_job_args(runs.ffmpeg, custom.ffmpeg_output_index(), false);
    assert_eq!(
        strings(&args),
        with_runner(&[
            "-i",
            r"C:\My Videos\a b.mp4",
            "-c:v",
            "libx264",
            "-crf",
            "17",
            "-stats_enc_pre:v:0",
            "pipe:1",
            "-stats_enc_pre_fmt:v:0",
            "encoded={t}",
            r"C:\out\a b.part-1-1.mp4",
            "-f",
            "null",
            "-",
        ])
    );

    // A gifski GIF: ffmpeg's frames leave by stdout, so its times go to stderr, before its last
    // argument; gifski writes the partial file.
    let edit = CommandEdit {
        ffmpeg: "-i {input} -i {captions} -f yuv4mpegpipe -".to_owned(),
        gifski: Some("--quality 50 -o {output} -".to_owned()),
    };
    let custom = CustomCommand::check(&edit, true, true).unwrap();
    let gif = Path::new(r"C:\out\a b.part-1-1.gif");
    let runs = custom.runs(source, gif, Some(Path::new(r"C:\t\captions-1.png")));
    assert_eq!(
        strings(runs.gifski.as_deref().unwrap()),
        ["--quality", "50", "-o", r"C:\out\a b.part-1-1.gif", "-"]
    );
    let args = custom_job_args(runs.ffmpeg, custom.ffmpeg_output_index(), true);
    assert_eq!(
        strings(&args),
        with_runner(&[
            "-i",
            r"C:\My Videos\a b.mp4",
            "-i",
            r"C:\t\captions-1.png",
            "-f",
            "yuv4mpegpipe",
            "-stats_enc_pre:v:0",
            "pipe:2",
            "-stats_enc_pre_fmt:v:0",
            "encoded={t}",
            "-",
        ])
    );
}

#[test]
fn a_line_no_argument_list_can_mean_is_refused() {
    // Windows would run an unclosed quote to the end of the line; in an edit it is a typo.
    assert_eq!(super::split(r#"a "b c"#), Err(SplitError::UnclosedQuote));
    assert_eq!(
        super::split(r#"-i {input} "x"#),
        Err(SplitError::UnclosedQuote)
    );
    assert_eq!(super::split("-i a\0b"), Err(SplitError::Nul));
    // `""` inside quotes closes them, so this one is closed.
    assert_eq!(super::split(r#""a""b"#), Ok(vec![r#"a"b"#.to_owned()]));
}

/// Windows' own split of `line` as the arguments after a program name.
#[cfg(windows)]
fn windows_split(line: &str) -> Vec<String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::UI::Shell::CommandLineToArgvW;

    // The program name comes first because Windows parses it by other rules; the lines hold
    // arguments only.
    let wide: Vec<u16> = format!("program {line}")
        .encode_utf16()
        .chain([0])
        .collect();
    let mut count = 0;
    // SAFETY: `wide` is NUL-terminated; Windows returns `count` NUL-terminated strings in one
    // allocation, read before it is freed.
    unsafe {
        let argv = CommandLineToArgvW(wide.as_ptr(), &mut count);
        assert!(!argv.is_null());
        let args = (1..usize::try_from(count).unwrap())
            .map(|i| {
                let arg = *argv.add(i);
                let len = (0..).take_while(|&j| *arg.add(j) != 0).count();
                String::from_utf16(std::slice::from_raw_parts(arg, len)).unwrap()
            })
            .collect();
        LocalFree(argv.cast());
        args
    }
}

#[cfg(windows)]
#[test]
fn splitting_agrees_with_command_line_to_argv_w() {
    let lines = [
        r#"a b"#,
        r#""a b" c"#,
        r#"a"b c"d e"#,
        r#"a\\b \\\\ \"#,
        r#"a\"b a\\"b c" a\\\"b a\\\\"b c""#,
        r#""a\\" b"#,
        r#""" x "" "#,
        r#""a""b" c"#,
        r#""a""b c" d"#,
        r#"a"b"" c d"#,
        r#""""" """ """"""#,
        r#"a "b c"#,
        "\ta\t\"b\tc\"\t",
        r#"\"a\" "\"b\"" \\"#,
        r#"C:\dir\ "C:\my dir\\" "C:\x\""#,
    ];
    for line in lines {
        // Windows runs an unclosed quote to the end of the line, which `split` refuses; closing
        // it there must give Windows' arguments.
        let args = match split(line) {
            Err(SplitError::UnclosedQuote) => split(&format!("{line}\"")).unwrap(),
            other => other.unwrap(),
        };
        assert_eq!(args, windows_split(line), "{line}");
    }
    // And on every line the renderer makes.
    for (what, plan) in plans() {
        for &file_type in &plan.selection.settings.file_types {
            let runs = runs(
                &plan,
                file_type,
                &plan.source,
                Path::new(r"C:\a b\c.gif"),
                Path::new(r"C:\t\c.png"),
            );
            let line = render(&runs.ffmpeg);
            assert_eq!(split(&line).unwrap(), windows_split(&line), "{what}");
        }
    }
    for case in AWKWARD {
        let line = render(&args(case));
        assert_eq!(windows_split(&line), *case, "{line}");
    }
}
