//! The Victoria 3 side of the app

mod economy;
mod game_data;
#[cfg(feature = "game-install")]
pub mod game_install;
mod goods;
mod map;
mod parse;
mod series;
mod tables;
mod wars;
mod world;

pub use economy::{CountryEconomy, GoodOutput, GoodRow, SectorShare};
pub use game_data::{
    Country, CountryNameKeys, GameData, Good, HEMISPHERE, MapFit, Province, RegionId, Sector,
    StateRegion, TOPOLOGY_ENTRY, read_topology,
};
pub use map::{Hover, MapMode, MapName, MapSubject, MapView, Painted, Scale};
pub use parse::{SaveIdentity, SaveLoader};
pub use series::{Lines, Measure, START_DAY};
pub use tables::{CountryTable, NO_ROW, StateTable};
pub use wars::War;
pub use world::{
    CountryIdx, CountryRow, GameBundle, Overlord, Player, StateIdx, StateRow, World, day_number,
};
