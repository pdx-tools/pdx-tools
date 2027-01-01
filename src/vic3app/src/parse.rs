use arena_serde::{Arena, ArenaDeserialize};
use jomini::binary::{BinaryDeserializerBuilder, TokenResolver};
use jomini::{TextDeserializer, Utf8Encoding};
use serde::de::{Error, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use std::fmt;
use std::io::Read;
use vic3save::models::Gamestate;
use vic3save::{
    ReaderAt, SaveContentKind, Vic3Date, Vic3Error, Vic3ErrorKind, Vic3File, Vic3Flavor,
    Vic3TextDeserializer,
};

/// What tells a save from others, which its first lines hold
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SaveIdentity {
    /// Like "1.15.3"
    pub version: String,
    pub date: Vic3Date,
    /// The same in all saves of a campaign
    pub playthrough_id: String,
}

/// Loads a save in two steps, as the version tells which game files to fetch
/// while the rest is parsed.
#[derive(Debug)]
pub struct SaveLoader<R> {
    file: Vic3File<R>,
    identity: SaveIdentity,
}

impl<R: ReaderAt> SaveLoader<R> {
    pub fn open(reader: R, size: u64, tokens: &impl TokenResolver) -> Result<Self, Vic3Error> {
        let file = Vic3File::from_reader_at(reader, size).map_err(Vic3ErrorKind::from)?;
        if file.header().kind().is_binary() && tokens.is_empty() {
            return Err(Vic3ErrorKind::NoTokens.into());
        }
        let identity = match file.gamestate().map_err(Vic3ErrorKind::from)? {
            SaveContentKind::Text(x) => SaveIdentity::deserialize(&mut text(x)),
            SaveContentKind::Binary(x) => {
                SaveIdentity::deserialize(&mut binary().from_reader(x, tokens))
            }
        };
        let identity = identity.map_err(Vic3ErrorKind::from)?;
        Ok(Self { file, identity })
    }

    pub fn identity(&self) -> &SaveIdentity {
        &self.identity
    }

    /// Whether the save can be melted to plain text
    pub fn is_binary(&self) -> bool {
        self.file.header().kind().is_binary()
    }

    pub fn parse<'bump>(
        &self,
        tokens: &impl TokenResolver,
        arena: &'bump Arena,
    ) -> Result<Gamestate<'bump>, Vic3Error> {
        let gamestate = match self.file.gamestate().map_err(Vic3ErrorKind::from)? {
            SaveContentKind::Text(x) => Gamestate::deserialize_in_arena(&mut text(x), arena),
            SaveContentKind::Binary(x) => {
                Gamestate::deserialize_in_arena(&mut binary().from_reader(x, tokens), arena)
            }
        };
        Ok(gamestate.map_err(Vic3ErrorKind::from)?)
    }
}

fn text<R: Read>(reader: R) -> Vic3TextDeserializer<R> {
    TextDeserializer::from_reader(reader, Utf8Encoding::new())
}

fn binary() -> BinaryDeserializerBuilder<Vic3Flavor> {
    BinaryDeserializerBuilder::with_flavor(Vic3Flavor::new())
}

impl<'de> Deserialize<'de> for SaveIdentity {
    /// Stops at the last field it needs, so the rest of a save of 200 MB is
    /// not read.
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(field_identifier, rename_all = "snake_case")]
        enum Field {
            #[serde(alias = "metadata")]
            MetaData,
            PlaythroughId,
            #[serde(other)]
            Other,
        }

        #[derive(Deserialize)]
        struct Metadata {
            version: String,
            game_date: Vic3Date,
        }

        struct IdentityVisitor;
        impl<'de> Visitor<'de> for IdentityVisitor {
            type Value = SaveIdentity;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("the start of a save")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<SaveIdentity, A::Error> {
                let mut metadata: Option<Metadata> = None;
                let mut playthrough_id: Option<String> = None;
                while let Some(field) = map.next_key()? {
                    match field {
                        Field::MetaData => metadata = Some(map.next_value()?),
                        Field::PlaythroughId => playthrough_id = Some(map.next_value()?),
                        Field::Other => {
                            map.next_value::<IgnoredAny>()?;
                        }
                    }
                    match (metadata, playthrough_id) {
                        (Some(metadata), Some(playthrough_id)) => {
                            return Ok(SaveIdentity {
                                version: metadata.version,
                                date: metadata.game_date,
                                playthrough_id,
                            });
                        }
                        found => (metadata, playthrough_id) = found,
                    }
                }
                Err(A::Error::missing_field(match metadata {
                    Some(_) => "playthrough_id",
                    None => "meta_data",
                }))
            }
        }
        deserializer.deserialize_map(IdentityVisitor)
    }
}
