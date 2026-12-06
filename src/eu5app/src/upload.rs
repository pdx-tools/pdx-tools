use crate::{Eu5AnySaveLoader, Eu5DateComponents, Eu5LoadError, SaveCheckSummer};
use eu5save::models::{GameVersion, Gamestate};
use jomini::binary::TokenResolver;
use serde::Serialize;
use std::rc::Rc;

/// What the server records about an uploaded save.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Eu5UploadMetadata {
    pub version: GameVersion,
    pub date: Eu5DateComponents,
    pub playthrough_id: String,
    pub playthrough_name: String,
    /// Content hash of the save. See [`SaveCheckSummer`].
    pub hash: String,
    /// Human player names in save order. Empty for observer games. More
    /// than one name means a multiplayer save.
    pub players: Vec<String>,
    /// The country of a single-player save. Absent for observer and
    /// multiplayer saves.
    pub player_country: Option<PlayerCountry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerCountry {
    pub tag: String,
    /// Coat of arms key for the pre-rendered flag. It is the tag when the
    /// country has no coat of arms of its own.
    pub flag: String,
    /// The country's name as the save wrote it. Older saves do not have it.
    pub name: Option<String>,
}

/// Parses a whole save for the metadata of an upload: the save's metadata,
/// its players, and the content hash.
pub fn upload_metadata(
    data: &[u8],
    resolver: impl TokenResolver,
) -> Result<Eu5UploadMetadata, Eu5LoadError> {
    let loader = Eu5AnySaveLoader::open_with(data, resolver, SaveCheckSummer::new())?;
    let metadata = loader.meta();
    let arena = bumpalo::Bump::new();
    let save = loader.parse(&arena)?;
    let players = player_names(&save.gamestate);
    let metadata = Rc::unwrap_or_clone(metadata);
    let player_country = player_country(&save.gamestate, metadata.player_country_name);
    let hash = save.observer.finish();
    Ok(Eu5UploadMetadata {
        version: metadata.version,
        date: metadata.date,
        playthrough_id: metadata.playthrough_id,
        playthrough_name: metadata.playthrough_name,
        hash,
        players,
        player_country,
    })
}

/// The country of a single-player save. The flag follows the rule the EU5 app
/// uses to pick a flag: the country's coat of arms, else its tag.
fn player_country(game: &Gamestate<'_>, name: Option<String>) -> Option<PlayerCountry> {
    let [player] = game.played_countries else {
        return None;
    };
    let entry = game.countries.index(game.countries.get(player.country)?);
    let tag = entry.tag().to_str().to_owned();
    let flag = entry
        .data()
        .and_then(|data| data.flag.as_ref())
        .map(|flag| flag.to_str().to_owned())
        .unwrap_or_else(|| tag.clone());
    Some(PlayerCountry { tag, flag, name })
}

fn player_names(game: &Gamestate<'_>) -> Vec<String> {
    game.played_countries
        .iter()
        .map(|p| p.name.to_str().to_owned())
        .collect()
}
