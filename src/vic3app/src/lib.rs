//! The Victoria 3 side of the app

mod game_data;
#[cfg(feature = "game-install")]
pub mod game_install;

pub use game_data::{
    Country, CountryNameKeys, GameData, Good, HEMISPHERE, MapFit, Province, RegionId, Sector,
    StateRegion, TOPOLOGY_ENTRY, read_topology,
};
