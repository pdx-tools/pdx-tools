//! Campaign timeline: who owned each location on a given date, and what a
//! country was called and colored on that date.
//!
//! The save keeps a dated ownership history for each location, and a
//! `timeline_manager` with the renames of live countries and an archive of
//! dead ones. This module folds those into three structures:
//!
//! - [`OwnerRecord`], the owners of each location, oldest first, with what the
//!   history lacks.
//! - [`TimelineIndex`], one flat list of dated events, so a full state or a
//!   step between two dates is one linear pass. Every input to a location's
//!   political color that changes with the date has an event kind here: the
//!   owner of a location, and the identity of a country.
//! - [`CountryIdentities`], which answers "what did this country look like on
//!   this date" for live, renamed, and dead countries alike.

use crate::presentation::is_generated_tag;
use eu5save::Eu5Date;
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{
    BStr, Color, CountryId, CountryName, CountryRename, DeadCountry, Gamestate, Location,
    LocationIdx, LocationIndexedVec, Locations,
};

/// An owner of a location.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Held {
    /// The id that the country has after every civil war, or the dummy country for
    /// land without an owner. A country that came back has another id than before.
    pub owner: CountryId,
    /// The day on which it took the land. For who had it at the start of the record,
    /// it is that start. `None` in the last entry of a location that has another owner
    /// today than its history ends with, where the save does not date that change.
    pub date: Option<Eu5Date>,
    /// False for an owner that the history lacks. It took the land at an unknown time
    /// up to `date`, which is when the next owner took it.
    pub day_known: bool,
}

/// Who owned each location, oldest first. The last owner is the one that the save
/// has. Everything that tells who had land on a date reads this.
#[derive(Debug)]
pub(crate) struct OwnerRecord {
    start: Option<Eu5Date>,
    /// `owners[offsets[i]..offsets[i + 1]]` are those of location `i`.
    offsets: Vec<u32>,
    owners: Vec<Held>,
}

impl OwnerRecord {
    pub(crate) fn new(locations: &Locations<'_>, swaps: &IdSwaps, save_date: Eu5Date) -> Self {
        let start = locations
            .iter()
            .flat_map(|entry| entry.location().ownership_history)
            .filter_map(|owned| owned.date)
            .min()
            .map(|date| date.start_of_day())
            .filter(|&date| date < save_date);
        let mut offsets = vec![0];
        let mut owners = Vec::new();
        for entry in locations.iter() {
            let land = entry.location();
            match start {
                Some(start) => owners.extend(owners_since(land, start, swaps)),
                None => owners.push(Held {
                    owner: land.owner,
                    date: None,
                    day_known: true,
                }),
            }
            offsets.push(owners.len() as u32);
        }
        Self {
            start,
            offsets,
            owners,
        }
    }

    /// The first date in the history of any location: the start of the campaign, or
    /// of its update when it began before 1.4. `None` for a save that does not date
    /// its owners, which has only those of today.
    pub(crate) fn start(&self) -> Option<Eu5Date> {
        self.start
    }

    pub(crate) fn of(&self, location: LocationIdx) -> &[Held] {
        let idx = location.value() as usize;
        &self.owners[self.offsets[idx] as usize..self.offsets[idx + 1] as usize]
    }
}

/// The owners of a location, oldest first, from the day `start`.
fn owners_since(land: &Location<'_>, start: Eu5Date, swaps: &IdSwaps) -> Vec<Held> {
    let known = |date, owner| Held {
        owner,
        date: Some(date),
        day_known: true,
    };
    let day = |date: Eu5Date| date.start_of_day().max(start);
    let owner = land.owner;
    let history = land.ownership_history;
    // An entry without a date is who had the land when the campaign was updated.
    let mut owners: Vec<_> = history
        .iter()
        .map(|owned| {
            let date = owned.date.map_or(start, day);
            known(date, swaps.id_now(owned.owner, owned.date))
        })
        .collect();
    let changed = land.last_owner_change.map_or(start, day);

    // The history lacks some changes, such as those to rebels, or has them late. The
    // land has the date of its last one, and who had it before.
    let is_known = owners
        .last()
        .is_none_or(|last| last.date <= Some(changed) || last.owner == owner);
    if !owner.is_dummy() && changed > start && is_known {
        let previous = swaps.previous_owner(land).unwrap_or_default();
        // Land can pass through several hands on one day.
        let passed_on = owners.contains(&known(changed, previous));
        owners.retain(|held| held.date < Some(changed));
        let before = owners
            .last()
            .map_or(CountryId::default(), |held| held.owner);
        if !previous.is_dummy() && previous != owner && previous != before {
            owners.push(if history.is_empty() {
                // Who had it at the start
                known(start, previous)
            } else {
                Held {
                    day_known: passed_on,
                    ..known(changed, previous)
                }
            });
        }
    }
    if owners
        .last()
        .map_or(CountryId::default(), |last| last.owner)
        != owner
    {
        // The campaign can be older than its history, and so is the last change.
        let is_dated = is_known && (changed > start || history.is_empty());
        owners.push(Held {
            date: is_dated.then_some(changed),
            ..known(start, owner)
        });
    }
    owners
}

/// One location changing hands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OwnerChange {
    pub location: LocationIdx,
    /// The owner before the change. Dummy when the location was unowned.
    pub from: CountryId,
    /// The owner after the change. Dummy when the location became unowned.
    pub to: CountryId,
}

impl OwnerChange {
    fn reversed(self) -> Self {
        Self {
            from: self.to,
            to: self.from,
            ..self
        }
    }
}

/// Something that changes the political map on a date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TimelineEvent {
    /// A location changed hands.
    Owner(OwnerChange),
    /// A country took a new identity: name, tag, or color. Its land did not
    /// move, but every location it owns shows the new color from this date.
    Recolor(CountryId),
}

/// The owner changes and recolors a step crossed, so a caller can repaint
/// only those. The owner changes are in the direction of the step, in the
/// order they were applied. A location may appear more than once.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StepChanges {
    pub owners: Vec<OwnerChange>,
    pub countries: Vec<CountryId>,
}

impl StepChanges {
    pub fn locations(&self) -> impl Iterator<Item = LocationIdx> + '_ {
        self.owners.iter().map(|change| change.location)
    }

    /// One change per location, from its owner before the step to its owner
    /// after. A location that ends with the owner it started with is left out.
    pub fn net_owner_changes(&self) -> impl Iterator<Item = OwnerChange> {
        let mut net: FxHashMap<LocationIdx, OwnerChange> = FxHashMap::default();
        for &change in &self.owners {
            net.entry(change.location)
                .and_modify(|first| first.to = change.to)
                .or_insert(change);
        }
        net.into_values().filter(|change| change.from != change.to)
    }
}

/// Every event in the campaign, grouped by date.
///
/// The index is small: a 24 year campaign has about 18,000 changes over 555
/// dates. Every location is unowned before its first entry, so the state at
/// any date is the sum of the changes at or before it.
#[derive(Debug, Clone, Default)]
pub struct TimelineIndex {
    /// Distinct dates of change, ascending, at the start of the day.
    dates: Vec<Eu5Date>,
    /// `events[offsets[i]..offsets[i + 1]]` are the events on `dates[i]`.
    offsets: Vec<u32>,
    events: Vec<TimelineEvent>,
    /// The first date with an owner change. A recolor before it does not
    /// start the campaign.
    first_date: Option<Eu5Date>,
}

impl TimelineIndex {
    /// Build the index from the owners of every location and the rename records of
    /// every country.
    ///
    /// `save_date` is the date the save was written. An owner without a date came at
    /// an unknown time, so it enters on that date, and the index at the save date
    /// agrees with the current state.
    pub(crate) fn new(
        record: &OwnerRecord,
        renames: &[CountryRename<'_>],
        swaps: &IdSwaps,
        save_date: Eu5Date,
    ) -> Self {
        let mut entries: Vec<(Eu5Date, TimelineEvent)> = Vec::new();
        for idx in 0..record.offsets.len() as u32 - 1 {
            let location = LocationIdx::new(idx);
            let mut from = CountryId::default();
            for held in record.of(location) {
                // The history can name one owner twice in a row.
                if held.owner == from {
                    continue;
                }
                let date = held.date.unwrap_or(save_date).min(save_date);
                let to = held.owner;
                let change = OwnerChange { location, from, to };
                entries.push((date, TimelineEvent::Owner(change)));
                from = to;
            }
        }

        for rename in renames {
            let date = rename.date.start_of_day();
            // The record has the identity that the id had until that day.
            let country = swaps.id_now(rename.country_id, Some(date.add_days(-1)));
            entries.push((date.min(save_date), TimelineEvent::Recolor(country)));
        }

        Self::from_entries(entries)
    }

    /// Build the index from dated events. Entries for one location must be in
    /// campaign order; the sort is stable, so that order survives.
    fn from_entries(mut entries: Vec<(Eu5Date, TimelineEvent)>) -> Self {
        entries.sort_by_key(|(date, _)| *date);

        let mut dates = Vec::new();
        let mut offsets = Vec::new();
        let mut events = Vec::with_capacity(entries.len());
        let mut first_date = None;
        for (date, event) in entries {
            if dates.last() != Some(&date) {
                dates.push(date);
                offsets.push(events.len() as u32);
            }
            if first_date.is_none() && matches!(event, TimelineEvent::Owner(_)) {
                first_date = Some(date);
            }
            events.push(event);
        }
        offsets.push(events.len() as u32);

        Self {
            dates,
            offsets,
            events,
            first_date,
        }
    }

    /// The first date on which any location was owned. Usually the start of
    /// the campaign.
    pub fn first_date(&self) -> Option<Eu5Date> {
        self.first_date
    }

    /// Every date on which something changed.
    pub fn dates(&self) -> &[Eu5Date] {
        &self.dates
    }

    /// The dates on which a location changed hands between two countries,
    /// with the number of locations that did, in the same measure as EU4.
    ///
    /// The index holds every change, but a player reads only some of them
    /// as history. Changes on the first date are the scenario's setup: every
    /// location gets its initial owner then, which is nine in ten of all the
    /// changes in a short campaign, and it would flatten the rest of the
    /// strip. A location settled or abandoned has no country on one side of
    /// the change, and colonization fills the map with those for centuries.
    /// A location that changes hands twice on one day counts once.
    pub fn history_changes(&self) -> Vec<(Eu5Date, u32)> {
        let setup = self.first_date();
        let mut result = Vec::new();
        let mut seen = FxHashSet::default();
        for (idx, date) in self.dates.iter().enumerate() {
            if Some(*date) <= setup {
                continue;
            }
            seen.clear();
            let count = self
                .events_on(idx)
                .iter()
                .filter_map(TimelineEvent::owner_change)
                .filter(|change| !change.from.is_dummy() && !change.to.is_dummy())
                .filter(|change| seen.insert(change.location))
                .count();
            if count > 0 {
                result.push((*date, count as u32));
            }
        }
        result
    }

    fn events_on(&self, date_idx: usize) -> &[TimelineEvent] {
        let start = self.offsets[date_idx] as usize;
        let end = self.offsets[date_idx + 1] as usize;
        &self.events[start..end]
    }

    /// The number of change dates at or before `date`.
    fn position(&self, date: Eu5Date) -> usize {
        self.dates.partition_point(|d| *d <= date)
    }

    /// The owner of every one of `location_count` locations on `date`.
    /// Locations without an owner on that date hold the dummy country.
    pub fn owners_at(&self, location_count: usize, date: Eu5Date) -> LocationIndexedVec<CountryId> {
        let mut owners = LocationIndexedVec::filled(location_count, CountryId::default());
        let end = self.position(date);
        for date_idx in 0..end {
            for change in self
                .events_on(date_idx)
                .iter()
                .filter_map(TimelineEvent::owner_change)
            {
                owners[change.location] = change.to;
            }
        }
        owners
    }

    /// Move `owners`, which holds the state on `from`, to the state on `to`,
    /// and return what the step changed.
    ///
    /// A step forward applies the events in `(from, to]`. A step backward
    /// undoes the events in `(to, from]` in reverse, which restores the owner
    /// each change replaced. A recolor has no state to move: the identity
    /// lookup is by date. Crossing one in either direction reports the
    /// country, because its color differs on the two sides of the date.
    pub fn step(
        &self,
        owners: &mut LocationIndexedVec<CountryId>,
        from: Eu5Date,
        to: Eu5Date,
    ) -> StepChanges {
        let mut changes = StepChanges::default();
        let from_pos = self.position(from);
        let to_pos = self.position(to);
        if to_pos >= from_pos {
            for date_idx in from_pos..to_pos {
                for event in self.events_on(date_idx) {
                    match event {
                        TimelineEvent::Owner(change) => {
                            owners[change.location] = change.to;
                            changes.owners.push(*change);
                        }
                        TimelineEvent::Recolor(country) => changes.countries.push(*country),
                    }
                }
            }
        } else {
            for date_idx in (to_pos..from_pos).rev() {
                for event in self.events_on(date_idx).iter().rev() {
                    match event {
                        TimelineEvent::Owner(change) => {
                            owners[change.location] = change.from;
                            changes.owners.push(change.reversed());
                        }
                        TimelineEvent::Recolor(country) => changes.countries.push(*country),
                    }
                }
            }
        }
        changes
    }
}

impl TimelineEvent {
    fn owner_change(&self) -> Option<&OwnerChange> {
        match self {
            TimelineEvent::Owner(change) => Some(change),
            TimelineEvent::Recolor(_) => None,
        }
    }
}

/// What a country was called and colored on a date.
#[derive(Debug, Clone, Copy)]
pub struct CountryIdentity<'a> {
    pub tag: &'a str,
    pub name: Option<&'a CountryName<'a>>,
    pub color: Color,
    /// The coat of arms on that date, when the save keeps it.
    pub flag: Option<&'a str>,
}

/// Country names, tags, and colors as they were on a date.
///
/// A rename record holds the identity a country had *before* the record's
/// date, so the identity on a date is the earliest rename dated after it, and
/// otherwise the current record, live or dead.
#[derive(Debug, Default)]
pub struct CountryIdentities<'bump> {
    renames: FxHashMap<CountryId, Vec<&'bump CountryRename<'bump>>>,
    dead: FxHashMap<CountryId, &'bump DeadCountry<'bump>>,
}

impl<'bump> CountryIdentities<'bump> {
    /// The countries that have no live record, with their ids.
    pub(crate) fn dead_countries(
        &self,
    ) -> impl Iterator<Item = (CountryId, &'bump DeadCountry<'bump>)> + '_ {
        self.dead.iter().map(|(id, dead)| (*id, *dead))
    }

    pub fn new(gamestate: &Gamestate<'bump>) -> Self {
        let timeline = &gamestate.timeline_manager;
        let mut renames: FxHashMap<CountryId, Vec<&'bump CountryRename<'bump>>> =
            FxHashMap::default();
        for rename in timeline.country_renames {
            renames.entry(rename.country_id).or_default().push(rename);
        }
        for list in renames.values_mut() {
            list.sort_by_key(|rename| rename.date);
        }

        let dead = timeline
            .dead_countries
            .iter()
            .map(|country| (country.country_id, country))
            .collect();

        Self { renames, dead }
    }

    /// The identity of `country` on `date`, or `None` when the save has no
    /// record of the country at all.
    pub fn identity_at<'a>(
        &'a self,
        gamestate: &'a Gamestate<'bump>,
        country: CountryId,
        date: Eu5Date,
    ) -> Option<CountryIdentity<'a>> {
        if let Some(renames) = self.renames.get(&country)
            && let Some(rename) = renames.iter().find(|rename| rename.date > date)
        {
            return Some(CountryIdentity {
                tag: rename.tag.as_str(),
                name: Some(&rename.name),
                color: color_from_hex(rename.map_color_hex),
                flag: rename.flag.as_ref().map(|f| f.to_str()),
            });
        }

        if let Some(idx) = gamestate.countries.get(country) {
            let entry = gamestate.countries.index(idx);
            let data = entry.data()?;
            return Some(CountryIdentity {
                tag: entry.tag().as_str(),
                name: Some(&data.country_name),
                color: data.color,
                flag: data.flag.as_ref().map(|f| f.to_str()),
            });
        }

        self.dead(country)
    }

    /// A country without a live record, as it was at its end.
    pub(crate) fn dead(&self, country: CountryId) -> Option<CountryIdentity<'bump>> {
        let dead = self.dead.get(&country)?;
        Some(CountryIdentity {
            tag: dead.tag.as_str(),
            name: Some(&dead.name),
            color: color_from_hex(dead.map_color_hex),
            flag: dead.flag.as_ref().map(|f| f.to_str()),
        })
    }
}

/// The civil wars that the rebels won. The game then swaps the ids of the two
/// sides: the country goes on under the id of the rebels, and its own id becomes
/// that of the losers. Both get a rename on that day, each to the other's tag.
#[derive(Debug, Default)]
pub(crate) struct IdSwaps(FxHashMap<CountryId, Vec<(Eu5Date, CountryId)>>);

impl IdSwaps {
    pub(crate) fn new(gamestate: &Gamestate<'_>, identities: &CountryIdentities<'_>) -> Self {
        let mut by_day: FxHashMap<Eu5Date, Vec<(CountryId, &str, &str)>> = FxHashMap::default();
        for rename in gamestate.timeline_manager.country_renames {
            let id = rename.country_id;
            if let Some(after) = identities.identity_at(gamestate, id, rename.date) {
                let day = by_day.entry(rename.date.start_of_day()).or_default();
                day.push((id, rename.tag.as_str(), after.tag));
            }
        }
        let mut swaps: FxHashMap<_, Vec<_>> = FxHashMap::default();
        for (date, renames) in by_day {
            for &(id, before, after) in &renames {
                let other = renames.iter().find(|&&(other, its_before, its_after)| {
                    other != id && (its_before, its_after) == (after, before)
                });
                if let Some(&(other, ..)) = other {
                    swaps.entry(id).or_default().push((date, other));
                }
            }
        }
        for list in swaps.values_mut() {
            list.sort_unstable_by_key(|&(date, _)| date);
        }
        Self(swaps)
    }

    /// The id that the country has now that had `id` at the end of `date`, or
    /// before every swap without one.
    pub(crate) fn id_now(&self, mut id: CountryId, mut date: Option<Eu5Date>) -> CountryId {
        while let Some(swaps) = self.0.get(&id)
            && let Some(&(day, other)) = swaps.iter().find(|&&(day, _)| Some(day) > date)
        {
            (id, date) = (other, Some(day));
        }
        id
    }

    /// The id that the country had at the end of `date` that has `id` now. The save
    /// keeps the names and colors of that day under it.
    pub(crate) fn id_on(&self, mut id: CountryId, date: Eu5Date) -> CountryId {
        let mut before = None;
        while let Some(swaps) = self.0.get(&id)
            && let Some(&(day, other)) = swaps
                .iter()
                .rfind(|&&(day, _)| day > date && before.is_none_or(|before| day < before))
        {
            (id, before) = (other, Some(day));
        }
        id
    }

    /// The id today of the country that had the land before its last change.
    pub(crate) fn previous_owner(&self, land: &Location<'_>) -> Option<CountryId> {
        let last_day = land.last_owner_change.map(|date| date.add_days(-1));
        Some(self.id_now(land.previous_owner?, last_day))
    }
}

/// True when a dead country and a live country with the same tag are one country.
/// The game can give a generated tag such as `AAA26` to unrelated countries, and
/// revolts share a name, so a generated tag must also have the same name and flag.
pub(crate) fn is_same_country(
    tag: &str,
    (dead_name, dead_flag): (&CountryName, Option<BStr>),
    (live_name, live_flag): (&CountryName, Option<BStr>),
) -> bool {
    !is_generated_tag(tag) || (dead_name.name() == live_name.name() && dead_flag == live_flag)
}

/// The timeline stores a map color as `0xAARRGGBB`.
fn color_from_hex(hex: u32) -> Color {
    Color([(hex >> 16) as u8, (hex >> 8) as u8, hex as u8])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn date(s: &str) -> Eu5Date {
        Eu5Date::parse(s).unwrap()
    }

    fn change(location: u32, from: u32, to: u32) -> TimelineEvent {
        TimelineEvent::Owner(OwnerChange {
            location: LocationIdx::new(location),
            from: CountryId::new(from),
            to: CountryId::new(to),
        })
    }

    fn recolor(country: u32) -> TimelineEvent {
        TimelineEvent::Recolor(CountryId::new(country))
    }

    /// Location 134 of the reference save: Denmark from the campaign start,
    /// Skane from 1338.6.3. Location 7 is never owned. Location 0 changes
    /// hands twice on one day.
    fn sample_index() -> TimelineIndex {
        TimelineIndex::from_entries(vec![
            (date("1337.4.1"), change(0, 0, 4)),
            (date("1337.4.1"), change(134, 0, 4)),
            (date("1338.6.3"), change(134, 4, 5)),
            (date("1340.1.1"), change(0, 4, 5)),
            (date("1340.1.1"), change(0, 5, 6)),
        ])
    }

    fn owner(owners: &LocationIndexedVec<CountryId>, location: u32) -> u32 {
        owners[LocationIdx::new(location)].value()
    }

    #[test]
    fn the_last_change_of_owner_completes_the_history() {
        use arena_serde::{Arena, ArenaDeserialize};
        use jomini::{TextDeserializer, Utf8Encoding};

        let arena = Arena::new();
        // The update was in 1491.
        let mut deserializer = TextDeserializer::from_slice(
            br#"locations={
                1={ owner=5 previous_owner=4 last_owner_change=1491.1.11
                    ownership_history={ { owner=4 tag=A } { date=1491.1.11 owner=5 tag=A } } }
                2={ owner=5 previous_owner=4 last_owner_change=1491.1.11 }
                3={ owner=5 previous_owner=6 last_owner_change=1491.1.21
                    ownership_history={ { owner=4 tag=A } { date=1491.1.11 owner=5 tag=A } } }
                4={ owner=5 previous_owner=4 last_owner_change=1491.1.11
                    ownership_history={ { owner=4 tag=A } { date=1491.1.21 owner=5 tag=A } } }
                5={ owner=5 previous_owner=6 last_owner_change=1491.1.21
                    ownership_history={ { owner=4 tag=A } { date=1491.1.21 owner=6 tag=A }
                                        { date=1491.1.21 owner=5 tag=A } } }
            }"#,
            Utf8Encoding::new(),
        );
        let locations = Locations::deserialize_in_arena(&mut deserializer, &arena).unwrap();
        let start = date("1491.1.1");
        let owners: Vec<_> = locations
            .iter()
            .map(|entry| {
                owners_since(entry.location(), start, &IdSwaps::default())
                    .into_iter()
                    .map(|held| {
                        let day = start.days_until(&held.date.unwrap());
                        (day, held.day_known, held.owner.value())
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        let expected: [&[(i32, bool, u32)]; 5] = [
            // Taken, with an entry in the history and without one
            &[(0, true, 4), (10, true, 5)],
            &[(0, true, 4), (10, true, 5)],
            // Lost and won back, of which the history says nothing
            &[(0, true, 4), (10, true, 5), (20, false, 6), (20, true, 5)],
            // With an entry that is late
            &[(0, true, 4), (10, true, 5)],
            // Passed on by 6 on the day that it came
            &[(0, true, 4), (20, true, 6), (20, true, 5)],
        ];
        assert_eq!(owners, expected);
    }

    #[test]
    fn a_country_goes_on_under_the_id_of_the_rebels_that_won() {
        let id = CountryId::new;
        let (first, second) = (date("1400.6.1"), date("1500.6.1"));
        let swaps = IdSwaps(FxHashMap::from_iter([
            (id(1), vec![(first, id(2))]),
            (id(2), vec![(first, id(1)), (second, id(3))]),
            (id(3), vec![(second, id(2))]),
        ]));
        let id_now = |country, day| swaps.id_now(id(country), Some(date(day))).value();
        assert_eq!(id_now(1, "1337.4.1"), 3);
        assert_eq!(id_now(2, "1399.1.1"), 1);
        assert_eq!(id_now(2, "1500.6.1"), 2);
        let id_on = |country, day| swaps.id_on(id(country), date(day)).value();
        assert_eq!(id_on(3, "1337.4.1"), 1);
        assert_eq!(id_on(1, "1399.1.1"), 2);
        assert_eq!(id_on(3, "1400.6.1"), 2);
    }

    #[test]
    fn a_generated_tag_needs_the_same_name_and_flag_to_be_one_country() {
        let key = |key: &'static str| BStr::new(key.as_bytes());
        let name = |name: &'static str| CountryName::Tag(key(name));
        let (mahu, kalmius) = (name("mahu"), name("kalmius"));
        let (flag, other_flag) = (Some(key("A")), Some(key("B")));

        assert!(is_same_country(
            "HUN",
            (&mahu, flag),
            (&kalmius, other_flag)
        ));
        assert!(is_same_country("AAA63", (&mahu, flag), (&mahu, flag)));
        assert!(!is_same_country("AAA49", (&mahu, flag), (&kalmius, flag)));
        assert!(!is_same_country(
            "AAA83",
            (&mahu, flag),
            (&mahu, other_flag)
        ));
    }

    #[test]
    fn groups_changes_by_date() {
        let index = sample_index();
        assert_eq!(
            index.dates(),
            &[date("1337.4.1"), date("1338.6.3"), date("1340.1.1")]
        );
        assert_eq!(index.events_on(1), &[change(134, 4, 5)]);
        assert_eq!(index.events_on(2).len(), 2);
        assert_eq!(index.first_date(), Some(date("1337.4.1")));
    }

    /// The first date is setup, a change to or from no owner is settlement,
    /// and a location counts once per date.
    #[test]
    fn history_changes_count_locations_that_changed_hands() {
        let index = TimelineIndex::from_entries(vec![
            (date("1337.4.1"), change(0, 0, 4)),
            (date("1337.4.1"), change(134, 0, 4)),
            (date("1338.6.3"), change(134, 4, 5)),
            (date("1338.6.3"), change(7, 0, 5)),
            (date("1339.1.1"), change(7, 5, 0)),
            (date("1339.6.1"), recolor(5)),
            (date("1340.1.1"), change(0, 4, 5)),
            (date("1340.1.1"), change(0, 5, 6)),
            (date("1340.1.1"), change(134, 5, 6)),
        ]);
        assert_eq!(
            index.history_changes(),
            [(date("1338.6.3"), 1), (date("1340.1.1"), 2)]
        );
    }

    #[test]
    fn owner_changes_on_the_recorded_date() {
        let index = sample_index();
        let at = |d: &str| index.owners_at(200, date(d));
        assert_eq!(owner(&at("1337.3.31"), 134), 0);
        assert_eq!(owner(&at("1337.4.1"), 134), 4);
        assert_eq!(owner(&at("1338.6.2"), 134), 4);
        assert_eq!(owner(&at("1338.6.3"), 134), 5);
        assert_eq!(owner(&at("1350.1.1"), 134), 5);
        assert_eq!(owner(&at("1350.1.1"), 7), 0);
    }

    #[test]
    fn stepping_forward_and_backward_agree_with_the_full_state() {
        let index = sample_index();
        let dates = [
            "1337.1.1",
            "1337.4.1",
            "1338.1.1",
            "1338.6.3",
            "1339.12.31",
            "1340.1.1",
            "1341.1.1",
        ]
        .map(date);

        for &from in &dates {
            for &to in &dates {
                let mut owners = index.owners_at(200, from);
                index.step(&mut owners, from, to);
                let expected = index.owners_at(200, to);
                assert!(owners.iter().eq(expected.iter()), "step {from:?} -> {to:?}");
            }
        }
    }

    /// Two changes to one location on the same day undo in reverse order.
    #[test]
    fn stepping_back_over_a_same_day_double_change_restores_the_first_owner() {
        let index = sample_index();
        let mut owners = index.owners_at(200, date("1340.1.1"));
        assert_eq!(owner(&owners, 0), 6);
        let changes = index.step(&mut owners, date("1340.1.1"), date("1339.1.1"));
        assert_eq!(
            changes.locations().collect::<Vec<_>>(),
            [LocationIdx::new(0), LocationIdx::new(0)]
        );
        assert!(changes.countries.is_empty());
        assert_eq!(owner(&owners, 0), 4);
        let net: Vec<_> = changes.net_owner_changes().collect();
        assert_eq!(net.len(), 1);
        assert_eq!((net[0].from.value(), net[0].to.value()), (6, 4));
    }

    /// A recolor takes effect on its date. A step from the day before to the
    /// day of the recolor crosses it, and so does the step back. It moves no
    /// owner, and it is not a change of hands for the timeline strip.
    #[test]
    fn stepping_over_a_recolor_reports_the_country() {
        let index = TimelineIndex::from_entries(vec![
            (date("1337.4.1"), change(0, 0, 4)),
            (date("1400.1.1"), recolor(4)),
            (date("1400.1.1"), change(0, 4, 5)),
            (date("1420.1.1"), recolor(5)),
        ]);
        let countries = |from: &str, to: &str| {
            let mut owners = index.owners_at(1, date(from));
            let changes = index.step(&mut owners, date(from), date(to));
            changes
                .countries
                .iter()
                .map(|id| id.value())
                .collect::<Vec<_>>()
        };

        assert_eq!(countries("1399.12.31", "1400.1.1"), [4]);
        assert_eq!(countries("1400.1.1", "1399.12.31"), [4]);
        assert_eq!(countries("1400.1.1", "1410.1.1"), Vec::<u32>::new());
        assert_eq!(countries("1400.1.1", "1420.1.1"), [5]);
        assert_eq!(countries("1337.4.1", "1500.1.1"), [4, 5]);
        assert_eq!(countries("1420.1.1", "1420.1.1"), Vec::<u32>::new());

        assert_eq!(index.first_date(), Some(date("1337.4.1")));
        assert_eq!(index.history_changes(), [(date("1400.1.1"), 1)]);
    }

    /// A recolor before the first owned location does not move the campaign
    /// start.
    #[test]
    fn first_date_is_the_first_owner_change() {
        let index = TimelineIndex::from_entries(vec![
            (date("1337.1.1"), recolor(4)),
            (date("1337.4.1"), change(0, 0, 4)),
        ]);
        assert_eq!(index.first_date(), Some(date("1337.4.1")));
        assert!(index.history_changes().is_empty());
    }

    #[test]
    fn empty_index() {
        let index = TimelineIndex::from_entries(Vec::new());
        assert!(index.dates().is_empty());
        assert_eq!(index.first_date(), None);
        assert_eq!(index.position(date("1400.1.1")), 0);
        let owners = index.owners_at(3, date("1400.1.1"));
        assert!(owners.iter().all(|c| c.is_dummy()));
    }

    #[test]
    fn map_color_hex_is_argb() {
        // STC in the reference save: 0xffbfbf0d is rgb(191, 191, 13).
        assert_eq!(color_from_hex(0xffbfbf0d), Color([191, 191, 13]));
        assert_eq!(color_from_hex(0xffe8791e), Color([232, 121, 30]));
    }
}
