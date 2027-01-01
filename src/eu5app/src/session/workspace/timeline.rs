use super::*;
use crate::timeline::{
    CountryIdentities, CountryIdentity, IdSwaps, OwnerRecord, TimelineIndex, is_same_country,
};
use eu5save::Eu5Date;
use eu5save::models::RealCountryId;

/// The date the map shows, and the owners on that date.
///
/// The workspace starts at the save date, where the historical owners equal
/// the current `owner` of every location. Moving the date steps the owners
/// through the [`TimelineIndex`], so a one day step touches few locations.
pub(super) struct TimelineState<'bump> {
    pub(super) record: OwnerRecord,
    pub(super) index: TimelineIndex,
    pub(super) identities: CountryIdentities<'bump>,
    pub(super) id_swaps: IdSwaps,
    save_date: Eu5Date,
    date: Eu5Date,
    owners: LocationIndexedVec<CountryId>,
    /// The dead ids of a live country, and the live country of a dead id. A
    /// country that dies and returns gets a new id. For a reader the two are
    /// one country.
    earlier_ids: FxHashMap<CountryIdx, Vec<CountryId>>,
    returned_as: FxHashMap<CountryId, CountryIdx>,
}

impl<'bump> TimelineState<'bump> {
    pub(super) fn new(gamestate: &Gamestate<'bump>) -> Self {
        let save_date = gamestate.metadata().date.start_of_day();
        let identities = CountryIdentities::new(gamestate);
        let id_swaps = IdSwaps::new(gamestate, &identities);
        let record = OwnerRecord::new(&gamestate.locations, &id_swaps, save_date);
        let renames = gamestate.timeline_manager.country_renames;
        let index = TimelineIndex::new(&record, renames, &id_swaps, save_date);
        let owners = index.owners_at(gamestate.locations.len(), save_date);
        let live_by_tag: FxHashMap<_, _> = gamestate
            .countries
            .iter()
            .filter_map(|entry| Some((entry.tag().as_str(), (entry.idx(), entry.data()?))))
            .collect();
        let mut earlier_ids: FxHashMap<CountryIdx, Vec<CountryId>> = FxHashMap::default();
        let mut returned_as = FxHashMap::default();
        for (id, dead) in identities.dead_countries() {
            let tag = dead.tag.as_str();
            if let Some(&(live, data)) = live_by_tag.get(tag)
                && is_same_country(
                    tag,
                    (&dead.name, dead.flag),
                    (&data.country_name, data.flag),
                )
            {
                earlier_ids.entry(live).or_default().push(id);
                returned_as.insert(id, live);
            }
        }
        Self {
            record,
            index,
            id_swaps,
            identities,
            save_date,
            date: save_date,
            owners,
            earlier_ids,
            returned_as,
        }
    }
}

/// A named event on the timeline, ready for a control to mark.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimelineNote {
    /// The localization key of the event, such as `timeline_note_black_death`.
    pub key: String,
    pub date: Eu5Date,
}

/// What a timeline control needs to draw itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimelineSummary {
    /// False when the save carries no ownership history. The control should
    /// not show at all.
    pub available: bool,
    /// The first date any location was owned. Usually the campaign start.
    pub start: Eu5Date,
    /// The save date. The map cannot go past it.
    pub end: Eu5Date,
    /// Every date on which a location changed hands between two countries.
    /// Setup on the first date and settlement do not count; see
    /// [`TimelineIndex::history_changes`].
    pub change_dates: Vec<Eu5Date>,
    /// The number of locations that changed hands on each of `change_dates`.
    pub change_counts: Vec<u32>,
    pub notes: Vec<TimelineNote>,
}

impl<'bump> Eu5Workspace<'bump> {
    /// The date the map shows.
    pub fn timeline_date(&self) -> Eu5Date {
        self.timeline.date
    }

    /// True when the map shows the save date, so every map mode is valid.
    pub fn is_timeline_live(&self) -> bool {
        self.timeline.date == self.timeline.save_date
    }

    /// True when the map mode can be drawn for a date other than the save
    /// date. Only ownership has a history in the save.
    pub fn is_historical_map_mode(mode: MapMode) -> bool {
        matches!(mode, MapMode::Political)
    }

    pub fn timeline_summary(&self) -> TimelineSummary {
        let index = &self.timeline.index;
        let notes = self
            .gamestate
            .timeline_manager
            .timeline_notes
            .iter()
            .map(|note| TimelineNote {
                key: note.key.to_str().to_string(),
                date: note.date.start_of_day(),
            })
            .collect();

        let start = self.timeline.record.start();
        let (change_dates, change_counts) = index.history_changes().into_iter().unzip();
        TimelineSummary {
            available: start.is_some(),
            start: start.unwrap_or(self.timeline.save_date),
            end: self.timeline.save_date,
            change_dates,
            change_counts,
            notes,
        }
    }

    /// The live country that an owner on any date is now: itself, or the country
    /// that came back under its tag. None for a country that did not return.
    pub(crate) fn live_country_of(&self, country: CountryId) -> Option<CountryIdx> {
        self.gamestate
            .countries
            .get(country)
            .or_else(|| self.timeline.returned_as.get(&country).copied())
    }

    /// Each id that a live country has had, itself first.
    pub fn lineage_ids(&self, country_idx: CountryIdx) -> Vec<CountryId> {
        let mut ids = vec![self.gamestate.countries.index(country_idx).id()];
        if let Some(earlier) = self.timeline.earlier_ids.get(&country_idx) {
            ids.extend_from_slice(earlier);
        }
        ids
    }

    /// Show the map on `date`.
    ///
    /// The date is clamped to the campaign. A date other than the save date
    /// forces the political map mode, because no other mode has a history.
    /// Returns the map changes caused by the date update.
    pub fn set_timeline_date(&mut self, date: Eu5Date) -> MapChange {
        let start = self.timeline.record.start();
        let start = start.unwrap_or(self.timeline.save_date);
        let date = date.start_of_day().clamp(start, self.timeline.save_date);

        let was_live = self.is_timeline_live();
        let was_political = self.current_map_mode == MapMode::Political;
        let was_narrowed = self.narrowed.is_some();
        let from = self.timeline.date;
        let (mut touched, stepped) = self.step_timeline_to(date);

        // A step between two past dates in the political mode repaints only
        // the locations that changed hands. Playback steps one day at a time,
        // and a day rarely moves more than a few locations. Entering or
        // leaving the save date repaints everything, because the live map
        // also carries controller stripes.
        if was_political && !was_live && !self.is_timeline_live() {
            touched.extend(self.retoned_since(from));
            let mut change = self.repaint_locations(&touched);
            change.dirty = change.dirty | stepped;
            let widened = was_narrowed && self.narrowed.is_none();
            // With a new owner, an outlined location is in other land.
            let moved_outline = self.outlined.is_some() && !touched.is_empty();
            if widened || moved_outline {
                // The change shows on all of the map.
                self.apply_interaction_flags();
                change.dirty = change.dirty | MapDirty::FLAGS;
            }
            return change;
        }

        let mode = if self.is_timeline_live() || Self::is_historical_map_mode(self.current_map_mode)
        {
            self.current_map_mode
        } else {
            MapMode::Political
        };
        self.apply_map_mode(mode)
    }

    /// Move the owners to `date` and return the locations that changed:
    /// those that changed hands, every location of a country that was
    /// recolored, and the surrounded terrain next to them.
    ///
    /// A recolored country keeps its land, so its locations do not change
    /// hands. Without this repaint they keep the old color, and the owner
    /// borders read the color difference between them and the land the
    /// country gained later as a frontier.
    ///
    /// The owner color of each changed location is refreshed here, because
    /// the owner borders read it in every map mode, and the map mode passes
    /// do not write it. Water and impassable terrain keep the border color
    /// and flags that `build_location_arrays` gives them, because they have
    /// no owner border. The map mode repaints only their fill.
    ///
    /// The [`MapDirty`] covers what this writes to the location arrays.
    pub(super) fn step_timeline_to(&mut self, date: Eu5Date) -> (Vec<LocationIdx>, MapDirty) {
        let from = self.timeline.date;
        if date == from {
            return (Vec::new(), MapDirty::NONE);
        }

        let changes = self
            .timeline
            .index
            .step(&mut self.timeline.owners, from, date);
        self.timeline.date = date;

        let moved: Vec<_> = changes.net_owner_changes().map(|x| x.location).collect();
        if self.step_places(&moved) {
            self.narrowed = None;
        }

        let mut touched: Vec<LocationIdx> = changes.locations().collect();
        let recolored = self.with_subjects(&changes.countries);
        if !recolored.is_empty() {
            touched.extend(
                self.timeline
                    .owners
                    .iter()
                    .enumerate()
                    .filter(|(_, owner)| recolored.contains(owner))
                    .map(|(idx, _)| LocationIdx::new(idx as u32)),
            );
        }
        touched.sort_unstable();
        touched.dedup();
        self.refill_around(&mut touched);
        let border_colors: Vec<GpuColor> = {
            let values = self.live_values();
            let layout = self.map_layout();
            touched
                .iter()
                .map(|&idx| super::map_painter::border_color(&values, &layout, idx))
                .collect()
        };
        let mut dirty = MapDirty::NONE;
        for (&location_idx, &color) in touched.iter().zip(&border_colors) {
            let Some(gpu_index) = self.gpu_indices[location_idx] else {
                continue;
            };
            if !self.location_terrain(location_idx).is_passable() {
                continue;
            }
            let unowned = self.owner_at_timeline_date(location_idx).is_dummy();
            let mut gpu_location = self.location_arrays.get_mut(gpu_index);
            gpu_location.set_border_color(color);
            dirty = dirty | MapDirty::COLORS;
            let flags = gpu_location.flags_mut();
            if flags.contains(LocationFlags::UNOWNED) != unowned {
                super::map_render::set_unowned_flag(flags, unowned);
                dirty = dirty | MapDirty::FLAGS;
            }
        }
        (touched, dirty)
    }

    /// `countries` and their subjects, because a subject's color is blended
    /// toward its overlord's.
    fn with_subjects(&self, countries: &[CountryId]) -> FxHashSet<CountryId> {
        let mut result: FxHashSet<CountryId> = countries.iter().copied().collect();
        if result.is_empty() {
            return result;
        }

        let all = &self.gamestate.countries;
        let changed: FxHashSet<CountryIdx> = result.iter().filter_map(|&id| all.get(id)).collect();
        for entry in all.iter() {
            let mut overlord = self.overlord_of[entry.idx()];
            while let Some(idx) = overlord {
                if changed.contains(&idx) {
                    result.insert(entry.id());
                    break;
                }
                overlord = self.overlord_of[idx];
            }
        }
        result
    }

    /// Resolve the fill of the surrounded terrain next to the locations in
    /// `touched` again, and add that terrain to `touched`.
    ///
    /// Only the land around a component decides its fill, so a day that
    /// moves a few locations resolves a few components, each from its own
    /// boundary.
    fn refill_around(&mut self, touched: &mut Vec<LocationIdx>) {
        let mut components = Vec::new();
        for &location_idx in touched.iter() {
            let Some(gpu_index) = self.gpu_indices[location_idx] else {
                continue;
            };
            let neighbors = self
                .game_data
                .topology
                .neighbors_of_index(gpu_index.value());
            components.extend(
                neighbors
                    .iter()
                    .filter_map(|&nb| self.fill_components.component_of_color(nb)),
            );
        }
        components.sort_unstable();
        components.dedup();

        for component in components {
            let donor = self
                .fill_components
                .resolve(component, |loc| self.owner_at_timeline_date(loc).real_id());
            for &member in self.fill_components.members(component) {
                self.fill_donors[member] = donor;
                touched.push(member);
            }
        }
    }

    pub(super) fn save_date(&self) -> Eu5Date {
        self.timeline.save_date
    }

    /// The owner of a location on the timeline date, by the id that the country
    /// has after every civil war. At the save date this is the current `owner`.
    /// A country that came back had another id before, so to tell whether two
    /// owners are one country, compare [`Self::country_at`].
    pub fn owner_at_timeline_date(&self, idx: LocationIdx) -> CountryId {
        self.timeline.owners[idx]
    }

    /// The name, tag, and color that an owner had on the timeline date.
    pub fn country_identity_at_timeline_date(
        &self,
        owner: CountryId,
    ) -> Option<CountryIdentity<'_>> {
        self.identity_on(owner, self.timeline.date)
    }

    fn identity_on(&self, owner: CountryId, date: Eu5Date) -> Option<CountryIdentity<'_>> {
        let id = self.timeline.id_swaps.id_on(owner, date);
        let identities = &self.timeline.identities;
        identities.identity_at(&self.gamestate, id, date)
    }

    /// The countries with land on the timeline date: each with one of its owner ids
    /// on that date, and the number of its locations. Only a country that came back
    /// can have two ids on a date.
    pub(super) fn landed_countries(&self) -> FxHashMap<RealCountryId, (CountryId, u32)> {
        let mut countries = FxHashMap::default();
        for (place, &owner) in self
            .places
            .locations
            .iter()
            .zip(self.timeline.owners.iter())
        {
            if let Some(country) = place.country {
                countries.entry(country).or_insert((owner, 0)).1 += 1;
            }
        }
        countries
    }

    /// The political color of a country on `date`: its color on that date,
    /// blended toward its current overlord when it is a subject today. The
    /// save keeps no history of subject relations.
    pub(super) fn country_color_at(&self, country: CountryId, date: Eu5Date) -> GpuColor {
        let color_at = |id| Some(self.identity_on(id, date)?.color);
        let Some(color) = color_at(country) else {
            return GpuColor::UNOWNED;
        };

        let Some(country_idx) = self.gamestate.countries.get(country) else {
            return GpuColor::from(color.0);
        };

        self.subject_blended_color(country_idx, color, |idx| {
            color_at(self.gamestate.countries.index(idx).id())
        })
    }
}

/// A readable label for a timeline note without a localization entry:
/// `timeline_note_black_death` becomes `Black Death`.
pub fn humanize_note_key(key: &str) -> String {
    let stem = key.strip_prefix("timeline_note_").unwrap_or(key);
    stem.split('_')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().chain(chars).collect::<String>(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn note_key_humanizes() {
        assert_eq!(
            humanize_note_key("timeline_note_black_death"),
            "Black Death"
        );
        assert_eq!(humanize_note_key("great_plague"), "Great Plague");
        assert_eq!(humanize_note_key(""), "");
    }
}
