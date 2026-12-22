use crate::Eu4GameError;
use base64::Engine;
use eu4save::{
    CountryTag, Encoding, Eu4Date, Eu4Error, Eu4ErrorKind, Eu4File,
    file::{Eu4FileEntryName, Eu4Modeller, Eu4SliceFileKind},
    models::{Eu4Save, Meta},
    query::Query,
};
use highway::{HighwayHash, HighwayHasher, Key};
use jomini::{ParserSource, binary::TokenResolver};
use pdx_tokens::FlatResolver;
use serde::{Deserializer, de::DeserializeOwned};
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

/// The [`playthrough_id`] of a save, read without a full parse.
///
/// The fields come early in the gamestate: `start_date` within its first
/// kilobytes, and the rebel, pirate and native countries first in
/// `countries`. So the read stops there and skips the blocks before them,
/// such as `provinces`, without building their values.
pub fn read_playthrough_id(data: &[u8], resolver: &FlatResolver) -> Result<String, Eu4GameError> {
    if pdx_zstd::is_zstd_compressed(data) {
        return stream_playthrough_id(pdx_zstd::Decoder::from_slice(data)?, resolver);
    }
    match Eu4File::from_slice(data)?.kind() {
        Eu4SliceFileKind::Zip(zip) => {
            stream_playthrough_id(zip.get(Eu4FileEntryName::Gamestate)?, resolver)
        }
        _ => stream_playthrough_id(data, resolver),
    }
}

/// [`read_playthrough_id`] of a save that is not a ZIP, or of a gamestate.
pub fn stream_playthrough_id(
    mut reader: impl Read,
    resolver: &FlatResolver,
) -> Result<String, Eu4GameError> {
    let mut header = [0u8; 6];
    reader.read_exact(&mut header)?;
    let source = ParserSource::from_reader(reader);
    let fields = match &header {
        b"EU4txt" => scan_text(source)?,
        b"EU4bin" => scan_binary(source, resolver)?,
        _ => return Err(Eu4Error::from(Eu4ErrorKind::UnknownHeader).into()),
    };
    let start_date = fields.start_date.ok_or(Eu4GameError::NoStartDate)?;
    Ok(hash_playthrough(fields.seeds, start_date))
}

fn scan_text(source: ParserSource<'_>) -> Result<PlaythroughFields, Eu4GameError> {
    scan_fields(&mut TextTokens(jomini::text::TokenReader::from_source(
        source,
    )))
}

fn scan_binary(
    source: ParserSource<'_>,
    resolver: &FlatResolver,
) -> Result<PlaythroughFields, Eu4GameError> {
    if resolver.is_empty() {
        return Err(Eu4GameError::MissingTokens);
    }
    let reader = jomini::binary::TokenReader::from_source(source);
    scan_fields(&mut BinaryTokens { reader, resolver })
}

#[derive(Default)]
struct PlaythroughFields {
    start_date: Option<Eu4Date>,
    /// A missing country or seed counts as 0, as in a full parse.
    seeds: [i32; 3],
}

/// A token of either encoding, as far as the scan cares.
enum Item<'a> {
    Open,
    Close,
    Equal,
    Text(&'a [u8]),
    Int(i32),
    Other,
}

trait Tokens {
    fn next(&mut self) -> Result<Option<Item<'_>>, Eu4GameError>;
    /// Skip the rest of the block that the last `Open` started.
    fn skip_container(&mut self) -> Result<(), Eu4GameError>;
}

struct TextTokens<'a>(jomini::text::TokenReader<'a>);

impl Tokens for TextTokens<'_> {
    fn next(&mut self) -> Result<Option<Item<'_>>, Eu4GameError> {
        use jomini::text::Token;
        let token = self.0.next().map_err(jomini::Error::from)?;
        Ok(token.map(|token| match token {
            Token::Open => Item::Open,
            Token::Close => Item::Close,
            Token::Operator(_) => Item::Equal,
            Token::Unquoted(x) | Token::Quoted(x) => Item::Text(x.as_bytes()),
        }))
    }

    fn skip_container(&mut self) -> Result<(), Eu4GameError> {
        Ok(self.0.skip_container().map_err(jomini::Error::from)?)
    }
}

struct BinaryTokens<'a, 'r> {
    reader: jomini::binary::TokenReader<'a>,
    resolver: &'a FlatResolver<'r>,
}

impl Tokens for BinaryTokens<'_, '_> {
    fn next(&mut self) -> Result<Option<Item<'_>>, Eu4GameError> {
        use jomini::binary::Token;
        let resolver = self.resolver;
        let token = self.reader.next().map_err(jomini::Error::from)?;
        Ok(token.map(|token| match token {
            Token::Open => Item::Open,
            Token::Close => Item::Close,
            Token::Equal => Item::Equal,
            Token::Id(id) => resolver
                .resolve(id)
                .map_or(Item::Other, |x| Item::Text(x.as_bytes())),
            Token::Unquoted(x) | Token::Quoted(x) => Item::Text(x.as_bytes()),
            Token::I32(x) => Item::Int(x),
            Token::U32(x) => i32::try_from(x).map_or(Item::Other, Item::Int),
            _ => Item::Other,
        }))
    }

    fn skip_container(&mut self) -> Result<(), Eu4GameError> {
        Ok(self.reader.skip_container().map_err(jomini::Error::from)?)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Field {
    StartDate,
    Countries,
    DecisionSeed,
    Tag(usize),
    Other,
}

enum Step {
    /// The end of the data, which ends every block.
    End,
    /// The end of the block.
    Close,
    /// A key whose value is a block, which the caller reads or skips.
    Block(Field),
    StartDate(Option<Eu4Date>),
    DecisionSeed(i32),
    /// Another value, or a token that is not a key, such as a value of an array.
    Skipped,
}

/// Read a key and its value.
fn next_step(
    tokens: &mut impl Tokens,
    classify: impl Fn(&[u8]) -> Field,
) -> Result<Step, Eu4GameError> {
    let field = match tokens.next()? {
        None => return Ok(Step::End),
        Some(Item::Close) => return Ok(Step::Close),
        Some(Item::Text(key)) => classify(key),
        // A key that is a number or an unknown token still has a value to
        // read, or the value would be taken for the next key.
        Some(Item::Int(_) | Item::Other) => Field::Other,
        Some(Item::Open) => {
            tokens.skip_container()?;
            return Ok(Step::Skipped);
        }
        Some(Item::Equal) => return Ok(Step::Skipped),
    };
    let step = match tokens.next()? {
        Some(Item::Equal) => None,
        token => Some(value_step(field, token)),
    };
    match step {
        Some(step) => Ok(step),
        None => Ok(value_step(field, tokens.next()?)),
    }
}

fn value_step(field: Field, token: Option<Item<'_>>) -> Step {
    let Some(item) = token else {
        return Step::End;
    };
    match (field, item) {
        (_, Item::Close) => Step::Close,
        (_, Item::Open) => Step::Block(field),
        (Field::StartDate, Item::Text(x)) => Step::StartDate(Eu4Date::parse(x).ok()),
        (Field::StartDate, Item::Int(x)) => Step::StartDate(Eu4Date::from_binary(x)),
        (Field::StartDate, _) => Step::StartDate(None),
        (Field::DecisionSeed, Item::Int(x)) => Step::DecisionSeed(x),
        (Field::DecisionSeed, Item::Text(x)) => Step::DecisionSeed(
            std::str::from_utf8(x)
                .ok()
                .and_then(|x| x.parse().ok())
                .unwrap_or(0),
        ),
        (Field::DecisionSeed, _) => Step::DecisionSeed(0),
        _ => Step::Skipped,
    }
}

fn scan_fields(tokens: &mut impl Tokens) -> Result<PlaythroughFields, Eu4GameError> {
    let mut fields = PlaythroughFields::default();
    let top = |key: &[u8]| match key {
        b"start_date" => Field::StartDate,
        b"countries" => Field::Countries,
        _ => Field::Other,
    };
    loop {
        match next_step(tokens, top)? {
            Step::End => return Ok(fields),
            Step::StartDate(date) => fields.start_date = date,
            Step::Block(Field::Countries) => {
                if scan_countries(tokens, &mut fields)? {
                    return Ok(fields);
                }
            }
            Step::Block(_) => tokens.skip_container()?,
            // Some saves close more blocks than they open.
            Step::Close | Step::DecisionSeed(_) | Step::Skipped => {}
        }
    }
}

/// Read the seeds, and return true when the scan can stop inside the block.
fn scan_countries(
    tokens: &mut impl Tokens,
    fields: &mut PlaythroughFields,
) -> Result<bool, Eu4GameError> {
    let tag = |key: &[u8]| {
        PLAYTHROUGH_TAGS
            .iter()
            .position(|tag| tag == key)
            .map_or(Field::Other, Field::Tag)
    };
    let mut found = [false; 3];
    loop {
        match next_step(tokens, tag)? {
            Step::End | Step::Close => return Ok(false),
            Step::Block(Field::Tag(index)) => {
                fields.seeds[index] = scan_seed(tokens)?;
                found[index] = true;
                // The scan does not resume after the block, so the start date
                // must be known.
                if found.iter().all(|x| *x) && fields.start_date.is_some() {
                    return Ok(true);
                }
            }
            Step::Block(_) => tokens.skip_container()?,
            Step::StartDate(_) | Step::DecisionSeed(_) | Step::Skipped => {}
        }
    }
}

fn scan_seed(tokens: &mut impl Tokens) -> Result<i32, Eu4GameError> {
    let field = |key: &[u8]| {
        if key == b"decision_seed" {
            Field::DecisionSeed
        } else {
            Field::Other
        }
    };
    let mut seed = 0;
    loop {
        match next_step(tokens, field)? {
            Step::End | Step::Close => return Ok(seed),
            Step::DecisionSeed(x) => seed = x,
            Step::Block(_) => tokens.skip_container()?,
            Step::StartDate(_) | Step::Skipped => {}
        }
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

    /// Parse a ZIP of any size, and give the same save with Zstd entries.
    pub fn parse_and_copy(
        &self,
        data: Vec<u8>,
        level: i32,
        resolver: &FlatResolver,
    ) -> Result<(Eu4SaveOutput, Vec<u8>), Eu4GameError> {
        let mut hasher = SaveCheckSummer::new(self.hash);
        let mut copy = pdx_save_codec::ArchiveCopy::new(data, level)?;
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
