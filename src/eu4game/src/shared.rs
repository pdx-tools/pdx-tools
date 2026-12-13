use crate::Eu4GameError;
use base64::Engine;
use eu4save::{
    CountryTag, Encoding, Eu4Date, Eu4Error, Eu4ErrorKind, Eu4File,
    file::{Eu4FileEntryName, Eu4Modeller, Eu4SliceFileKind},
    models::{Eu4Save, GameState, Meta},
    query::Query,
};
use highway::{HighwayHash, HighwayHasher, Key};
use jomini::{ParserSource, binary::TokenResolver};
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
    let fields = if pdx_zstd::is_zstd_compressed(data) {
        scan_reader(pdx_zstd::Decoder::from_slice(data)?, resolver)?
    } else if data.starts_with(b"EU4") {
        scan_slice(data, resolver)?
    } else {
        // Read the entry directly: an early stop never reaches the checksum,
        // so the archive reader's verification is only overhead.
        let zip = rawzip::ZipArchive::from_slice(data)?;
        let mut entries = zip.entries();
        let record = loop {
            match entries.next_entry()? {
                Some(x) if x.file_path().as_ref() == b"gamestate" => break x,
                Some(_) => {}
                None => {
                    return Err(Eu4Error::from(Eu4ErrorKind::MissingFile(
                        Eu4FileEntryName::Gamestate,
                    ))
                    .into());
                }
            }
        };
        let entry = zip.get_entry(record.wayfinder())?;
        match record.compression_method() {
            rawzip::CompressionMethod::STORE => scan_slice(entry.data(), resolver)?,
            rawzip::CompressionMethod::DEFLATE => {
                scan_reader(flate2::bufread::DeflateDecoder::new(entry.data()), resolver)?
            }
            rawzip::CompressionMethod::ZSTD => {
                scan_reader(pdx_zstd::Decoder::from_slice(entry.data())?, resolver)?
            }
            _ => return Err(Eu4Error::from(Eu4ErrorKind::UnknownCompression).into()),
        }
    };
    let start_date = fields.start_date.ok_or(Eu4GameError::NoStartDate)?;
    Ok(hash_playthrough(fields.seeds, start_date))
}

fn scan_slice(data: &[u8], resolver: &FlatResolver) -> Result<PlaythroughFields, Eu4GameError> {
    let (header, body) = data
        .split_at_checked(6)
        .ok_or(Eu4Error::from(Eu4ErrorKind::UnknownHeader))?;
    scan_source(header, ParserSource::from_slice(body), resolver)
}

fn scan_reader(
    mut reader: impl Read,
    resolver: &FlatResolver,
) -> Result<PlaythroughFields, Eu4GameError> {
    let mut header = [0u8; 6];
    reader.read_exact(&mut header)?;
    scan_source(&header, ParserSource::from_reader(reader), resolver)
}

fn scan_source(
    header: &[u8],
    source: ParserSource<'_>,
    resolver: &FlatResolver,
) -> Result<PlaythroughFields, Eu4GameError> {
    match header {
        b"EU4txt" => scan_fields(&mut TextTokens(jomini::text::TokenReader::from_source(
            source,
        ))),
        b"EU4bin" => {
            let reader = jomini::binary::TokenReader::from_source(source);
            scan_fields(&mut binary_tokens(reader, resolver)?)
        }
        _ => Err(Eu4Error::from(Eu4ErrorKind::UnknownHeader).into()),
    }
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

fn binary_tokens<'a, 'r>(
    reader: jomini::binary::TokenReader<'a>,
    resolver: &'a FlatResolver<'r>,
) -> Result<BinaryTokens<'a, 'r>, Eu4GameError> {
    if resolver.is_empty() {
        return Err(Eu4GameError::MissingTokens);
    }
    Ok(BinaryTokens { reader, resolver })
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

    #[test]
    fn read_playthrough_id_pairs_keys_that_are_not_text() {
        // Ids from 10000 resolve to these names in order; 10003 is unknown.
        let mut tokens = vec![0, 0, 0, 0];
        for name in ["start_date", "countries", "decision_seed"] {
            tokens.push(name.len() as u8);
            tokens.extend_from_slice(name.as_bytes());
        }
        let resolver = FlatResolver::from_slice(&tokens);

        const EQUAL: u16 = 0x01;
        const OPEN: u16 = 0x03;
        const CLOSE: u16 = 0x04;
        fn id(save: &mut Vec<u8>, x: u16) {
            save.extend_from_slice(&x.to_le_bytes());
        }
        fn int(save: &mut Vec<u8>, x: i32) {
            id(save, 0x0c);
            save.extend_from_slice(&x.to_le_bytes());
        }
        fn text(save: &mut Vec<u8>, x: &[u8]) {
            id(save, 0x0f);
            id(save, x.len() as u16);
            save.extend_from_slice(x);
        }

        let start = Eu4Date::from_ymd(1444, 11, 11);
        let mut save = b"EU4bin".to_vec();
        for x in [10000, EQUAL] {
            id(&mut save, x);
        }
        int(&mut save, start.to_binary());
        for x in [10001, EQUAL, OPEN] {
            id(&mut save, x);
        }
        for (tag, seed) in [("REB", 5), ("PIR", 6), ("NAT", 7)] {
            text(&mut save, tag.as_bytes());
            for x in [EQUAL, OPEN, 10003, EQUAL] {
                id(&mut save, x);
            }
            // An unknown id and an integer key, each with a string value,
            // come before the seed.
            text(&mut save, b"abc");
            int(&mut save, 12);
            id(&mut save, EQUAL);
            text(&mut save, b"def");
            for x in [10002, EQUAL] {
                id(&mut save, x);
            }
            int(&mut save, seed);
            id(&mut save, CLOSE);
        }
        id(&mut save, CLOSE);

        let id = read_playthrough_id(&save, &resolver).unwrap();
        assert_eq!(id, hash_playthrough([5, 6, 7], start));
    }
}
