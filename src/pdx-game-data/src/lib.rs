//! What the compiled game data of several games have in common: how the app
//! reads it, and how the asset compiler reads the files of an installation.

mod bundle;
mod color;
#[cfg(feature = "game-install")]
pub mod install;
mod names;
mod province;

pub use bundle::{GAME_DATA_ENTRY, GameDataError, read_entry};
pub use color::color_of_tag;
pub use names::{Names, readable_key};
pub use province::{ProvinceId, ProvinceKind};
