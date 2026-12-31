//! The Hearts of Iron IV side of the app

mod color;
mod date;
mod events;
mod fit;
mod game_data;
#[cfg(feature = "game-install")]
pub mod game_install;
mod map;
mod script;
mod search;
mod tables;
mod war;
mod world;

pub use color::ThemeColor;
pub use date::GameDate;
pub use events::{Event, EventKind};
pub use game_data::{FLAGS_PER_ATLAS, Flag, GameData, TOPOLOGY_ENTRY};
pub use map::{Front, Hover, LegendEntry, MapMode, MapName, MapNames, MapView, Taking, WorldMap};
pub use script::{ScriptForm, ScriptValue, script_values};
pub use search::{SearchEntry, SearchKind};
pub use tables::{
    CityRow, CountryPage, CountryRow, EnemyRow, FactoryChart, FactoryLine, Figure, Force, FuelLeft,
    LostLandRow, MemberRow, MissingResource, SaveSummary, SideRef, WarRow, WarSideRow,
};
pub use world::{GameFiles, World, version_number};
