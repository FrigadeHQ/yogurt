//! The ways a microphone or an output is opened, in the order they are tried. All are shared mode, each on a fresh
//! client. The first three ask for a 200 ms buffer. One computer refused them all, on every microphone and output,
//! with "the parameter is incorrect" (#268), so the last one asks for nothing Windows could turn down: the device's
//! own format, no conversion, and the buffer size Windows picks itself.

/// AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY: Windows converts to the format asked for
pub const CONVERT: u32 = 0x8000_0000 | 0x0800_0000;
/// AUDCLNT_STREAMFLAGS_LOOPBACK: what an output plays
pub const LOOPBACK: u32 = 0x0002_0000;

/// 200 ms: room for a recorder that looks every 10 ms
pub const BUFFER_HNS: i64 = 2_000_000;
/// 0: Windows picks the smallest buffer its audio engine needs
pub const WINDOWS_BUFFER_HNS: i64 = 0;

#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Format {
    /// 48 kHz float in this many channels, converted by Windows
    Float48k(u16),
    /// the device's own format, just as Windows gives it; converted here
    Own,
}

#[derive(Debug, PartialEq, Clone, Copy)]
pub struct Try {
    pub format: Format,
    pub buffer_hns: i64,
}

pub const TRIES: [Try; 4] = [
    Try { format: Format::Float48k(1), buffer_hns: BUFFER_HNS },
    Try { format: Format::Float48k(2), buffer_hns: BUFFER_HNS },
    Try { format: Format::Own, buffer_hns: BUFFER_HNS },
    Try { format: Format::Own, buffer_hns: WINDOWS_BUFFER_HNS },
];

/// The stream flags of a try: conversion only where Windows is asked to convert, loopback only for an output
pub fn flags(format: Format, loopback: bool) -> u32 {
    let convert = if matches!(format, Format::Float48k(_)) { CONVERT } else { 0 };
    convert | if loopback { LOOPBACK } else { 0 }
}

/// Security software known to stop programs it doesn't trust from recording, by the name of its running program.
/// What the program sees is every device refusing to open with "the parameter is incorrect".
pub fn recording_guard<'a>(running: impl IntoIterator<Item = &'a str>) -> Option<&'static str> {
    running.into_iter().find_map(|name| match name.to_ascii_lowercase().as_str() {
        "avp.exe" | "avpui.exe" => Some("Kaspersky"),
        _ => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_worked_before_is_tried_first_and_in_the_same_order() {
        assert_eq!(
            TRIES[..3],
            [
                Try { format: Format::Float48k(1), buffer_hns: 2_000_000 },
                Try { format: Format::Float48k(2), buffer_hns: 2_000_000 },
                Try { format: Format::Own, buffer_hns: 2_000_000 },
            ]
        );
    }

    #[test]
    fn the_last_try_leaves_format_and_buffer_to_windows() {
        assert_eq!(TRIES.len(), 4);
        assert_eq!(TRIES[3], Try { format: Format::Own, buffer_hns: 0 });
        assert_eq!(flags(TRIES[3].format, false), 0);
        assert_eq!(flags(TRIES[3].format, true), LOOPBACK);
    }

    #[test]
    fn windows_converts_only_when_asked_for_48_khz() {
        assert_eq!(flags(Format::Float48k(1), false), 0x8800_0000);
        assert_eq!(flags(Format::Float48k(2), true), 0x8802_0000);
        assert_eq!(flags(Format::Own, false), 0);
        assert_eq!(flags(Format::Own, true), 0x0002_0000);
    }

    #[test]
    fn names_the_security_software_that_blocks_recording() {
        assert_eq!(recording_guard(["svchost.exe", "AVP.EXE", "Yogurt.exe"]), Some("Kaspersky"));
        assert_eq!(recording_guard(["svchost.exe", "Yogurt.exe"]), None);
    }
}
