use crate::Eu4GameError;
use base64::Engine;
use eu4save::{
    CountryTag, Encoding, Eu4Error, Eu4File,
    file::{Eu4Modeller, Eu4SliceFileKind},
    models::{Eu4Save, GameState, Meta},
    query::Query,
};
use highway::{HighwayHash, HighwayHasher, Key};
use jomini::binary::TokenResolver;
use pdx_tokens::FlatResolver;
use serde::{Deserializer, de::DeserializeOwned};
use std::io::Read;

// This file contains code that is shared between the server and wasm, but not strictly relevant to
// the save file.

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

pub struct SaveCheckSummerReader<'a> {
    reader: Box<dyn Read + 'a>,
    hasher: &'a mut SaveCheckSummer,
}

impl<'a> std::fmt::Debug for SaveCheckSummerReader<'a> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SaveCheckSummerReader").finish()
    }
}

impl Read for SaveCheckSummerReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self.reader.read(buf) {
            Ok(x) => {
                self.hasher.append(&buf[..x]);
                Ok(x)
            }
            Err(e) => Err(e),
        }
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
    let mut hash = HighwayHasher::new(new_key());
    for tag in [*b"REB", *b"PIR", *b"NAT"] {
        let seed = query
            .country(&CountryTag::new(tag))
            .map_or(0, |x| x.decision_seed);
        hash.append(&seed.to_le_bytes());
    }
    hash.append(&query.save().game.start_date.to_binary().to_le_bytes());

    let output = hash.finalize256();
    let bytes = copy_hash_output_to_byte_array(output);
    base64::engine::general_purpose::STANDARD.encode(bytes)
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

    pub fn parse_with(
        &self,
        data: &[u8],
        resolver: &FlatResolver,
    ) -> Result<Eu4SaveOutput, Eu4GameError> {
        let mut hasher = SaveCheckSummer::new(self.hash);
        if pdx_zstd::is_zstd_compressed(data) {
            let reader = pdx_zstd::Decoder::from_slice(data)?;
            let (save, encoding) = {
                let mut reader = SaveCheckSummerReader {
                    reader: Box::new(reader),
                    hasher: &mut hasher,
                };
                let mut modeller = Eu4Modeller::from_reader(&mut reader, resolver);
                let save: Eu4Save = self.deserialize(&mut modeller)?;
                let encoding = modeller.encoding();
                (save, encoding)
            };
            Ok(Eu4SaveOutput {
                save,
                encoding,
                hash: hasher.finish(),
            })
        } else {
            let mut file = Eu4File::from_slice(data)?;
            let file_size = file.size();
            if file_size > 300 * 1024 * 1024 {
                return Err(Eu4GameError::TooLarge(file_size));
            }

            let encoding = file.encoding();
            if encoding.is_binary() && resolver.is_empty() {
                return Err(Eu4GameError::MissingTokens);
            }

            match file.kind_mut() {
                Eu4SliceFileKind::Text(x) => {
                    hasher.append(x.get_ref());
                    // Eu4Modeller shares one text model with the zip and zstd paths
                    let mut modeller = Eu4Modeller::from_reader(x.get_ref(), resolver)
                        .with_encoding(Encoding::Text);
                    let save: Eu4Save = self.deserialize(&mut modeller)?;
                    Ok(Eu4SaveOutput {
                        save,
                        encoding,
                        hash: hasher.finish(),
                    })
                }
                Eu4SliceFileKind::Binary(x) => {
                    hasher.append(x.get_ref());
                    let mut modeller = x.deserializer(resolver);
                    let save: Eu4Save = self.deserialize(&mut modeller)?;
                    Ok(Eu4SaveOutput {
                        save,
                        encoding,
                        hash: hasher.finish(),
                    })
                }
                Eu4SliceFileKind::Zip(zip) => {
                    let meta = zip.get(eu4save::file::Eu4FileEntryName::Meta)?;
                    let meta: Meta = {
                        let reader = SaveCheckSummerReader {
                            reader: Box::new(meta),
                            hasher: &mut hasher,
                        };
                        let mut modeller = Eu4Modeller::from_reader(reader, resolver);
                        self.deserialize(&mut modeller)?
                    };

                    let gamestate = zip.get(eu4save::file::Eu4FileEntryName::Gamestate)?;
                    let gamestate: GameState = {
                        let reader = SaveCheckSummerReader {
                            reader: Box::new(gamestate),
                            hasher: &mut hasher,
                        };
                        let mut modeller = Eu4Modeller::from_reader(reader, resolver);
                        self.deserialize(&mut modeller)?
                    };

                    let ai = zip.get(eu4save::file::Eu4FileEntryName::Ai)?;
                    {
                        let mut reader = SaveCheckSummerReader {
                            reader: Box::new(ai),
                            hasher: &mut hasher,
                        };
                        std::io::copy(&mut reader, &mut std::io::sink())?;
                    };

                    let save = Eu4Save {
                        meta,
                        game: gamestate,
                    };
                    Ok(Eu4SaveOutput {
                        save,
                        encoding,
                        hash: hasher.finish(),
                    })
                }
            }
        }
    }
}

pub fn parse_meta(data: &[u8], resolver: &FlatResolver) -> Result<Meta, Eu4GameError> {
    if pdx_zstd::is_zstd_compressed(data) {
        let mut decoder = pdx_zstd::Decoder::from_slice(data)?;
        let mut modeller = Eu4Modeller::from_reader(&mut decoder, resolver);
        return Ok(modeller.deserialize()?);
    }

    {
        let file = Eu4File::from_slice(data)?;
        match file.kind() {
            Eu4SliceFileKind::Zip(zip) => {
                let meta = zip.get(eu4save::file::Eu4FileEntryName::Meta)?;
                let mut modeller = Eu4Modeller::from_reader(meta, resolver);
                let res = serde_path_to_error::deserialize(&mut modeller)
                    .map_err(|e| Eu4GameError::DeserializeDebug(e.to_string()))?;
                Ok(res)
            }
            _ => {
                let mut modeller = Eu4Modeller::from_reader(data, resolver);
                let res = serde_path_to_error::deserialize(&mut modeller)
                    .map_err(|e| Eu4GameError::DeserializeDebug(e.to_string()))?;
                Ok(res)
            }
        }
    }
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
