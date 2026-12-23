use crate::entity_profile::country::{
    CountryPopulationProfile, CountryProfile, CountryReligionSection, ReligionShare,
};
use crate::entity_profile::diplomacy::{DiplomacySection, SubjectRef};
use crate::entity_profile::location::{
    BuildingEntry, EntityHeader, LocationHeader, LocationPopRow, LocationProfile, LocationRow,
    LocationStats, LocationsSection,
};
use crate::entity_profile::market::{MarketMemberCountry, MarketProfile};
use crate::entity_profile::{
    CountryMetrics, CountryOverviewRanks, CountryOverviewSection, CountryOverviewTies,
    DiplomacySubjectType, EntityHeaderKindSource, EntityKind, HeadlineStats,
};
use crate::game_data::GameData;
use crate::hover::workspace::{
    DisplayData as HoverDisplayDataSource, HoverStat as HoverStatSource,
};
use crate::insights::buildings::workspace::*;
use crate::insights::control::workspace::*;
use crate::insights::development::workspace::{
    CountryDevSummary, DevTopLocation, DevelopmentInsightData,
};
use crate::insights::distribution::workspace::*;
use crate::insights::markets::workspace::{
    GoodMarketBalanceCell, MarketInsightData, MarketPeopleRow, MarketProductionLocationSummary,
    ProductionLocationSummary, ScopedGoodSummary, ScopedMarketSummary,
};
use crate::insights::population::workspace::*;
use crate::insights::population_growth::workspace::*;
use crate::insights::religion::workspace::*;
use crate::insights::rgo::workspace::*;
use crate::insights::state_efficacy::workspace::*;
use crate::insights::tax::workspace::*;
use crate::insights::{
    BuildingLevelsScopeSummary, ConcentrationPoint, ControlBandSegment, ControlScopeSummary,
    DevelopmentScopeSummary, DistributionBucket, GoodBreakdownEntry, MarketScopeSummary,
    PopulationGrowthScopeSummary, PopulationRankSegment, PopulationScopeSummary,
    PopulationTypeProfileRow, RgoScopeSummary, StateEfficacyScopeSummary, UnrealizedTaxBaseScope,
    WealthScope, WorldSummary,
};
use crate::overlay::{OverlayBodyConfigSource, OverlayTableSource, TableCellSource};
use crate::presentation::{CountryRefSource, Eu5Presenter, MarketRefSource};
use crate::selection::{
    LocationData, MapSubject, SelectionAdapter, SelectionPreset, SelectionState,
    single_entity_scope,
};
use crate::{MapMode, models::Terrain, subject_color};
use eu5save::hash::{FnvHashSet, FxHashMap, FxHashSet};
use eu5save::models::{
    CountryId, CountryIdx, CountryIndexedVecOwned,
    DiplomacySubjectType as SaveDiplomacySubjectType, Gamestate, GoodName, LocationId, LocationIdx,
    LocationIndexedVec, LocationRank, Market, PopulationType,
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
    market_people: OnceLock<Vec<market_people::MarketPeopleAgg>>,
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
    /// The selection generation of the filter the domain colors were last
    /// painted for, `None` when painted without one. A pick leaves the
    /// domain alone, so only a change of filter repaints.
    painted_filter: Option<u64>,

    // Filter / selection state
    selection_state: SelectionState,
    derived_scope: Option<DerivedScope>,
    /// The part of the map that a panel looks at, inside the selection or
    /// not. The rest is washed out until the selection or the map mode
    /// changes.
    narrowed: Option<FnvHashSet<LocationIdx>>,
    /// The subject that a panel opened, which has the stroke in place of the
    /// selection until the selection changes.
    outlined: Option<MapSubject>,

    // Campaign timeline: the date the map shows and the owners on that date
    timeline: timeline::TimelineState<'bump>,
}

/// The selection covers the whole of one entity: `anchor` is one of its
/// selected locations.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct DerivedScope {
    anchor: LocationIdx,
    kind: EntityKind,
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

fn market_good_breakdown_entries<T: std::fmt::Display>(
    entries: &[(T, f64)],
) -> Vec<GoodBreakdownEntry> {
    let mut result: Vec<GoodBreakdownEntry> = entries
        .iter()
        .map(|(category, amount)| GoodBreakdownEntry {
            category: category.to_string(),
            amount: *amount,
        })
        .collect();
    result.sort_by(|a, b| {
        b.amount
            .total_cmp(&a.amount)
            .then_with(|| a.category.cmp(&b.category))
    });
    result
}

/// Computes a "nice" step size for histogram buckets so boundaries fall on
/// round numbers (1, 2, 5, 10, 20, ...) rather than arbitrary fractions.
fn nice_bucket_step(range: f64, target_buckets: usize) -> f64 {
    let raw_step = range / target_buckets.max(1) as f64;
    if raw_step <= 0.0 {
        return 1.0;
    }
    let magnitude = 10.0_f64.powf(raw_step.log10().floor());
    let norm = raw_step / magnitude;
    let nice_norm = if norm <= 1.0 {
        1.0
    } else if norm <= 2.0 {
        2.0
    } else if norm <= 5.0 {
        5.0
    } else {
        10.0
    };
    nice_norm * magnitude
}

mod details;
pub mod entity_profile;
mod hover;
mod insights;
mod map_frame;
mod map_names;
mod map_painter;
mod map_projection;
mod map_render;
mod market_people;
mod opening_view;
mod overlay;
mod production;
mod rank;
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
            market_people: OnceLock::new(),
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
            painted_filter: None,
            selection_state: SelectionState::new(),
            derived_scope: None,
            narrowed: None,
            outlined: None,
            timeline,
        };

        workspace.build_location_arrays();
        workspace.recompute_derived_scope();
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

    fn map_mode_for_entity_kind(kind: EntityKind) -> MapMode {
        match kind {
            EntityKind::Country => MapMode::Political,
            EntityKind::Market => MapMode::Markets,
        }
    }

    fn entity_kind_for_map_mode(mode: MapMode) -> EntityKind {
        match mode {
            MapMode::Markets => EntityKind::Market,
            _ => EntityKind::Country,
        }
    }

    fn recompute_derived_scope(&mut self) {
        let kind = Self::entity_kind_for_map_mode(self.current_map_mode);
        self.recompute_derived_scope_for_kind(kind);
    }

    fn recompute_derived_scope_for_kind(&mut self, kind: EntityKind) {
        // The players are countries in each map mode.
        let kind = match self.selection_state.preset() {
            Some(SelectionPreset::Players) => EntityKind::Country,
            None => kind,
        };
        self.refresh_followed_countries(kind);
        self.recompute_scope_anchor(kind);
    }

    /// Follow each country whose whole land is selected. A followed country
    /// with no land on this date stays followed, so its land comes back
    /// later on the timeline.
    fn refresh_followed_countries(&mut self, kind: EntityKind) {
        let selection = &self.selection_state;
        if kind == EntityKind::Market || selection.is_empty() {
            self.selection_state.set_followed(FnvHashSet::default());
            return;
        }

        let mut covered: FxHashMap<eu5save::models::RealCountryId, bool> = selection
            .selected_locations()
            .iter()
            .filter_map(|&idx| self.owner_at_timeline_date(idx).real_id())
            .map(|owner| (owner, true))
            .collect();
        let mut landed = FnvHashSet::default();
        let mut partly_selected = FxHashSet::default();
        for (idx, info) in self.iter_locations() {
            let Some(owner) = info.owner else {
                continue;
            };
            landed.insert(owner);
            if !selection.contains(idx) {
                if let Some(all_in) = covered.get_mut(&owner) {
                    *all_in = false;
                }
                partly_selected.extend(self.live_country_of(owner.country_id()));
            }
        }

        let all_in: FnvHashSet<_> = covered
            .into_iter()
            .filter_map(|(owner, all_in)| all_in.then_some(owner))
            .collect();
        // An id of a country with no land on this date follows only while all land of
        // the country is selected. Then the land stays selected when it changes id.
        let landless = selection
            .followed()
            .iter()
            .chain(&all_in)
            .filter_map(|owner| self.live_country_of(owner.country_id()))
            .flat_map(|live| self.lineage_ids(live))
            .filter_map(|id| id.real_id())
            .chain(selection.followed().iter().copied())
            .filter(|id| !landed.contains(id))
            .filter(|id| {
                let live = self.live_country_of(id.country_id());
                !live.is_some_and(|live| partly_selected.contains(&live))
            });
        let followed = all_in.iter().copied().chain(landless).collect();
        self.selection_state.set_followed(followed);
    }

    fn recompute_scope_anchor(&mut self, kind: EntityKind) {
        let mode = Self::map_mode_for_entity_kind(kind);
        let anchor = single_entity_scope(&self.selection_state, &*self, mode);
        self.derived_scope = anchor
            .filter(|&a| self.selection_covers_full_entity(a, kind))
            .map(|anchor| DerivedScope { anchor, kind });
    }

    fn derived_scope_map_mode(&self) -> MapMode {
        self.derived_entity_kind()
            .map(Self::map_mode_for_entity_kind)
            .unwrap_or(self.current_map_mode)
    }

    fn map_click_derived_anchor(&self) -> Option<eu5save::models::LocationIdx> {
        let current_kind = Self::entity_kind_for_map_mode(self.current_map_mode);
        self.derived_scope
            .filter(|scope| scope.kind == current_kind)
            .map(|scope| scope.anchor)
    }

    pub fn derived_entity_anchor(&self) -> Option<eu5save::models::LocationIdx> {
        self.derived_scope.map(|scope| scope.anchor)
    }

    fn country_ref_from_country_idx(
        &self,
        country_idx: eu5save::models::CountryIdx,
    ) -> CountryRefSource {
        CountryRefSource { country_idx }
    }

    fn owner_country_ref_for_location(
        &self,
        loc: &eu5save::models::Location,
    ) -> Option<CountryRefSource> {
        let owner_id = loc.owner.real_id()?.country_id();
        let country_idx = self.gamestate.countries.get(owner_id)?;
        Some(self.country_ref_from_country_idx(country_idx))
    }

    fn market_ref_for_location(&self, loc: &eu5save::models::Location) -> Option<MarketRefSource> {
        Some(MarketRefSource {
            market_id: loc.market?,
        })
    }
}

impl LocationData for Eu5Workspace<'_> {
    fn iter_locations(
        &self,
    ) -> impl Iterator<Item = (eu5save::models::LocationIdx, crate::selection::LocationInfo)> + '_
    {
        self.gamestate.locations.iter().map(|entry| {
            (
                entry.idx(),
                crate::selection::LocationInfo {
                    owner: self.owner_at_timeline_date(entry.idx()).real_id(),
                    market: entry.location().market,
                },
            )
        })
    }

    /// Filled terrain belongs to the country it takes its color from, so a
    /// click or a hover on it resolves to that country. The iteration above
    /// stays raw: filled terrain is never a member of a selection.
    ///
    /// Owners are those on the timeline date, so a click selects the country
    /// that the map shows.
    fn location_info(&self, idx: eu5save::models::LocationIdx) -> crate::selection::LocationInfo {
        let source = self.fill_source(idx);
        crate::selection::LocationInfo {
            owner: self.owner_at_timeline_date(source).real_id(),
            market: self.gamestate.locations.index(source).location().market,
        }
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

    #[test]
    fn nice_bucket_step_zero_range_returns_fallback() {
        assert_eq!(nice_bucket_step(0.0, 20), 1.0);
    }

    #[test]
    fn nice_bucket_step_negative_range_returns_fallback() {
        assert_eq!(nice_bucket_step(-5.0, 20), 1.0);
    }

    #[test]
    fn nice_bucket_step_integer_range_snaps_to_round() {
        // 100 / 20 = 5.0 → already nice
        assert_eq!(nice_bucket_step(100.0, 20), 5.0);
    }

    #[test]
    fn nice_bucket_step_fractional_range_uses_fractional_step() {
        // 1.0 / 20 = 0.05 → magnitude 0.01, norm 5.0 → nice 5 * 0.01
        assert_eq!(nice_bucket_step(1.0, 20), 0.05);
    }

    #[test]
    fn nice_bucket_step_single_bucket_target() {
        // 100 / 1 = 100 → magnitude 100, norm 1.0 → nice 1 * 100
        assert_eq!(nice_bucket_step(100.0, 1), 100.0);
    }

    #[test]
    fn nice_bucket_step_zero_target_uses_max_one() {
        // target clamped to 1 → same as single bucket case
        assert_eq!(nice_bucket_step(100.0, 0), 100.0);
    }
}
