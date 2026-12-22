use crate::Eu4GameError;
use base64::Engine;
use eu4save::{
    CountryTag, Encoding, Eu4Date, Eu4Error, Eu4File,
    file::{Eu4FileEntryName, Eu4Modeller, Eu4SliceFileKind},
    models::{Eu4Save, Meta},
    query::Query,
};
use highway::{HighwayHash, HighwayHasher, Key};
use jomini::binary::TokenResolver;
use pdx_tokens::FlatResolver;
use serde::{
    Deserialize, Deserializer,
    de::{DeserializeOwned, Error as _, IgnoredAny, MapAccess, Visitor},
};
use std::io::Read;

// This file contains code that is shared between the server and wasm, but not strictly relevant to
// the save file.

/// The largest save, uncompressed, that the parser reads, unless it is told
/// to read one of [any size](Eu4Parser::with_any_size)
pub const MAX_SAVE_SIZE: usize = 300 * 1024 * 1024;

fn new_key() -> Key {
    // Partition primes! No particular reason why I chose them.
    Key([10619863, 6620830889, 80630964769, 228204732751])
}

fn copy_hash_output_to_byte_array(data: [u64; 4]) -> [u8; 4 * std::mem::size_of::<u64>()] {
    const HASH_LEN: usize = 4;
    const U64_LEN: usize = std::mem::size_of::<u64>();
    const BYTE_LEN: usize = U64_LEN * HASH_LEN;

    let mut bytes: [u8; BYTE_LEN] = [0; BYTE_LEN];
    for i in 0..HASH_LEN {
        bytes[U64_LEN * i..U64_LEN * (i + 1)].copy_from_slice(&data[i].to_le_bytes());
    }

    bytes
}

#[derive(Debug)]
pub struct SaveCheckSummer {
    hasher: Option<HighwayHasher>,
}

impl SaveCheckSummer {
    pub fn new(enabled: bool) -> Self {
        Self {
            hasher: enabled.then(|| HighwayHasher::new(new_key())),
        }
    }

    pub fn append(&mut self, data: &[u8]) {
        if let Some(hasher) = self.hasher.as_mut() {
            hasher.append(data)
        }
    }

    fn append_all(&mut self, reader: &mut dyn Read) -> std::io::Result<()> {
        let mut reader = SaveCheckSummerReader {
            reader,
            hasher: self,
        };
        std::io::copy(&mut reader, &mut std::io::sink())?;
        Ok(())
    }

    pub fn finish(self) -> Option<String> {
        if let Some(hasher) = self.hasher {
            let hash = hasher.finalize256();
            let bytes = copy_hash_output_to_byte_array(hash);
            Some(base64::engine::general_purpose::STANDARD.encode(bytes))
        } else {
            None
        }
    }
}

/// Hashes what is read.
struct SaveCheckSummerReader<'a, R> {
    reader: R,
    hasher: &'a mut SaveCheckSummer,
}

impl<R: Read> Read for SaveCheckSummerReader<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self.reader.read(buf)?;
        self.hasher.append(&buf[..read]);
        Ok(read)
    }
}

/// The id shared by every save of one playthrough: a hash of the start date
/// and the `decision_seed` of the rebel (REB), pirate (PIR) and native (NAT)
/// countries. The game rolls these seeds once per playthrough and keeps them
/// across sessions.
///
/// The game's metadata `campaign_id` can't be used, as it changes every
/// session. Rulers can't be used either: the game creates some on the first
/// day, and later rewrites names, reuses records and purges history.
pub fn playthrough_id(query: &Query) -> String {
    let seeds = PLAYTHROUGH_TAGS.map(|tag| {
        query
            .country(&CountryTag::new(tag))
            .map_or(0, |x| x.decision_seed)
    });
    hash_playthrough(seeds, query.save().game.start_date)
}

const PLAYTHROUGH_TAGS: [[u8; 3]; 3] = [*b"REB", *b"PIR", *b"NAT"];

fn hash_playthrough(seeds: [i32; 3], start_date: Eu4Date) -> String {
    let mut hash = HighwayHasher::new(new_key());
    for seed in seeds {
        hash.append(&seed.to_le_bytes());
    }
    hash.append(&start_date.to_binary().to_le_bytes());

    let output = hash.finalize256();
    let bytes = copy_hash_output_to_byte_array(output);
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// The [`playthrough_id`] of a save, from the first part of its gamestate.
pub fn read_playthrough_id(data: &[u8], resolver: &FlatResolver) -> Result<String, Eu4GameError> {
    if pdx_zstd::is_zstd_compressed(data) {
        return stream_playthrough_id(&mut pdx_zstd::Decoder::from_slice(data)?, resolver);
    }
    match Eu4File::from_slice(data)?.kind() {
        Eu4SliceFileKind::Zip(zip) => {
            stream_playthrough_id(&mut zip.get(Eu4FileEntryName::Gamestate)?, resolver)
        }
        _ => stream_playthrough_id(&mut { data }, resolver),
    }
}

/// [`read_playthrough_id`] of a save that is not a ZIP, or of a gamestate.
pub fn stream_playthrough_id(
    reader: &mut dyn Read,
    resolver: &FlatResolver,
) -> Result<String, Eu4GameError> {
    let mut modeller = Eu4Modeller::from_reader(reader, resolver);
    let fields = PlaythroughFields::deserialize(&mut modeller)?;
    Ok(hash_playthrough(fields.seeds, fields.start_date))
}

/// What [`playthrough_id`] hashes. The game writes the start date in the first
/// kilobytes of the gamestate, and the three countries first in `countries`,
/// so the read ends there, long before the end of the save.
struct PlaythroughFields {
    start_date: Eu4Date,
    /// 0 for a country or a seed that the save lacks, as in a full parse.
    seeds: [i32; 3],
}

impl<'de> Deserialize<'de> for PlaythroughFields {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(field_identifier, rename_all = "snake_case")]
        enum Field {
            StartDate,
            Countries,
            #[serde(other)]
            Other,
        }

        struct Fields;
        impl<'de> Visitor<'de> for Fields {
            type Value = PlaythroughFields;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("a gamestate")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut start_date = None;
                let mut seeds = None;
                while start_date.is_none() || seeds.is_none() {
                    match map.next_key()? {
                        Some(Field::StartDate) => start_date = Some(map.next_value()?),
                        Some(Field::Countries) => seeds = Some(map.next_value()?),
                        Some(Field::Other) => {
                            map.next_value::<IgnoredAny>()?;
                        }
                        None => break,
                    }
                }
                Ok(PlaythroughFields {
                    start_date: start_date.ok_or_else(|| A::Error::missing_field("start_date"))?,
                    seeds: seeds.map_or([0; 3], |Seeds(x)| x),
                })
            }
        }
        deserializer.deserialize_struct("Gamestate", &["start_date", "countries"], Fields)
    }
}

struct Seeds([i32; 3]);

impl<'de> Deserialize<'de> for Seeds {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        struct Country {
            #[serde(default)]
            decision_seed: i32,
        }

        struct Countries;
        impl<'de> Visitor<'de> for Countries {
            type Value = Seeds;

            fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                formatter.write_str("countries")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Seeds, A::Error> {
                let mut seeds = [None; 3];
                while seeds.contains(&None)
                    && let Some(tag) = map.next_key::<CountryTag>()?
                {
                    match PLAYTHROUGH_TAGS.iter().position(|x| tag.as_bytes() == x) {
                        Some(i) => seeds[i] = Some(map.next_value::<Country>()?.decision_seed),
                        None => {
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                }
                Ok(Seeds(seeds.map(Option::unwrap_or_default)))
            }
        }
        deserializer.deserialize_map(Countries)
    }
}

/// Return true when the save contains more than one parsed player.
pub fn is_multiplayer(query: &Query) -> bool {
    query.players().len() > 1
}

#[derive(Debug)]
pub struct Eu4SaveOutput {
    pub save: Eu4Save,
    pub encoding: Encoding,
    pub hash: Option<String>,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct Eu4Parser {
    debug: bool,
    hash: bool,
    any_size: bool,
}

impl Eu4Parser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_debug(&mut self, debug: bool) -> &mut Self {
        self.debug = debug;
        self
    }

    pub fn with_hash(&mut self, hash: bool) -> &mut Self {
        self.hash = hash;
        self
    }

    /// Read a save of any size that fits in memory.
    pub fn with_any_size(&mut self, any_size: bool) -> &mut Self {
        self.any_size = any_size;
        self
    }

    #[cfg(feature = "embedded")]
    pub fn parse(&self, data: &[u8]) -> Result<Eu4SaveOutput, Eu4GameError> {
        let tokens = pdx_tokens::Eu4FlatTokens::new();
        self.parse_with(data, tokens.resolver())
    }

    fn deserialize<'de, T, D>(&self, deser: D) -> Result<T, Eu4GameError>
    where
        T: DeserializeOwned,
        D: Deserializer<'de, Error = Eu4Error>,
    {
        if self.debug {
            let mut track = serde_path_to_error::Track::new();
            let result = {
                let deser = serde_path_to_error::Deserializer::new(deser, &mut track);
                let mut erased = <dyn erased_serde::Deserializer>::erase(deser);
                erased_serde::deserialize(&mut erased)
            };
            result.map_err(|e| Eu4GameError::DeserializeDebug(format!("{}: {}", track.path(), e)))
        } else {
            Ok(T::deserialize(deser)?)
        }
    }

    /// Read a save, or a part of one that starts with its header.
    // One copy of the model's code for all sources: inlined, it adds 2 MB to the Wasm.
    #[inline(never)]
    fn read<T: DeserializeOwned>(
        &self,
        reader: &mut dyn Read,
        hasher: &mut SaveCheckSummer,
        resolver: &FlatResolver,
    ) -> Result<(T, Encoding), Eu4GameError> {
        let reader = SaveCheckSummerReader { reader, hasher };
        let mut modeller = Eu4Modeller::from_reader(reader, resolver);
        let value = self.deserialize(&mut modeller);
        let encoding = modeller.encoding();
        if encoding.is_binary() && resolver.is_empty() {
            return Err(Eu4GameError::MissingTokens);
        }
        Ok((value?, encoding))
    }

    pub fn parse_with(
        &self,
        data: &[u8],
        resolver: &FlatResolver,
    ) -> Result<Eu4SaveOutput, Eu4GameError> {
        if pdx_zstd::is_zstd_compressed(data) {
            return self.parse_stream(&mut pdx_zstd::Decoder::from_slice(data)?, resolver);
        }

        let file = Eu4File::from_slice(data)?;
        let file_size = file.size();
        if file_size > MAX_SAVE_SIZE && !self.any_size {
            return Err(Eu4GameError::TooLarge(file_size));
        }

        let Eu4SliceFileKind::Zip(zip) = file.kind() else {
            return self.parse_stream(&mut { data }, resolver);
        };
        let mut hasher = SaveCheckSummer::new(self.hash);
        let mut meta = zip.get(Eu4FileEntryName::Meta)?;
        let (meta, _) = self.read(&mut meta, &mut hasher, resolver)?;
        let mut game = zip.get(Eu4FileEntryName::Gamestate)?;
        let (game, _) = self.read(&mut game, &mut hasher, resolver)?;
        hasher.append_all(&mut zip.get(Eu4FileEntryName::Ai)?)?;
        Ok(Eu4SaveOutput {
            save: Eu4Save { meta, game },
            encoding: file.encoding(),
            hash: hasher.finish(),
        })
    }

    /// Parse a save that is not a ZIP, of any size.
    pub fn parse_stream(
        &self,
        reader: &mut dyn Read,
        resolver: &FlatResolver,
    ) -> Result<Eu4SaveOutput, Eu4GameError> {
        let mut hasher = SaveCheckSummer::new(self.hash);
        let (save, encoding) = self.read(reader, &mut hasher, resolver)?;
        Ok(Eu4SaveOutput {
            save,
            encoding,
            hash: hasher.finish(),
        })
    }

    /// Parse a ZIP of any size, and give a copy of it: the same save with Zstd
    /// entries, or `data` where the codec does not take what the parser does.
    pub fn parse_and_copy(
        &self,
        data: Vec<u8>,
        level: i32,
        resolver: &FlatResolver,
    ) -> Result<(Eu4SaveOutput, Vec<u8>), Eu4GameError> {
        let encode = || -> Result<_, Eu4GameError> {
            let mut hasher = SaveCheckSummer::new(self.hash);
            let mut copy = pdx_save_codec::ArchiveCopy::new(data.clone(), level)?;
            let (meta, encoding) = copy.read("meta", |x| self.read(x, &mut hasher, resolver))??;
            let (game, _) = copy.read("gamestate", |x| self.read(x, &mut hasher, resolver))??;
            copy.read("ai", |x| hasher.append_all(x))??;
            let output = Eu4SaveOutput {
                save: Eu4Save { meta, game },
                encoding: if encoding.is_binary() {
                    Encoding::BinaryZip
                } else {
                    Encoding::TextZip
                },
                hash: hasher.finish(),
            };
            Ok((output, copy.finish()?))
        };
        match encode() {
            Err(Eu4GameError::Copy(_)) => Ok((self.parse_with(&data, resolver)?, data)),
            result => result,
        }
    }
}

/// The metadata of a save.
pub fn parse_meta(data: &[u8], resolver: &FlatResolver) -> Result<Meta, Eu4GameError> {
    if pdx_zstd::is_zstd_compressed(data) {
        return stream_meta(&mut pdx_zstd::Decoder::from_slice(data)?, resolver);
    }
    match Eu4File::from_slice(data)?.kind() {
        Eu4SliceFileKind::Zip(zip) => stream_meta(&mut zip.get(Eu4FileEntryName::Meta)?, resolver),
        _ => stream_meta(&mut { data }, resolver),
    }
}

/// The metadata of a save that is not a ZIP.
pub fn stream_meta(reader: &mut dyn Read, resolver: &FlatResolver) -> Result<Meta, Eu4GameError> {
    let mut modeller = Eu4Modeller::from_reader(reader, resolver);
    serde_path_to_error::deserialize(&mut modeller)
        .map_err(|e| Eu4GameError::DeserializeDebug(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_checksummer() {
        let mut summer = SaveCheckSummer::new(true);
        summer.append(b"hello");
        summer.append(b"world");
        let hash = summer.finish().unwrap();
        assert_eq!(hash, "/p54eGIaz1s/t1mJgg7qSZwKd+s+R19l1t1xcdou/Yc=");
    }
}
