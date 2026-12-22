use crate::shared::MAX_SAVE_SIZE;
use eu4save::{Eu4Error, Eu4ErrorKind};
use serde::Serialize;
use std::io;
use thiserror::Error;

#[derive(Error, Debug)]
pub enum Eu4GameError {
    #[error("eu4 file parsing error: {0}")]
    Parse(#[from] Eu4Error),

    #[error("eu4 deserialization error: {0}")]
    DeserializeDebug(String),

    #[error("eu4 deserialization error: {0}")]
    Deserialize(#[from] jomini::Error),

    #[error("eu4 binary save requires ironman token data")]
    MissingTokens,

    #[error("No meta file detected")]
    NoMeta,

    #[error("save has no start date")]
    NoStartDate,

    #[error("save file is too large at: {0} bytes")]
    TooLarge(usize),

    #[error("unable to inflate detected zstd data: {0}")]
    ZstdInflate(#[from] pdx_zstd::Error),

    #[error("unable to copy the save: {0}")]
    Copy(#[from] pdx_save_codec::Error),

    #[error("unable to read the save: {0}")]
    Io(#[from] io::Error),
}

impl Eu4GameError {
    /// The fault of the file, when the file and not the parser keeps the save
    /// from being read. `data` is the file that failed.
    pub fn save_file_error(&self, data: &[u8]) -> Option<SaveFileError> {
        match self {
            Eu4GameError::TooLarge(_) => Some(SaveFileError::TooLarge),
            Eu4GameError::Parse(error) => match error.kind() {
                // A zip that lacks a save's entries, like one of photos. The
                // parser stops listing at a bad entry and reports the rest
                // missing, so the zip must list in full.
                Eu4ErrorKind::MissingFile(_)
                    if rawzip::ZipArchive::from_slice(data)
                        .is_ok_and(|zip| zip.entries().all(|entry| entry.is_ok())) =>
                {
                    Some(SaveFileError::NotRecognized)
                }

                // A file that is neither a text nor a binary save is read as
                // a zip. A save that starts as a zip but has no end was cut
                // short. Other zip errors in a zip may be the parser's own.
                Eu4ErrorKind::Zip(_) if !data.starts_with(b"PK\x03\x04") => {
                    Some(SaveFileError::NotRecognized)
                }
                Eu4ErrorKind::Zip(e)
                    if matches!(e.kind(), rawzip::ErrorKind::MissingEndOfCentralDirectory) =>
                {
                    Some(SaveFileError::Incomplete)
                }
                _ => None,
            },
            _ => None,
        }
    }
}

/// A file that cannot be read as a save through a fault of its own. The
/// message is for the user, and JavaScript reads the variant as the error
/// name.
#[derive(Error, Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum SaveFileError {
    #[error("This file is not an EU4 save")]
    #[serde(rename = "SaveNotRecognized")]
    NotRecognized,

    #[error("This save is incomplete or corrupted")]
    #[serde(rename = "SaveIncomplete")]
    Incomplete,

    #[error("This save exceeds the {} MB limit when uncompressed", MAX_SAVE_SIZE >> 20)]
    #[serde(rename = "SaveTooLarge")]
    TooLarge,
}

impl SaveFileError {
    pub fn name(self) -> &'static str {
        match self {
            SaveFileError::NotRecognized => "SaveNotRecognized",
            SaveFileError::Incomplete => "SaveIncomplete",
            SaveFileError::TooLarge => "SaveTooLarge",
        }
    }
}

/// Game data that does not decode
#[derive(Error, Debug)]
pub enum GameDataError {
    #[error("unable to inflate game data: {0}")]
    Inflate(#[from] pdx_zstd::Error),

    #[error("unable to decode game data: {0}")]
    Decode(#[from] bitcode::Error),
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared::{Eu4Parser, parse_meta};
    use pdx_tokens::FlatResolver;
    use std::io::{Cursor, Write};

    /// A zip of zstd entries, each a name, its data, and the uncompressed
    /// size it claims
    fn zip(entries: &[(&str, &[u8], u64)]) -> Vec<u8> {
        let mut archive = rawzip::ZipArchiveWriter::new(Cursor::new(Vec::new()));
        for (name, data, size) in entries {
            let (mut entry, _) = archive
                .new_file(name)
                .compression_method(rawzip::CompressionMethod::ZSTD)
                .start()
                .unwrap();
            entry
                .write_all(&pdx_zstd::encode_all(data, 1).unwrap())
                .unwrap();
            entry
                .finish(rawzip::DataDescriptorOutput::new(0, *size))
                .unwrap();
        }
        archive.finish().unwrap().into_inner()
    }

    fn meta_error(data: &[u8]) -> Option<SaveFileError> {
        let error = parse_meta(data, &FlatResolver::empty()).unwrap_err();
        error.save_file_error(data)
    }

    #[test]
    fn zip_of_other_files_is_not_a_save() {
        let photos = zip(&[("photo.jpg", b"\xff\xd8\xff\xe0", 4)]);
        assert_eq!(meta_error(&photos), Some(SaveFileError::NotRecognized));
    }

    #[test]
    fn zip_that_does_not_list_is_not_the_file_at_fault() {
        let mut save = zip(&[("meta", b"EU4txt\ndate=1444.11.11\n", 23)]);
        // Break the signature of the central directory's first entry
        let end = save.len();
        let directory = u32::from_le_bytes(save[end - 6..end - 2].try_into().unwrap());
        save[directory as usize] = 0;
        assert_eq!(meta_error(&save), None);
    }

    #[test]
    fn file_that_is_no_zip_is_not_a_save() {
        assert_eq!(
            meta_error(b"\x89PNG\r\n\x1a\n"),
            Some(SaveFileError::NotRecognized)
        );
    }

    #[test]
    fn zip_cut_short_is_incomplete() {
        let save = zip(&[("meta", b"EU4txt\ndate=1444.11.11\n", 23)]);
        let partial = &save[..save.len() / 2];
        assert_eq!(meta_error(partial), Some(SaveFileError::Incomplete));
    }

    #[test]
    fn zip_with_an_end_the_parser_rejects_is_not_the_file_at_fault() {
        let mut save = zip(&[("meta", b"EU4txt\ndate=1444.11.11\n", 23)]);
        // Point the end record's central directory offset past the file
        let end = save.len();
        save[end - 6..end - 2].copy_from_slice(&(end as u32).to_le_bytes());
        assert_eq!(meta_error(&save), None);
    }

    #[test]
    fn save_over_the_limit_is_too_large() {
        let size = (MAX_SAVE_SIZE + 1) as u64;
        let save = zip(&[
            ("meta", b"EU4txt", 6),
            ("gamestate", b"EU4txt", size),
            ("ai", b"EU4txt", 6),
        ]);
        let error = Eu4Parser::new()
            .parse_with(&save, &FlatResolver::empty())
            .unwrap_err();
        assert_eq!(error.save_file_error(&save), Some(SaveFileError::TooLarge));
    }

    #[test]
    fn save_the_parser_rejects_is_not_the_file_at_fault() {
        assert_eq!(meta_error(b"EU4txt\ndate=1444.11.11\nplayer={"), None);
    }
}
