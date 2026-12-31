use super::*;
use crate::filter::{
    Filter, FilterPart, FilterSubject, LastingFilter, LastingSubject, ResolvedFilter, SelectionOp,
    find_lasting,
};
use eu5save::models::RealCountryId;

impl<'bump> Eu5Workspace<'bump> {
    /// The group of each location, by GPU location index, for the current map
    /// mode. Built once per mode switch and per timeline
    /// step; used by the map renderer for per-frame box-select preview
    /// highlighting.
    pub fn build_grouping_table(&self) -> Vec<GroupId> {
        let len = self.location_arrays.len();
        let mut groups = vec![GroupId::NONE; len];
        let values = self.live_values();

        for entry in self.gamestate.locations.iter() {
            let idx = entry.idx();
            let Some(gpu_idx) = self.gpu_indices[idx] else {
                continue;
            };

            // Filled terrain goes in the group of the land it takes its color
            // from, so an area over it shows the land that its selection shows.
            groups[gpu_idx.value() as usize] =
                super::map_painter::group(&values, self.current_map_mode, idx);
        }

        groups
    }

    /// Change the filter as a click at `clicked_idx` does. A click on the
    /// country or market that the filter is acts on the clicked location: a
    /// replace sets or clears its focus, an add focuses it, and a remove takes
    /// out only that location.
    pub fn click(&mut self, op: SelectionOp, clicked_idx: LocationIdx) -> MapChange {
        let Some(clicked) = self.subject_at(clicked_idx) else {
            return match op {
                SelectionOp::Replace => self.clear_selection(),
                SelectionOp::Add | SelectionOp::Remove => self.no_map_change(),
            };
        };
        if self.scope_subject() != Some(clicked) {
            return self.change_filter(op, vec![clicked]);
        }
        if op == SelectionOp::Remove {
            return self.change_filter(op, vec![FilterSubject::Location(clicked_idx)]);
        }
        // Filled terrain joins its country for a click, but it has no profile
        // of its own.
        let can_focus = !self.owner_at_timeline_date(clicked_idx).is_dummy();
        let is_focused = self.selection_state.focused_location() == Some(clicked_idx);
        if can_focus && !(is_focused && op == SelectionOp::Replace) {
            self.selection_state.set_focus(clicked_idx);
        } else if op == SelectionOp::Replace {
            self.selection_state.clear_focus();
        }
        self.rebuild_colors()
    }

    /// Add the whole country or market at a location to the filter, or take it
    /// out when the filter has that location.
    pub fn toggle(&mut self, clicked_idx: LocationIdx) -> MapChange {
        let Some(subject) = self.subject_at(clicked_idx) else {
            return self.no_map_change();
        };
        let source = self.fill_source(clicked_idx);
        let op = if self.selection_state.contains(source) {
            SelectionOp::Remove
        } else {
            SelectionOp::Add
        };
        self.change_filter(op, vec![subject])
    }

    /// Change the filter by whole subjects. A country goes by any id that it has
    /// had. A replace with what has no land on the date of the map changes
    /// nothing, except for the players, who can come to land later. A removal of
    /// the last land ends the filter, unless it has a country without land on
    /// that date, which stays.
    pub fn change_filter(&mut self, op: SelectionOp, subjects: Vec<FilterSubject>) -> MapChange {
        if subjects.contains(&FilterSubject::Players) && self.places.players.is_empty() {
            return self.no_map_change();
        }
        let subjects = subjects.into_iter().filter(|subject| match *subject {
            // The map shows filled terrain with the land around it, and the sea with none.
            FilterSubject::Location(idx) => self.is_land(idx),
            _ => true,
        });
        let subjects = subjects
            .map(|subject| self.subject_today(subject))
            .collect();
        let mut filter = self.selection_state.filter().clone();
        filter.change(op, subjects, &self.places);
        let mut resolved = filter.resolve(&self.places);
        // A market also has its sea.
        let has_land = |land: &FxHashSet<LocationIdx>| land.iter().any(|&idx| self.is_land(idx));
        match op {
            SelectionOp::Replace => {
                let filter = &resolved.filter;
                if !has_land(&resolved.land) && !filter.is_empty() && !filter.is_players() {
                    return self.no_map_change();
                }
                self.selection_state.clear_focus();
            }
            SelectionOp::Remove => {
                let mut includes = resolved.filter.parts().iter().filter(|x| x.is_include());
                if has_land(self.selection_state.selected_locations())
                    && !has_land(&resolved.land)
                    && includes.all(|part| self.places.has_land(*part.subject()))
                {
                    resolved = ResolvedFilter::default();
                }
            }
            SelectionOp::Add => {}
        }
        self.set_filter(resolved)
    }

    /// Take a part out of the filter, as if it was never asked for.
    pub fn drop_filter_part(&mut self, subject: FilterSubject) -> MapChange {
        let mut filter = self.selection_state.filter().clone();
        filter.drop_part(self.subject_today(subject), &self.places);
        self.set_filter(filter.resolve(&self.places))
    }

    fn set_filter(&mut self, resolved: ResolvedFilter) -> MapChange {
        self.selection_state.set(resolved);
        self.rebuild_colors()
    }

    /// Change the filter by the land in an area. It counts as the countries, or
    /// in the markets mode the markets, that have all of their land in it, and
    /// as single locations for the rest. An add counts the single locations of
    /// the filter with the area, so two halves are a country.
    pub fn change_area(&mut self, op: SelectionOp, area: Vec<LocationIdx>) -> MapChange {
        let area: FxHashSet<_> = area.into_iter().collect();
        let parts = self.selection_state.filter().parts().iter();
        let held: FxHashSet<_> = parts
            .filter_map(|part| match part {
                FilterPart::Include(FilterSubject::Location(idx)) if op == SelectionOp::Add => {
                    Some(*idx)
                }
                _ => None,
            })
            .collect();

        let entity_at = |idx| {
            let Place {
                country, market, ..
            } = self.places.locations[idx];
            match self.current_map_mode {
                MapMode::Markets => market.map(FilterSubject::Market),
                _ => country.map(FilterSubject::Country),
            }
        };
        let mut is_whole = FxHashMap::default();
        for entry in self.gamestate.locations.iter() {
            let idx = entry.idx();
            // An area comes from the map, so land that is not on it cannot be in one.
            if self.gpu_indices[idx].is_some()
                && self.is_land(idx)
                && let Some(subject) = entity_at(idx)
            {
                *is_whole.entry(subject).or_insert(true) &=
                    area.contains(&idx) || held.contains(&idx);
            }
        }
        let locations = self.gamestate.locations.iter().map(|entry| entry.idx());
        let subjects = locations.filter(|idx| area.contains(idx)).map(|idx| {
            let entity = entity_at(idx);
            let whole = entity.filter(|entity| is_whole.get(entity) == Some(&true));
            whole.unwrap_or(FilterSubject::Location(idx))
        });
        let subjects = subjects.collect();
        self.change_filter(op, subjects)
    }

    /// The filter for the next save of the campaign
    pub fn lasting_filter(&self) -> LastingFilter {
        let game = &self.gamestate;
        let lasting = |subject| {
            Some(match subject {
                FilterSubject::World => LastingSubject::World,
                FilterSubject::Players => LastingSubject::Players,
                FilterSubject::Country(id) => {
                    let id = id.country_id();
                    let tag = match game.countries.get(id) {
                        Some(idx) => game.countries.index(idx).tag().to_str(),
                        None => self.timeline.identities.dead(id)?.tag,
                    };
                    let tag = tag.to_owned();
                    LastingSubject::Country { id: id.into(), tag }
                }
                FilterSubject::Market(id) => LastingSubject::Market {
                    center: game.market_manager.get(id)?.center.value(),
                },
                FilterSubject::Location(idx) => LastingSubject::Location { idx: idx.value() },
            })
        };
        let parts = self.selection_state.filter().parts().iter();
        LastingFilter(parts.filter_map(|part| part.and_then(lasting)).collect())
    }

    /// Bring in the filter of another save of the campaign. A part that is gone
    /// from this save leaves it, and one without effect on the date of the map stays.
    pub fn restore_filter(&mut self, LastingFilter(parts): LastingFilter) -> MapChange {
        let game = &self.gamestate;
        let owners: FxHashSet<_> = game.locations.iter().map(|x| x.location().owner).collect();
        let countries = || {
            game.countries.iter().filter_map(|entry| {
                entry.data()?;
                let id = entry.id();
                Some((
                    id.real_id()?,
                    id.into(),
                    entry.tag().to_str(),
                    owners.contains(&id),
                ))
            })
        };
        let find = |subject| {
            Some(match subject {
                LastingSubject::World => FilterSubject::World,
                LastingSubject::Players => {
                    self.players().next()?;
                    FilterSubject::Players
                }
                LastingSubject::Country { id, tag } => {
                    let gone = || self.known_country(CountryId::new(id.0));
                    FilterSubject::Country(find_lasting(countries(), id, &tag).or_else(gone)?)
                }
                LastingSubject::Market { center } => {
                    let mut markets = game.market_manager.database.iter();
                    let market = markets.find(|(_, market)| market.center.value() == center);
                    FilterSubject::Market(market?.0)
                }
                LastingSubject::Location { idx } => {
                    FilterSubject::Location(self.location_idx(idx)?)
                }
            })
        };
        let parts = parts.into_iter().filter_map(|part| part.and_then(find));
        let resolved = Filter::new(parts.collect()).resolve(&self.places);
        self.selection_state.clear_focus();
        self.set_filter(resolved)
    }

    /// Neither sea nor wasteland
    fn is_land(&self, idx: LocationIdx) -> bool {
        self.location_terrain(idx).is_passable()
    }

    /// The country or the market that the map shows at a location. Filled
    /// terrain belongs to the country that it takes its color from.
    pub fn subject_at(&self, idx: LocationIdx) -> Option<FilterSubject> {
        match self.current_map_mode {
            MapMode::Markets => self.market_at(idx).map(FilterSubject::Market),
            _ => self.country_at(idx).map(FilterSubject::Country),
        }
    }

    /// Whether the map shows a location as land of this country or market
    pub(super) fn shows_as(&self, idx: LocationIdx, subject: FilterSubject) -> bool {
        match subject {
            FilterSubject::Country(country) => self.country_at(idx) == Some(country),
            FilterSubject::Market(market) => self.market_at(idx) == Some(market),
            FilterSubject::World | FilterSubject::Players | FilterSubject::Location(_) => false,
        }
    }

    pub fn country_at(&self, idx: LocationIdx) -> Option<RealCountryId> {
        let owner = self.owner_at_timeline_date(self.fill_source(idx));
        Some(self.id_today(owner.real_id()?))
    }

    pub fn market_at(&self, idx: LocationIdx) -> Option<MarketId> {
        let source = self.fill_source(idx);
        self.gamestate.locations.index(source).location().market
    }

    /// The id today of an owner on any date
    fn id_today(&self, owner: RealCountryId) -> RealCountryId {
        self.live_country_of(owner.country_id())
            .and_then(|idx| self.gamestate.countries.index(idx).id().real_id())
            .unwrap_or(owner)
    }

    /// A country of the save by any id that it has had, also one that is gone
    pub fn known_country(&self, id: CountryId) -> Option<RealCountryId> {
        let today = self.id_today(id.real_id()?);
        let is_live = self.gamestate.countries.get(today).is_some();
        (is_live || self.timeline.identities.dead(id).is_some()).then_some(today)
    }

    fn subject_today(&self, subject: FilterSubject) -> FilterSubject {
        match subject {
            FilterSubject::Country(id) => FilterSubject::Country(self.id_today(id)),
            _ => subject,
        }
    }

    fn player_ids(&self) -> FxHashSet<RealCountryId> {
        self.players()
            .filter_map(|player| {
                self.gamestate
                    .countries
                    .index(player.country)
                    .id()
                    .real_id()
            })
            .collect()
    }

    /// The countries that the filter has as a whole, also those without land
    pub(super) fn filter_countries(&self) -> FxHashSet<RealCountryId> {
        let filter = self.selection_state.resolved();
        let parts = filter.filter.parts().iter().map(FilterPart::subject);
        let named = parts.filter_map(|subject| match subject {
            FilterSubject::Country(country) => Some(*country),
            _ => None,
        });
        named
            .chain(self.places.players.iter().copied())
            .filter(|&id| filter.includes(&self.places.of(FilterSubject::Country(id))))
            .collect()
    }

    pub(super) fn place(&self, idx: LocationIdx, owner: CountryId) -> Place {
        let country = owner.real_id().map(|owner| self.id_today(owner));
        Place {
            location: Some(idx),
            country,
            is_played: country.is_some_and(|country| self.places.players.contains(&country)),
            market: self.gamestate.locations.index(idx).location().market,
            is_land: self.is_land(idx),
        }
    }

    /// Every location with its owner on the save date. Terrain that takes the
    /// color of the land around it is land of nobody here, so a filter never has
    /// it, but it shows as selected with that land.
    pub(super) fn init_places(&mut self) {
        self.places.players = self.player_ids();
        self.places.locations = self.gamestate.locations.create_index(Place::NOWHERE);
        for entry in self.gamestate.locations.iter() {
            self.places.locations[entry.idx()] = self.place(entry.idx(), entry.location().owner);
        }
    }

    /// Bring the places, and the land of the filter, to the date of the map after
    /// these locations changed hands. Returns whether the selection changed.
    pub(super) fn step_places(&mut self, moved: &[LocationIdx]) -> bool {
        let before = self.selection_state.selection_generation();
        for &idx in moved {
            let to = self.place(idx, self.owner_at_timeline_date(idx));
            let from = std::mem::replace(&mut self.places.locations[idx], to);
            self.selection_state.step(idx, &from, &to);
        }
        self.selection_state.selection_generation() != before
    }

    pub fn clear_selection(&mut self) -> MapChange {
        self.set_filter(ResolvedFilter::default())
    }

    pub fn clear_focus(&mut self) -> MapChange {
        self.selection_state.clear_focus();
        self.rebuild_colors()
    }

    pub fn clear_focus_or_selection(&mut self) -> MapChange {
        if self.selection_state.focused_location().is_some() {
            self.clear_focus()
        } else {
            self.clear_selection()
        }
    }

    /// Set focus to `location`, replacing the filter with its country or market
    /// first if the filter is not the one that it is in.
    pub fn set_focused_location(&mut self, location: LocationIdx) -> MapChange {
        let scope = self.scope_subject();
        if !scope.is_some_and(|scope| self.shows_as(location, scope)) {
            let Some(subject) = self.subject_at(location) else {
                return self.no_map_change();
            };
            self.change_filter(SelectionOp::Replace, vec![subject]);
        }
        self.selection_state.set_focus(location);
        self.rebuild_colors()
    }

    /// Focus `location` when it is in the selection. Otherwise nothing changes.
    pub fn focus_in_selection(&mut self, location: LocationIdx) -> MapChange {
        if !self.selection_state.contains(location) {
            return self.no_map_change();
        }
        self.restore_focus(location)
    }

    /// Focus a location that had the focus with this filter before. Its land
    /// can have left the filter on the timeline since.
    pub fn restore_focus(&mut self, location: LocationIdx) -> MapChange {
        self.selection_state.set_focus(location);
        self.rebuild_colors()
    }

    /// Return the GPU color ID needed to center the map at this location.
    pub fn center_at(&self, location_idx: eu5save::models::LocationIdx) -> Option<crate::ColorIdx> {
        self.gpu_indices[location_idx].map(|gpu_idx| crate::ColorIdx::new(gpu_idx.value()))
    }

    /// Check if a location can be highlighted based on its terrain (not water and not impassable)
    pub fn can_highlight_location(&self, location_idx: eu5save::models::LocationIdx) -> bool {
        let terrain = self.location_terrain(location_idx);

        if !terrain.is_water() && terrain.is_passable() {
            return true;
        }

        // Surrounded special-terrain participates in highlights as if it were
        // part of the donor's country.
        self.fill_donor(location_idx).is_some()
    }

    /// The owner for highlight purposes: a location's own owner, or for
    /// filled terrain, the owner of its donor.
    fn resolved_political_owner(
        &self,
        location_idx: eu5save::models::LocationIdx,
    ) -> Option<eu5save::models::RealCountryId> {
        self.owner_at_timeline_date(self.fill_source(location_idx))
            .real_id()
    }

    pub fn clear_highlights(&mut self) {
        self.stroke(None);
        let mut iter = self.location_arrays.iter_mut();
        while let Some(mut location) = iter.next_location() {
            location.flags_mut().clear(LocationFlags::HIGHLIGHTED);
        }
    }

    /// Light up the land of `subject`, in place of what was lit before.
    pub fn highlight(&mut self, subject: MapSubject) {
        self.clear_highlights();
        let is_lit = |idx: LocationIdx| match subject {
            MapSubject::Location(location) => idx == location && self.can_highlight_location(idx),
            MapSubject::Country(country) => {
                let owner = self.gamestate.countries.index(country).id().real_id();
                owner.is_some() && self.resolved_political_owner(idx) == owner
            }
            // The sea and the wasteland of a market are in it like its land,
            // but filled terrain goes with the land that it is colored from.
            MapSubject::Market(market) => {
                let source = self.fill_source(idx);
                self.gamestate.locations.index(source).location().market == Some(market)
            }
        };
        let locations = self.gamestate.locations.iter().map(|entry| entry.idx());
        let lit: Vec<_> = locations.filter(|&idx| is_lit(idx)).collect();
        // Lighter land would have the tone of another day.
        if self.land_tones.is_some() {
            self.stroke(lit);
            return;
        }
        for idx in lit {
            let Some(gpu_index) = self.gpu_indices[idx] else {
                continue;
            };
            let mut state = self.location_arrays.get_mut(gpu_index);
            state.flags_mut().set(LocationFlags::HIGHLIGHTED);
        }
    }

    /// The land that gives a location its tone: itself, or for filled terrain,
    /// its donor on the timeline date. The sea and other wasteland have none.
    pub(super) fn toned_source(&self, location_idx: LocationIdx) -> Option<LocationIdx> {
        let source = self.political_fill_source(location_idx);
        self.location_terrain(source)
            .is_passable()
            .then_some(source)
    }

    pub fn handle_location_hover(&mut self, location_idx: eu5save::models::LocationIdx) {
        if self.land_tones.is_some() {
            self.stroke(self.toned_source(location_idx));
            return;
        }

        // On a past date, hover shows the whole country that held the land
        // then, also inside the selection.
        if !self.is_timeline_live() {
            self.highlight_owner_at_timeline_date(location_idx);
            return;
        }

        let scope = self.scope_subject();
        if scope.is_some_and(|scope| self.shows_as(location_idx, scope)) {
            self.highlight(MapSubject::Location(location_idx));
            return;
        }

        let subject = if self.current_map_mode == MapMode::Markets {
            let location = self.gamestate.locations.index(location_idx).location();
            location.market.map(MapSubject::Market)
        } else {
            self.resolved_political_owner(location_idx)
                .and_then(|owner| self.gamestate.countries.get(owner))
                .map(MapSubject::Country)
        };
        if let Some(subject) = subject {
            self.highlight(subject);
        }
    }

    fn highlight_owner_at_timeline_date(&mut self, location_idx: eu5save::models::LocationIdx) {
        let owner = self.owner_at_timeline_date(self.political_fill_source(location_idx));
        if owner.is_dummy() {
            return;
        }
        let mut idxs = self.gamestate.locations.create_index(false);
        for entry in self.gamestate.locations.iter() {
            idxs[entry.idx()] =
                self.owner_at_timeline_date(self.political_fill_source(entry.idx())) == owner;
        }
        let mut iter = self.location_arrays.iter_mut();
        while let Some(mut loc) = iter.next_location() {
            let loc_idx = eu5save::models::LocationIdx::new(loc.location_id().value());
            if idxs[loc_idx] {
                loc.flags_mut().set(LocationFlags::HIGHLIGHTED);
            }
        }
    }
}
