use super::map_painter::{self, LocationMarket, LocationValues, MapLayout, PaintRequest};
use super::*;
use crate::Srgb;
use crate::gradient;
use crate::map_projection::{Fraction, Metric};
use eu5save::Eu5Date;
use eu5save::models::Color;
use std::cell::RefCell;

/// The values of the loaded save. Owners and their colors are those on the
/// timeline date.
pub(super) struct LiveValues<'a, 'bump> {
    workspace: &'a Eu5Workspace<'bump>,
    /// False reads the owners of the save and ignores the timeline.
    timeline: bool,
    /// The color of each owner and controller seen so far. A country owns
    /// many locations, and its color takes several lookups to find.
    owner_colors: RefCell<FxHashMap<CountryId, GpuColor>>,
    controller_colors: RefCell<FxHashMap<CountryId, GpuColor>>,
}

impl<'a, 'bump> LiveValues<'a, 'bump> {
    fn new(workspace: &'a Eu5Workspace<'bump>, timeline: bool) -> Self {
        Self {
            workspace,
            timeline,
            owner_colors: RefCell::default(),
            controller_colors: RefCell::default(),
        }
    }
}

impl LiveValues<'_, '_> {
    fn location(&self, idx: LocationIdx) -> &eu5save::models::Location<'_> {
        self.workspace.gamestate.locations.index(idx).location()
    }

    fn owner_id(&self, idx: LocationIdx) -> CountryId {
        if self.timeline {
            self.workspace.owner_at_timeline_date(idx)
        } else {
            self.location(idx).owner
        }
    }
}

impl LocationValues for LiveValues<'_, '_> {
    fn location_count(&self) -> usize {
        self.workspace.gamestate.locations.len()
    }

    fn owner(&self, idx: LocationIdx) -> Option<u32> {
        self.owner_id(idx)
            .real_id()
            .map(|id| id.country_id().value())
    }

    fn controller(&self, idx: LocationIdx) -> Option<u32> {
        let controller = self.location(idx).controller.real_id();
        controller.map(|id| id.country_id().value())
    }

    fn religion(&self, idx: LocationIdx) -> Option<u32> {
        self.location(idx).religion.map(|id| id.value())
    }

    fn fraction(&self, idx: LocationIdx, fraction: Fraction) -> f64 {
        fraction.of(self.location(idx))
    }

    fn metric(&self, idx: LocationIdx, metric: Metric) -> f64 {
        let workspace = self.workspace;
        metric.of(&workspace.gamestate, self.location(idx), || {
            workspace.get_location_building_levels()[idx]
        })
    }

    fn owner_color(&self, idx: LocationIdx) -> GpuColor {
        let owner = self.owner_id(idx);
        if owner.is_dummy() {
            return GpuColor::UNOWNED;
        }
        *self
            .owner_colors
            .borrow_mut()
            .entry(owner)
            .or_insert_with(|| {
                let date = if self.timeline {
                    self.workspace.timeline_date()
                } else {
                    self.workspace.save_date()
                };
                self.workspace.country_color_at(owner, date)
            })
    }

    fn controller_color(&self, idx: LocationIdx) -> GpuColor {
        let Some(controller) = self.location(idx).controller.real_id() else {
            return GpuColor::UNOWNED;
        };
        *self
            .controller_colors
            .borrow_mut()
            .entry(controller.country_id())
            .or_insert_with(|| {
                let countries = &self.workspace.gamestate.countries;
                let Some(country_idx) = countries.get(controller) else {
                    return GpuColor::UNOWNED;
                };
                let color_of = |idx| countries.index(idx).data().map(|data| data.color);
                let Some(color) = color_of(country_idx) else {
                    return GpuColor::UNOWNED;
                };
                self.workspace
                    .subject_blended_color(country_idx, color, color_of)
            })
    }

    fn religion_color(&self, idx: LocationIdx) -> Option<GpuColor> {
        let religion = self.location(idx).religion?;
        let religion = self.workspace.gamestate.religion_manager.get(religion);
        Some(religion.map_or(GpuColor::DEBUG, |religion| GpuColor::from(religion.color.0)))
    }

    fn owner_religion_color(&self, idx: LocationIdx) -> Option<GpuColor> {
        let game = &self.workspace.gamestate;
        let country_idx = game.countries.get(self.location(idx).owner)?;
        let religion = game.countries.index(country_idx).data()?.primary_religion?;
        let religion = game.religion_manager.get(religion)?;
        Some(GpuColor::from(religion.color.0))
    }

    fn market_id(&self, idx: LocationIdx) -> Option<u32> {
        self.location(idx).market.map(|id| id.value())
    }

    fn market(&self, idx: LocationIdx) -> LocationMarket {
        let game = &self.workspace.gamestate;
        let Some(market) = self.location(idx).market else {
            return LocationMarket::None;
        };
        let Some(market) = game.market_manager.get(market) else {
            return LocationMarket::Unknown;
        };
        LocationMarket::Member {
            color: GpuColor::from(market.color.0),
            center: game.locations.get(market.center),
        }
    }

    fn has_controllers(&self) -> bool {
        self.workspace.is_timeline_live()
    }

    fn owner_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>> {
        &self.workspace.fill_donors
    }

    fn religion_fill(&self) -> &LocationIndexedVec<Option<LocationIdx>> {
        self.workspace.religion_fill_donors()
    }
}

/// The colors that the map paints at the save date. A swatch shows them, so
/// that it matches the land.
pub(crate) struct MapColors {
    /// The color of each country. A subject has a color near its overlord's.
    countries: CountryIndexedVecOwned<Srgb>,
    /// The color of each market at full access.
    markets: FxHashMap<MarketId, Srgb>,
}

impl MapColors {
    pub(crate) fn country(&self, idx: CountryIdx) -> Srgb {
        self.countries[idx]
    }

    /// Every market of the save has a color.
    pub(crate) fn market(&self, id: MarketId) -> Srgb {
        self.markets[&id]
    }
}

impl<'bump> Eu5Workspace<'bump> {
    pub(super) fn live_values(&self) -> LiveValues<'_, 'bump> {
        LiveValues::new(self, true)
    }

    /// The values of the save date, whatever the timeline date.
    fn save_values(&self) -> LiveValues<'_, 'bump> {
        LiveValues::new(self, false)
    }

    pub(super) fn map_layout(&self) -> MapLayout<'_> {
        MapLayout {
            terrain: &self.location_terrain,
            fill: &self.fill_components,
        }
    }

    /// Lazily computes and caches building levels for all locations.
    /// Returns a reference to the cached data.
    pub fn get_location_building_levels(&self) -> &LocationIndexedVec<f64> {
        self.location_building_levels
            .get_or_init(|| crate::map_measurements::location_building_levels(&self.gamestate))
    }

    pub fn location_terrain(&self, idx: eu5save::models::LocationIdx) -> Terrain {
        self.location_terrain[idx]
    }

    /// The location that surrounded terrain takes its color from in the
    /// current map mode. `None` for land, for terrain that is not surrounded
    /// by one color, and in the modes that do not fill terrain.
    ///
    /// Every interaction with filled terrain (hover, highlight, selection,
    /// dimming) reads this, so it always agrees with what the map shows.
    pub(crate) fn fill_donor(
        &self,
        idx: eu5save::models::LocationIdx,
    ) -> Option<eu5save::models::LocationIdx> {
        map_painter::fill_donor(&self.live_values(), self.current_map_mode, idx)
    }

    /// The location whose color `idx` shows in the current map mode: its
    /// donor when it is filled terrain, otherwise itself.
    pub(crate) fn fill_source(
        &self,
        idx: eu5save::models::LocationIdx,
    ) -> eu5save::models::LocationIdx {
        self.fill_donor(idx).unwrap_or(idx)
    }

    /// The location whose owner color `idx` shows on the timeline date, in
    /// every map mode. The owner borders read this, so filled terrain merges
    /// with the country around it even in a mode that paints it as terrain.
    pub(crate) fn political_fill_source(
        &self,
        idx: eu5save::models::LocationIdx,
    ) -> eu5save::models::LocationIdx {
        self.fill_donors[idx].unwrap_or(idx)
    }

    /// The religion fill of surrounded terrain. Religion has no history, so
    /// the religion mode only shows the save date and the fill is computed
    /// once.
    fn religion_fill_donors(&self) -> &LocationIndexedVec<Option<eu5save::models::LocationIdx>> {
        self.religion_fill_donors
            .get_or_init(|| map_painter::religion_fill(&self.fill_components, &self.save_values()))
    }

    /// The owner color on the timeline date. At the save date the timeline
    /// owners equal the current owners, so one path serves every date.
    pub fn location_political_color(&self, key: eu5save::models::LocationIdx) -> GpuColor {
        map_painter::political_color(&self.live_values(), &self.map_layout(), key)
    }

    /// The map color of a country: its own color, or when it is a subject,
    /// that color blended toward the top overlord's. `color_of` supplies the
    /// color of each overlord; an overlord without one is skipped over.
    pub(super) fn subject_blended_color(
        &self,
        country_idx: CountryIdx,
        country_color: Color,
        color_of: impl Fn(CountryIdx) -> Option<Color>,
    ) -> GpuColor {
        subject_color::subject_map_color(
            country_idx,
            country_color,
            self.gamestate.countries.len(),
            |idx| self.overlord_of[idx],
            color_of,
        )
    }

    /// The colors that the map paints at the save date.
    pub(crate) fn map_colors(&self) -> &MapColors {
        self.map_colors.get_or_init(|| {
            let mut countries = self.gamestate.countries.create_index(Srgb::default());
            for entry in self.gamestate.countries.iter() {
                let color = self.country_color_at(entry.id(), self.save_date());
                countries[entry.idx()] = Srgb::from(color);
            }
            let values = self.save_values();
            let layout = self.map_layout();
            let markets = self
                .gamestate
                .market_manager
                .database
                .iter()
                .map(|(id, market)| {
                    let center = self.gamestate.locations.get(market.center);
                    let color = GpuColor::from(market.color.0);
                    let color = map_painter::market_color(&values, &layout, color, center);
                    (id, Srgb::from(color))
                })
                .collect();
            MapColors { countries, markets }
        })
    }

    pub(super) fn build_location_arrays(&mut self) {
        self.fill_donors = map_painter::owner_fill(&self.fill_components, &self.live_values());

        // One set of values for every location, so that each country color
        // is looked up once.
        let border_colors: Vec<GpuColor> = {
            let values = self.live_values();
            let layout = self.map_layout();
            self.gamestate
                .locations
                .iter()
                .map(|location| map_painter::border_color(&values, &layout, location.idx()))
                .collect()
        };

        for (location, &owner_color) in self.gamestate.locations.iter().zip(&border_colors) {
            let Some(gpu_index) = self.gpu_indices[location.idx()] else {
                tracing::debug!(id = ?location.id(), location_idx = ?location.idx(), "Skipping location not in texture");
                continue;
            };

            let terrain = self.location_terrain(location.idx());
            let unowned = self.owner_at_timeline_date(location.idx()).is_dummy();

            let mut gpu_location = self.location_arrays.get_mut(gpu_index);
            gpu_location.set_location_id(pdx_map::LocationId::new(location.idx().value()));

            // Water locations get a specific color and no location borders.
            // A lake is flagged apart from the sea so that its shore is
            // drawn like the edge of impassable terrain, not as a coast.
            if terrain.is_water() {
                gpu_location.set_primary_color(GpuColor::WATER);
                gpu_location.set_border_color(GpuColor::WATER);
                gpu_location.set_secondary_color(GpuColor::WATER);
                gpu_location
                    .flags_mut()
                    .set(LocationFlags::NO_LOCATION_BORDERS);
                let water_flag = match terrain {
                    Terrain::Lake => LocationFlags::LAKE,
                    _ => LocationFlags::WATER,
                };
                gpu_location.flags_mut().set(water_flag);
                continue;
            }

            if !terrain.is_passable() {
                gpu_location.set_primary_color(GpuColor::IMPASSABLE);
                gpu_location.set_border_color(GpuColor::IMPASSABLE);
                gpu_location.set_secondary_color(GpuColor::IMPASSABLE);
                gpu_location.flags_mut().set(LocationFlags::IMPASSABLE);
                continue;
            }

            gpu_location.set_border_color(owner_color);
            set_unowned_flag(gpu_location.flags_mut(), unowned);
        }

        self.paint_live(MapMode::Political);
    }

    pub fn location_arrays(&self) -> &pdx_map::LocationArrays {
        &self.location_arrays
    }

    pub fn selection_state(&self) -> &SelectionState {
        &self.selection_state
    }

    /// Bring the GPU location buffers up to date after a selection mutation.
    ///
    /// Domain colors are repainted only when the scope changed and the
    /// current mode derives its domain from it. Any other mutation (a pick,
    /// focus, hover, a no-op) only refreshes the flags.
    pub fn rebuild_colors(&mut self) -> MapChange {
        self.narrowed = None;
        self.outlined = None;
        if self.scope_generation() != self.painted_scope
            && self.current_map_mode.filter_scopes_domain()
        {
            self.set_map_mode(self.current_map_mode)
        } else {
            self.reflag()
        }
    }

    /// Show the selection, and what stands in for it, in the flags alone.
    fn reflag(&mut self) -> MapChange {
        self.apply_interaction_flags();
        MapChange {
            dirty: MapDirty::FLAGS,
            legend: self.current_map_legend,
        }
    }

    /// Wash out all but `locations`, or with `None`, show the whole map again.
    /// The selection stays as it is, and its next change ends this. Another map
    /// mode does not, because the panel can keep it. The filter still washes out
    /// the land outside it, unless the panel has each of these locations `listed`.
    pub fn narrow_map(
        &mut self,
        locations: Option<FnvHashSet<LocationIdx>>,
        listed: bool,
    ) -> MapChange {
        self.narrowed = locations;
        self.narrowed_is_listed = listed;
        self.reflag()
    }

    /// Paint the land of the markets in these packed colors, or with `None`, in
    /// their own. Another map mode ends this.
    pub fn tone_markets(&mut self, tones: Option<Vec<(MarketId, u32)>>) -> MapChange {
        if self.current_map_mode != MapMode::Markets {
            return self.no_map_change();
        }
        self.market_tones = tones.map(|tones| {
            let packed = |(market, color)| (market, GpuColor::from_packed(color));
            tones.into_iter().map(packed).collect()
        });
        MapChange {
            dirty: MapDirty::COLORS,
            legend: self.paint_live(MapMode::Markets),
        }
    }

    /// Paint land in the political mode in these packed colors, each from its day
    /// on, and all other land as unowned. With `None`, paint the owners again.
    /// Another map mode ends this.
    pub fn tone_land(&mut self, tones: Option<Vec<(LocationIdx, u32, u32)>>) -> MapChange {
        if self.current_map_mode != MapMode::Political {
            return self.no_map_change();
        }
        self.clear_highlights();
        self.land_tones = tones.map(|tones| {
            let packed = |(idx, day, color)| (idx, day, GpuColor::from_packed(color));
            map_painter::LandTones::new(tones.into_iter().map(packed))
        });
        self.apply_interaction_flags();
        MapChange {
            dirty: MapDirty::COLORS | MapDirty::FLAGS,
            legend: self.paint_live(MapMode::Political),
        }
    }

    pub fn has_land_tones(&self) -> bool {
        self.land_tones.is_some()
    }

    /// Move the stroke of the pointer, while land has tones.
    pub(super) fn stroke(&mut self, land: impl IntoIterator<Item = LocationIdx>) {
        let land = land.into_iter().collect();
        let before = std::mem::replace(&mut self.stroked, land);
        if before.len() > 1 || self.stroked.len() > 1 {
            // The selection loses its stroke to a country, or gets it back.
            self.apply_interaction_flags();
            return;
        }
        for idx in before.into_iter().chain(self.stroked.clone()) {
            let look = self.selection_look(idx);
            if let Some(gpu_index) = self.gpu_indices[idx] {
                let mut gpu_location = self.location_arrays.get_mut(gpu_index);
                gpu_location.flags_mut().clear(SELECTION_LOOK);
                gpu_location.flags_mut().set(look);
            }
        }
    }

    /// Move the stroke of the selection to `subject`, or with
    /// `None`, give it back. The selection stays as it is, and its next change
    /// ends this.
    pub fn outline(&mut self, subject: Option<MapSubject>) -> MapChange {
        self.outlined = subject;
        self.reflag()
    }

    /// How a location shows that `subject` is outlined: as the pick of that
    /// subject does. A location stands out in the land of its owner.
    fn outline_look(&self, subject: MapSubject, idx: LocationIdx) -> LocationFlags {
        let source = self.fill_source(idx);
        let owner = self.owner_at_timeline_date(source);
        let is_land = match subject {
            MapSubject::Location(location) if location == idx => {
                return LocationFlags::PICKED.union(LocationFlags::FOCUSED);
            }
            MapSubject::Location(location) => {
                !owner.is_dummy() && owner == self.owner_at_timeline_date(location)
            }
            // A country without land shows at its capital, in the land of another.
            MapSubject::Country(country) => {
                self.live_country_of(owner) == Some(country)
                    || self.is_timeline_live()
                        && self
                            .gamestate
                            .countries
                            .index(country)
                            .data()
                            .and_then(|data| data.capital)
                            == Some(self.gamestate.locations.index(idx).id())
            }
            MapSubject::Market(market) => {
                self.gamestate.locations.index(source).location().market == Some(market)
            }
        };
        if is_land {
            LocationFlags::PICKED
        } else {
            LocationFlags::empty()
        }
    }

    /// The generation of the selection, if it scopes the map.
    fn scope_generation(&self) -> Option<u64> {
        self.selection_state
            .map_scope()
            .map(SelectionState::selection_generation)
    }

    /// Switch the map mode. A mode without a history pulls the timeline back
    /// to the save date, so the map never shows current data under a past date.
    pub fn set_map_mode(&mut self, mode: MapMode) -> MapChange {
        if !self.is_timeline_live() && !Self::is_historical_map_mode(mode) {
            self.step_timeline_to(self.save_date());
        }
        self.apply_map_mode(mode)
    }

    pub(super) fn apply_map_mode(&mut self, mode: MapMode) -> MapChange {
        if self.current_map_mode != mode {
            self.market_tones = None;
            self.land_tones = None;
            self.stroked.clear();
        }
        self.current_map_mode = mode;

        let gradient = self.paint_live(mode);

        self.current_map_legend = gradient;
        self.painted_scope = self.scope_generation();
        self.apply_interaction_flags();

        MapChange {
            dirty: MapDirty::ALL,
            legend: gradient,
        }
    }

    /// Repaint a few locations in the political mode on a past date. The
    /// list holds the locations that changed hands and the surrounded
    /// terrain next to them, whose fill and dimming can change with the
    /// owners around it.
    pub(super) fn repaint_locations(
        &mut self,
        locations: &[eu5save::models::LocationIdx],
    ) -> MapChange {
        let primaries: Vec<GpuColor> = {
            let values = self.live_values();
            let layout = self.map_layout();
            locations
                .iter()
                .map(|&idx| {
                    let source = self.political_fill_source(idx);
                    match self.dated_land_tones() {
                        Some((tones, day)) => tones.color(&layout, source, day),
                        None => map_painter::political_color(&values, &layout, source),
                    }
                })
                .collect()
        };
        let mut dirty = MapDirty::NONE;
        for (&location_idx, &primary) in locations.iter().zip(&primaries) {
            let Some(gpu_index) = self.gpu_indices[location_idx] else {
                continue;
            };
            dirty = dirty | MapDirty::COLORS;
            let look = self.selection_look(location_idx);
            let mut gpu_location = self.location_arrays.get_mut(gpu_index);
            gpu_location.set_primary_color(primary);
            gpu_location.set_secondary_color(primary);
            let flags = gpu_location.flags_mut();
            if flags.bits() & SELECTION_LOOK.bits() != look.bits() {
                dirty = dirty | MapDirty::FLAGS;
                flags.clear(SELECTION_LOOK);
                flags.set(look);
            }
        }
        MapChange {
            dirty,
            legend: self.current_map_legend,
        }
    }

    /// Surrounded terrain follows the selection state of its donor so that
    /// it dims and brightens with the rest of the country. Terrain between
    /// several countries has no donor. It is in the selection when all the
    /// land around it is, so that it does not take a stroke of its own.
    fn is_selected_or_surrounded_by_selected(&self, idx: eu5save::models::LocationIdx) -> bool {
        let selection = &self.selection_state;
        let is_surrounded = || {
            let gpu_idx = self.gpu_indices[idx]?;
            let component = self
                .fill_components
                .component_of_color(pdx_map::R16::new(gpu_idx.value()))?;
            let land = self
                .fill_components
                .resolve(component, |land| Some(selection.contains(land)))?;
            Some(selection.contains(land))
        };
        selection.contains(idx)
            || self
                .fill_donor(idx)
                .is_some_and(|donor| selection.contains(donor))
            || is_surrounded().unwrap_or(false)
    }

    pub(super) fn apply_interaction_flags(&mut self) {
        for location in self.gamestate.locations.iter() {
            let Some(gpu_idx) = self.gpu_indices[location.idx()] else {
                continue;
            };
            let look = self.selection_look(location.idx());
            let mut gpu_location = self.location_arrays.get_mut(gpu_idx);
            gpu_location.flags_mut().clear(SELECTION_LOOK);
            gpu_location.flags_mut().set(look);
        }
    }

    /// How a location shows the selection (see [`SelectionState::map_scope`]). A
    /// focused location takes a stroke of its own.
    fn selection_look(&self, idx: eu5save::models::LocationIdx) -> LocationFlags {
        let selection = &self.selection_state;
        let selected = self.is_selected_or_surrounded_by_selected(idx);
        let mut look = if selection.focused_location() == Some(idx) {
            LocationFlags::PICKED.union(LocationFlags::FOCUSED)
        } else if selected {
            LocationFlags::PICKED
        } else if selection.map_scope().is_some() && self.land_tones.is_none() {
            // The tones reach past the selection: to all that a country had.
            LocationFlags::DIMMED
        } else {
            LocationFlags::empty()
        };
        if self.stroked.contains(&idx) {
            // The land of a country has one stroke around it.
            look = match self.stroked.len() {
                1 => LocationFlags::PICKED.union(LocationFlags::FOCUSED),
                _ => LocationFlags::PICKED,
            };
        } else if self.stroked.len() > 1 {
            // Two picks that touch would have one stroke around both.
            look.clear(LocationFlags::PICKED.union(LocationFlags::FOCUSED));
        } else if let Some(subject) = self.outlined {
            look.clear(LocationFlags::PICKED.union(LocationFlags::FOCUSED));
            look.set(self.outline_look(subject, idx));
        }
        match &self.narrowed {
            Some(narrowed) => {
                if self.narrowed_is_listed {
                    look.clear(LocationFlags::DIMMED);
                }
                if !narrowed.contains(&self.fill_source(idx)) {
                    look.set(LocationFlags::DIMMED);
                }
                look
            }
            None => look,
        }
    }

    pub fn no_map_change(&self) -> MapChange {
        MapChange {
            dirty: MapDirty::NONE,
            legend: self.current_map_legend,
        }
    }

    /// Paint `mode` from the loaded save and return its legend.
    fn paint_live(&mut self, mode: MapMode) -> gradient::MapLegend {
        let request = PaintRequest {
            mode,
            scope: self.selection_state.map_scope(),
            market_tones: self.market_tones.as_ref(),
            land_tones: self.dated_land_tones(),
        };
        let painted = map_painter::paint(&self.live_values(), &self.map_layout(), &request);
        painted.write(&self.gpu_indices, &mut self.location_arrays);
        painted.legend
    }

    /// The land whose tone the timeline changed since `from`, and the terrain that it
    /// fills. The tones can have days on which the timeline has no new owner.
    pub(super) fn retoned_since(&self, from: Eu5Date) -> Vec<LocationIdx> {
        let Some((tones, day)) = self.dated_land_tones() else {
            return Vec::new();
        };
        let changed = tones.changed_between(tables::day(from), day);
        if changed.is_empty() {
            return Vec::new();
        }
        (0..self.fill_donors.len())
            .map(|idx| LocationIdx::new(idx as u32))
            .filter(|&idx| changed.contains(&self.political_fill_source(idx)))
            .collect()
    }

    fn dated_land_tones(&self) -> Option<(&map_painter::LandTones, u32)> {
        let tones = self.land_tones.as_ref()?;
        Some((tones, tables::day(self.timeline_date())))
    }

    pub fn get_map_mode(&self) -> MapMode {
        self.current_map_mode
    }
}

/// The flags that show the selection on a location.
const SELECTION_LOOK: LocationFlags = LocationFlags::DIMMED
    .union(LocationFlags::PICKED)
    .union(LocationFlags::FOCUSED);

/// Mark or unmark a location as land that no country owns. The renderer
/// draws no political border on unowned land.
pub(super) fn set_unowned_flag(flags: &mut LocationFlags, unowned: bool) {
    if unowned {
        flags.set(LocationFlags::UNOWNED);
    } else {
        flags.clear(LocationFlags::UNOWNED);
    }
}
