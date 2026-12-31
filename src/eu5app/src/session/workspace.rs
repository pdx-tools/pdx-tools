use crate::entity_profile::DiplomacySubjectType;
use crate::filter::{Place, Places};
use crate::game_data::GameData;
use crate::hover::workspace::{
    DisplayData as HoverDisplayDataSource, HoverStat as HoverStatSource,
};
use crate::overlay::{OverlayBodyConfigSource, OverlayTableSource, TableCellSource};
use crate::presentation::{CountryRefSource, Eu5Presenter, MarketRefSource};
use crate::selection::{MapSubject, SelectionState};
use crate::{MapMode, models::Terrain, subject_color};
use eu5save::hash::{FnvHashSet, FxHashMap, FxHashSet};
use eu5save::models::{
    CountryId, CountryIdx, CountryIndexedVecOwned,
    DiplomacySubjectType as SaveDiplomacySubjectType, Gamestate, GoodName, LocationId, LocationIdx,
    LocationIndexedVec, LocationRank, MarketId,
};
use pdx_map::{GpuColor, GpuLocationIdx, GroupId, LocationArrays, LocationFlags};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

/// A human player and the country they control.
#[derive(Debug, Clone, Copy)]
pub struct Player<'a> {
    pub name: &'a str,
    pub country: CountryIdx,
}

/// An EU5 workspace combines the saved game state with patch-specific game data,
/// and manages rendering state including map modes and GPU data structures.
pub struct Eu5Workspace<'bump> {
    gamestate: Gamestate<'bump>,
    /// Reuse one game bundle across saves from the same patch.
    game_data: Arc<GameData>,

    // Session data (relationships and indices)
    overlord_of: CountryIndexedVecOwned<Option<CountryIdx>>,
    location_terrain: LocationIndexedVec<Terrain>,
    location_building_levels: OnceLock<LocationIndexedVec<f64>>,
    /// Who made which goods last month. The save records it once, at the
    /// save date.
    production_table: OnceLock<production::ProductionTable>,
    table_rows: OnceLock<tables::TableRows>,
    map_colors: OnceLock<map_render::MapColors>,
    fill_components: terrain_fill::FillComponents,
    /// The political fill of surrounded terrain on the timeline date: the
    /// location whose color each lake or impassable location shows.
    fill_donors: LocationIndexedVec<Option<LocationIdx>>,
    /// The religion fill of surrounded terrain at the save date.
    religion_fill_donors: OnceLock<LocationIndexedVec<Option<LocationIdx>>>,

    // Map app state (rendering)
    current_map_mode: MapMode,
    map_layout_key: String,
    /// The index of each location ID in snapshot frames of this layout.
    projection_location_index: OnceLock<FxHashMap<LocationId, LocationIdx>>,
    location_arrays: pdx_map::LocationArrays,
    gpu_indices: LocationIndexedVec<Option<GpuLocationIdx>>,
    current_map_legend: crate::gradient::MapLegend,
    /// The selection generation of the scope the domain colors were last
    /// painted for, `None` when painted without one. A pick leaves the
    /// domain alone, so only a change of scope repaints.
    painted_scope: Option<u64>,

    selection_state: SelectionState,
    /// Every location as a filter sees it on the timeline date
    places: Places,
    /// The part of the map that a panel looks at, inside the selection or
    /// not. The rest is washed out until the selection changes.
    narrowed: Option<FnvHashSet<LocationIdx>>,
    /// See [`Self::narrow_map`].
    narrowed_is_listed: bool,
    /// The subject that a panel opened, which has the stroke in place of the
    /// selection until the selection changes.
    outlined: Option<MapSubject>,
    /// The color of each market while a panel shows a figure of the markets,
    /// until the map mode changes.
    market_tones: Option<FxHashMap<MarketId, GpuColor>>,
    /// The colors of the land while a panel shows when a country took and lost
    /// it, until the map mode changes.
    land_tones: Option<map_painter::LandTones>,
    /// The land under the pointer while `land_tones` paint the map. It takes
    /// a stroke, because a lighter color would be that of another year.
    stroked: FxHashSet<LocationIdx>,

    // Campaign timeline: the date the map shows and the owners on that date
    timeline: timeline::TimelineState<'bump>,
}

/// The GPU location buffers that a map operation changed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MapDirty(u8);

impl MapDirty {
    pub const NONE: Self = Self(0);
    /// Primary, owner, and secondary colors.
    pub const COLORS: Self = Self(1 << 0);
    /// The state flags word: structural and interaction bits.
    pub const FLAGS: Self = Self(1 << 1);
    pub const ALL: Self = Self(Self::COLORS.0 | Self::FLAGS.0);

    pub const fn contains(self, other: Self) -> bool {
        self.0 & other.0 == other.0
    }
}

impl std::ops::BitOr for MapDirty {
    type Output = Self;
    fn bitor(self, rhs: Self) -> Self {
        Self(self.0 | rhs.0)
    }
}

/// The result of a map operation: which buffers to upload and the legend the
/// map ends in.
#[derive(Clone, Copy, Debug)]
pub struct MapChange {
    pub dirty: MapDirty,
    pub legend: crate::gradient::MapLegend,
}

mod details;
pub mod entity_profile;
mod hover;
mod map_frame;
mod map_names;
mod map_painter;
mod map_projection;
mod map_render;
mod opening_view;
mod overlay;
mod production;
mod selection_ops;
mod tables;
mod terrain_fill;
mod timeline;

pub use self::map_frame::LandGroups;
pub(crate) use self::map_render::MapColors;
pub use self::opening_view::OpeningView;
pub use self::timeline::{TimelineNote, TimelineSummary, humanize_note_key};

impl<'bump> Eu5Workspace<'bump> {
    /// Create a new workspace from loaded save data and game data provider
    pub fn new(gamestate: Gamestate<'bump>, game_data: impl Into<Arc<GameData>>) -> Self {
        let game_data = game_data.into();
        let map_layout_key = crate::map_projection::layout_key(gamestate.metadata());

        let mut overlord_of = gamestate.countries.create_index(None);
        for dep in gamestate.diplomacy_manager.dependencies() {
            let Some(second_idx) = gamestate.countries.get(dep.second) else {
                continue;
            };

            let Some(first_idx) = gamestate.countries.get(dep.first) else {
                continue;
            };
            overlord_of[second_idx] = Some(first_idx);
        }

        let game_location_map: FxHashMap<_, _> = game_data
            .locations
            .iter()
            .map(|loc| (loc.name.as_str(), loc))
            .collect();

        let mut location_terrain = gamestate.locations.create_index(Terrain::default());
        let mut gpu_indices = gamestate.locations.create_index(None);
        let mut max_color_id = 0u16;

        // Build join by looking up each save location in game data
        let locations_iter = gamestate
            .locations
            .iter()
            .zip(gamestate.metadata().compatibility.locations_iter());

        for (location, (id, name)) in locations_iter {
            assert_eq!(
                location.id(),
                id,
                "Location ID mismatch: {} vs {}",
                location.id().value(),
                id.value()
            );

            let Some(game_loc) = game_location_map.get(name) else {
                continue;
            };

            location_terrain[location.idx()] = game_loc.terrain;

            let Some(spatial_loc) = game_loc.color_id else {
                continue;
            };

            max_color_id = max_color_id.max(spatial_loc.value());
            gpu_indices[location.idx()] = Some(GpuLocationIdx::new(spatial_loc.value()));
        }

        let location_arrays = LocationArrays::allocate((max_color_id as usize) + 1);
        let timeline = timeline::TimelineState::new(&gamestate);
        let fill_components =
            terrain_fill::FillComponents::new(&game_data.topology, &gpu_indices, &location_terrain);
        let fill_donors = gamestate.locations.create_index(None);

        let mut workspace = Self {
            gamestate,
            game_data,
            overlord_of,
            location_terrain,
            location_building_levels: OnceLock::new(),
            production_table: OnceLock::new(),
            table_rows: OnceLock::new(),
            map_colors: OnceLock::new(),
            fill_components,
            fill_donors,
            religion_fill_donors: OnceLock::new(),
            current_map_mode: MapMode::Political,
            map_layout_key,
            projection_location_index: OnceLock::new(),
            location_arrays,
            gpu_indices,
            current_map_legend: crate::gradient::MapLegend::Qualitative,
            painted_scope: None,
            selection_state: SelectionState::default(),
            places: Places {
                locations: LocationIndexedVec::filled(0, Place::NOWHERE),
                players: FxHashSet::default(),
            },
            narrowed: None,
            narrowed_is_listed: false,
            outlined: None,
            market_tones: None,
            land_tones: None,
            stroked: FxHashSet::default(),
            timeline,
        };

        workspace.init_places();
        workspace.build_location_arrays();
        workspace
    }

    pub fn gamestate(&self) -> &Gamestate<'bump> {
        &self.gamestate
    }

    /// Match the server multiplayer rule, including players whose countries no longer exist.
    pub fn is_multiplayer(&self) -> bool {
        self.gamestate.played_countries.len() > 1
    }

    /// The human players in this save, in the order the save lists them.
    ///
    /// Observer games yield nothing. A hot-seat entry that names a country
    /// no longer in the save is skipped.
    pub fn players(&self) -> impl Iterator<Item = Player<'_>> + '_ {
        self.gamestate.played_countries.iter().filter_map(|p| {
            Some(Player {
                name: p.name.to_str(),
                country: self.gamestate.countries.get(p.country)?,
            })
        })
    }

    /// The location at `index` in this save, if the save has one.
    pub fn location_idx(&self, index: u32) -> Option<LocationIdx> {
        ((index as usize) < self.gamestate.locations.len()).then(|| LocationIdx::new(index))
    }

    /// The country whose [`CountryIdx::value`] is `value`, if the save has one.
    pub fn country_idx(&self, value: u32) -> Option<CountryIdx> {
        CountryIdx::from_value(value).filter(|_| value as usize <= self.gamestate.countries.len())
    }

    pub(crate) fn game_data(&self) -> &GameData {
        &self.game_data
    }

    /// Present the workspace with the names that `localization` gives.
    pub fn presenter<'a>(
        &'a self,
        localization: &'a crate::game_data::Localization,
    ) -> Eu5Presenter<'a, 'bump> {
        Eu5Presenter::new(self, localization)
    }
}

impl std::fmt::Debug for Eu5Workspace<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Eu5Workspace")
            .field("gamestate", &self.gamestate)
            .field("current_map_mode", &self.current_map_mode)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    pub fn test_workspace_is_send() {
        fn assert_send<T: Send + Sync>() {}
        assert_send::<Eu5Workspace>();
    }
}
