//! What the reader selected, kept as it was asked for.
//!
//! A [`Filter`] is an ordered list of parts, each a subject to include or to
//! exclude, such as "France, Lübeck market −Paris". At a location, the last
//! part that covers it decides. The land of a filter follows from its parts
//! and from the [`Place`]s of a date, so it is never part of the filter.

use crate::presentation::{UiCountryId, is_generated_tag};
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{LocationIdx, LocationIndexedVec, MarketId, RealCountryId};
use serde::{Deserialize, Serialize};
use std::cell::Cell;

/// What a part of a filter is about
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum FilterSubject {
    /// All land, also what nobody owns
    World,
    /// The countries that people play, without their subjects
    Players,
    /// A country by the id that it has today, with the land of the ids it had
    /// before. A country that is gone has its last id.
    Country(RealCountryId),
    Market(MarketId),
    Location(LocationIdx),
}

/// A country by its id, which it keeps when it changes its tag, and by its tag,
/// which it keeps when it comes back with another id
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LastingCountry {
    pub id: UiCountryId,
    pub tag: String,
}

/// A subject by what stays the same from one save of a campaign to the next
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LastingSubject {
    World,
    Players,
    Country(LastingCountry),
    /// The id of the location at the center of the market
    Market {
        center: u32,
    },
    /// The index of the location, because the map does not change
    Location {
        idx: u32,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum FilterPart<S> {
    Include(S),
    Exclude(S),
}

impl<S> FilterPart<S> {
    pub fn subject(&self) -> &S {
        match self {
            Self::Include(subject) | Self::Exclude(subject) => subject,
        }
    }

    pub fn is_include(&self) -> bool {
        matches!(self, Self::Include(_))
    }

    /// The same part of another kind of subject, if `f` finds that
    pub(crate) fn and_then<T>(self, f: impl FnOnce(S) -> Option<T>) -> Option<FilterPart<T>> {
        Some(match self {
            Self::Include(subject) => FilterPart::Include(f(subject)?),
            Self::Exclude(subject) => FilterPart::Exclude(f(subject)?),
        })
    }
}

/// A filter for another save of the campaign
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LastingFilter(pub Vec<FilterPart<LastingSubject>>);

/// How a change uses its subjects: in place of the filter, added to it, or
/// taken out of it
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum SelectionOp {
    Replace,
    Add,
    Remove,
}

/// The parts of a filter in the order they were asked for, each subject once.
/// Without parts it is no filter.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Filter {
    parts: Vec<FilterPart<FilterSubject>>,
}

impl Filter {
    /// The parts as they come, on whatever date: the last one of each subject,
    /// from the first include on. All of the world is no filter.
    pub(crate) fn new(mut parts: Vec<FilterPart<FilterSubject>>) -> Self {
        let mut later = SubjectMap::default();
        parts.reverse();
        parts.retain(|part| later.insert(*part.subject(), ()).is_none());
        parts.reverse();
        let first = parts.iter().position(FilterPart::is_include);
        parts.drain(..first.unwrap_or(parts.len()));
        if parts.contains(&FilterPart::Include(FilterSubject::World))
            && parts.iter().all(FilterPart::is_include)
        {
            parts.clear();
        }
        Self { parts }
    }

    pub fn parts(&self) -> &[FilterPart<FilterSubject>] {
        &self.parts
    }

    pub fn is_empty(&self) -> bool {
        self.parts.is_empty()
    }

    pub fn is_players(&self) -> bool {
        self.parts == [FilterPart::Include(FilterSubject::Players)]
    }

    /// A subject that changes nothing leaves the filter as it is. Any other takes
    /// the place of the earlier parts inside it, and is a part itself only if it
    /// then still changes something: Paris, put back in France, does not.
    pub(crate) fn change(&mut self, op: SelectionOp, subjects: Vec<FilterSubject>, on: &Places) {
        let mut parts = std::mem::take(&mut self.parts);
        match op {
            SelectionOp::Replace => parts.clear(),
            // Without a filter, all land shows, and the change takes from that.
            SelectionOp::Remove if parts.is_empty() => {
                parts.push(FilterPart::Include(FilterSubject::World));
            }
            SelectionOp::Remove | SelectionOp::Add => {}
        }
        let part = match op {
            SelectionOp::Remove => FilterPart::Exclude,
            SelectionOp::Replace | SelectionOp::Add => FilterPart::Include,
        };
        let changes: Vec<_> = subjects.into_iter().map(part).collect();
        let changes = with_effect(&parts, changes, on);
        let mut wider = SubjectMap::default();
        for change in &changes {
            wider.insert(*change.subject(), ());
        }
        parts.retain(|part| wider.at(&on.of(*part.subject())).next().is_none());
        let changes = with_effect(&parts, changes, on);
        parts.extend(changes);
        *self = Self::new(parts);
    }

    /// Take a part out, as if it was never asked for, with the exclusions that
    /// took from it alone. To take the land of a subject out is a
    /// [`SelectionOp::Remove`].
    pub(crate) fn drop_part(&mut self, subject: FilterSubject, on: &Places) {
        let mut parts = std::mem::take(&mut self.parts);
        let before = effective_exclusions(&parts, on);
        parts.retain(|part| *part.subject() != subject);
        let after = effective_exclusions(&parts, on);
        parts.retain(|part| !before.contains(part.subject()) || after.contains(part.subject()));
        *self = Self::new(parts);
    }

    pub(crate) fn resolve(self, on: &Places) -> ResolvedFilter {
        let decider = Decider::new(&self.parts);
        let inside = on.locations.iter().filter(|place| decider.includes(place));
        ResolvedFilter {
            land: inside.filter_map(|place| place.location).collect(),
            decider,
            filter: self,
        }
    }
}

/// Those of `changes` that each decide otherwise about a place than `parts` do
fn with_effect(
    parts: &[FilterPart<FilterSubject>],
    mut changes: Vec<FilterPart<FilterSubject>>,
    on: &Places,
) -> Vec<FilterPart<FilterSubject>> {
    let before = Decider::new(parts);
    let mut has_effect = SubjectMap::default();
    for change in &changes {
        has_effect.insert(*change.subject(), (change.is_include(), Cell::new(false)));
    }
    for place in on.land_with(&changes) {
        let includes = before.includes(&place);
        for (is_include, effect) in has_effect.at(&place) {
            effect.set(effect.get() || *is_include != includes);
        }
    }
    changes.retain(|change| {
        let effect = has_effect.get(*change.subject());
        effect.is_some_and(|(_, effect)| effect.get())
    });
    changes
}

/// The exclusions that take from an earlier include on this date
fn effective_exclusions(
    parts: &[FilterPart<FilterSubject>],
    on: &Places,
) -> FxHashSet<FilterSubject> {
    let Decider(positions) = Decider::new(parts);
    let mut exclusions = FxHashSet::default();
    for place in on.land_with(parts) {
        let includes = positions.at(&place).filter(|(_, is_include)| *is_include);
        if let Some(first) = includes.map(|(at, _)| *at).min() {
            let later = positions.at(&place);
            let later = later.filter(|(at, is_include)| !is_include && *at > first);
            exclusions.extend(later.map(|(at, _)| *parts[*at].subject()));
        }
    }
    exclusions
}

/// What the subjects of a filter have to do with one location on a date
#[derive(Debug, Clone, Copy)]
pub(crate) struct Place {
    /// `None` for a place that stands for a whole subject, see [`Places::of`]
    pub location: Option<LocationIdx>,
    pub country: Option<RealCountryId>,
    pub is_played: bool,
    pub market: Option<MarketId>,
    /// Neither sea nor wasteland
    pub is_land: bool,
}

/// All locations on a date
#[derive(Debug)]
pub(crate) struct Places {
    pub locations: LocationIndexedVec<Place>,
    pub players: FxHashSet<RealCountryId>,
}

impl Place {
    /// The sea that is in no market
    pub(crate) const NOWHERE: Self = Self {
        location: None,
        country: None,
        is_played: false,
        market: None,
        is_land: false,
    };
}

impl Places {
    /// The place of a subject itself, which each wider subject covers. Thus, a
    /// filter can have a country without land, and a country stays a part of it
    /// when all of its land is in a market that is another.
    pub(crate) fn of(&self, subject: FilterSubject) -> Place {
        let mut place = Place {
            is_land: true,
            ..Place::NOWHERE
        };
        match subject {
            FilterSubject::World => {}
            FilterSubject::Players => place.is_played = true,
            FilterSubject::Country(id) => {
                place.country = Some(id);
                place.is_played = self.players.contains(&id);
            }
            FilterSubject::Market(id) => place.market = Some(id),
            FilterSubject::Location(idx) => return self.locations[idx],
        }
        place
    }

    /// Whether a subject has land of its own on this date, in the filter or not
    pub(crate) fn has_land(&self, subject: FilterSubject) -> bool {
        let mut only = SubjectMap::default();
        only.insert(subject, ());
        let mut land = self.land_with(&[]);
        land.any(|place| only.at(&place).next().is_some())
    }

    /// The land, and the places of the subjects of these parts themselves. The
    /// sea of a market is not in it, because nobody can take that out of the
    /// market.
    fn land_with(&self, parts: &[FilterPart<FilterSubject>]) -> impl Iterator<Item = Place> {
        let own = parts.iter().map(|part| self.of(*part.subject()));
        let places = self.locations.iter().copied().chain(own);
        places.filter(|place| place.is_land)
    }
}

/// Values by subject. A filter rarely has more than one or two kinds of parts, and
/// a kind that it does not have costs nothing to look up.
#[derive(Debug, Clone)]
struct SubjectMap<V> {
    world: Option<V>,
    players: Option<V>,
    countries: FxHashMap<RealCountryId, V>,
    markets: FxHashMap<MarketId, V>,
    locations: FxHashMap<LocationIdx, V>,
}

impl<V> Default for SubjectMap<V> {
    fn default() -> Self {
        Self {
            world: None,
            players: None,
            countries: FxHashMap::default(),
            markets: FxHashMap::default(),
            locations: FxHashMap::default(),
        }
    }
}

impl<V> SubjectMap<V> {
    /// Returns the value that the subject had.
    fn insert(&mut self, subject: FilterSubject, value: V) -> Option<V> {
        match subject {
            FilterSubject::World => self.world.replace(value),
            FilterSubject::Players => self.players.replace(value),
            FilterSubject::Country(id) => self.countries.insert(id, value),
            FilterSubject::Market(id) => self.markets.insert(id, value),
            FilterSubject::Location(idx) => self.locations.insert(idx, value),
        }
    }

    fn get(&self, subject: FilterSubject) -> Option<&V> {
        match subject {
            FilterSubject::World => self.world.as_ref(),
            FilterSubject::Players => self.players.as_ref(),
            FilterSubject::Country(id) => self.countries.get(&id),
            FilterSubject::Market(id) => self.markets.get(&id),
            FilterSubject::Location(idx) => self.locations.get(&idx),
        }
    }

    /// The values of the subjects that cover a place
    fn at(&self, place: &Place) -> impl Iterator<Item = &V> {
        let country = place.country.and_then(|id| self.countries.get(&id));
        let market = place.market.and_then(|id| self.markets.get(&id));
        let location = place.location.and_then(|idx| self.locations.get(&idx));
        let world = self.world.as_ref().filter(|_| place.is_land);
        let players = self.players.as_ref().filter(|_| place.is_played);
        let values = [world, players, country, market, location];
        values.into_iter().flatten()
    }
}

/// The position of each part of a filter, and whether it includes
#[derive(Debug, Default)]
struct Decider(SubjectMap<(usize, bool)>);

impl Decider {
    fn new(parts: &[FilterPart<FilterSubject>]) -> Self {
        let mut positions = SubjectMap::default();
        for (at, part) in parts.iter().enumerate() {
            positions.insert(*part.subject(), (at, part.is_include()));
        }
        Self(positions)
    }

    /// The last part that covers a place, and whether it includes. A later part
    /// is greater.
    fn last(&self, place: &Place) -> Option<(usize, bool)> {
        self.0.at(place).max().copied()
    }

    fn includes(&self, place: &Place) -> bool {
        self.last(place).is_some_and(|(_, is_include)| is_include)
    }
}

/// A filter, and the land that it has on a date
#[derive(Debug, Default)]
pub(crate) struct ResolvedFilter {
    pub filter: Filter,
    pub land: FxHashSet<LocationIdx>,
    decider: Decider,
}

impl ResolvedFilter {
    /// Whether the filter has this place, which can be of another date
    pub(crate) fn includes(&self, place: &Place) -> bool {
        self.decider.includes(place)
    }

    /// Whether the filter has a location that is one place in the save and
    /// another on the map. The last part that covers either decides.
    pub(crate) fn includes_either(&self, saved: &Place, shown: &Place) -> bool {
        let last = self.decider.last(saved).max(self.decider.last(shown));
        last.is_some_and(|(_, is_include)| is_include)
    }

    /// Decide again about a location that changed hands. Returns whether it is,
    /// or was, in the filter, or is out of it by another part than before. That
    /// part can matter to [`Self::includes_either`].
    pub(crate) fn step(&mut self, idx: LocationIdx, from: &Place, to: &Place) -> bool {
        if self.includes(to) {
            self.land.insert(idx);
            true
        } else {
            self.land.remove(&idx) || self.decider.last(from) != self.decider.last(to)
        }
    }
}

/// The country of an earlier save among those of this one, each with its id, its
/// tag and whether it has land. A country keeps its id when it changes its tag.
/// When a country dies, another can take its tag. Thus, one with land goes first.
/// The game gives a generated tag such as `AAA26` again to unrelated countries.
pub(crate) fn find_lasting<'a, C>(
    countries: impl Iterator<Item = (C, UiCountryId, &'a str, bool)>,
    id: UiCountryId,
    tag: &str,
) -> Option<C> {
    let ranked = countries.filter_map(|(country, its_id, its_tag, has_land)| {
        let is_match = its_id == id || (its_tag == tag && !is_generated_tag(tag));
        is_match.then_some(((!has_land, its_id != id), country))
    });
    let (_, country) = ranked.min_by_key(|(rank, _)| *rank)?;
    Some(country)
}

#[cfg(test)]
mod tests {
    use super::FilterSubject::{Country, Location, Market, Players, World};
    use super::SelectionOp::{Add, Remove, Replace};
    use super::*;
    use eu5save::models::CountryId;

    fn country(id: u32) -> FilterSubject {
        Country(CountryId::new(id).real_id().unwrap())
    }

    fn market() -> FilterSubject {
        Market(MarketId::new(1))
    }

    fn location(idx: u32) -> FilterSubject {
        Location(LocationIdx::new(idx))
    }

    /// Reims and Paris are French, and England, which is played, has London. The
    /// market has Paris, and a location that nobody owns.
    fn places() -> Places {
        let owned = [(1, false), (1, true), (2, false), (0, true)];
        let mut places = Places {
            locations: LocationIndexedVec::filled(4, Place::NOWHERE),
            players: FxHashSet::from_iter(CountryId::new(2).real_id()),
        };
        for (idx, (owner, is_in_market)) in (0..).map(LocationIdx::new).zip(owned) {
            places.locations[idx] = Place {
                location: Some(idx),
                country: CountryId::new(owner).real_id().filter(|_| owner > 0),
                is_played: owner == 2,
                market: is_in_market.then_some(MarketId::new(1)),
                is_land: true,
            };
        }
        places
    }

    fn after(steps: &[(SelectionOp, &[FilterSubject])], places: &Places) -> Filter {
        let mut filter = Filter::default();
        for (op, subjects) in steps {
            filter.change(*op, subjects.to_vec(), places);
        }
        filter
    }

    #[test]
    fn a_filter_keeps_the_parts_that_have_an_effect() {
        let [france, england] = [1, 2].map(country);
        let [reims, paris, london] = [0, 1, 2].map(location);
        let lubeck = market();
        use FilterPart::{Exclude as No, Include as Yes};
        type Case<'a> = (
            &'a [(SelectionOp, &'a [FilterSubject])],
            &'a [FilterPart<FilterSubject>],
            &'a [u32],
        );
        let cases: &[Case] = &[
            // The last part that covers a location decides
            (
                &[(Add, &[france]), (Remove, &[lubeck]), (Add, &[paris])],
                &[Yes(france), No(lubeck), Yes(paris)],
                &[0, 1],
            ),
            (
                &[(Remove, &[france]), (Add, &[paris])],
                &[Yes(World), No(france), Yes(paris)],
                &[1, 2, 3],
            ),
            (
                &[(Add, &[france]), (Remove, &[paris]), (Add, &[france])],
                &[Yes(france)],
                &[0, 1],
            ),
            (
                &[(Add, &[france]), (Remove, &[paris]), (Add, &[paris])],
                &[Yes(france)],
                &[0, 1],
            ),
            // A broader part has what is in it, but not a market a country
            (
                &[(Add, &[reims]), (Add, &[france])],
                &[Yes(france)],
                &[0, 1],
            ),
            (
                &[(Add, &[england]), (Add, &[Players])],
                &[Yes(Players)],
                &[2],
            ),
            (
                &[(Add, &[france]), (Add, &[lubeck])],
                &[Yes(france), Yes(lubeck)],
                &[0, 1, 3],
            ),
            // A country without land is a part too
            (
                &[(Add, &[france]), (Add, &[country(3)])],
                &[Yes(france), Yes(country(3))],
                &[0, 1],
            ),
            // An exclusion outlasts a change of other land, and goes with its include
            (
                &[(Add, &[france]), (Remove, &[paris]), (Add, &[london])],
                &[Yes(france), No(paris), Yes(london)],
                &[0, 2],
            ),
            (
                &[(Add, &[france]), (Remove, &[paris]), (Remove, &[france])],
                &[],
                &[],
            ),
            (
                &[(Add, &[france]), (Remove, &[london])],
                &[Yes(france)],
                &[0, 1],
            ),
            (
                &[(Add, &[france]), (Replace, &[england])],
                &[Yes(england)],
                &[2],
            ),
            // Without a filter, a removal is from the world, which is no filter alone
            (&[(Remove, &[france]), (Add, &[france])], &[], &[]),
        ];
        for (steps, parts, land) in cases {
            let resolved = after(steps, &places()).resolve(&places());
            assert_eq!(resolved.filter.parts(), *parts, "{steps:?}");
            // The world alone is no filter, so it has no land of its own.
            let land = land.iter().copied().map(LocationIdx::new).collect();
            assert_eq!(resolved.land, land, "{steps:?}");
        }
    }

    #[test]
    fn a_part_that_is_dropped_leaves_the_others() {
        let (france, lubeck, paris) = (country(1), market(), location(1));
        let places = places();
        let mut filter = after(&[(Add, &[france, lubeck]), (Remove, &[paris])], &places);
        filter.drop_part(france, &places);
        assert_eq!(
            filter.parts(),
            [FilterPart::Include(lubeck), FilterPart::Exclude(paris)]
        );
        let mut filter = after(
            &[(Add, &[location(2), france]), (Remove, &[paris])],
            &places,
        );
        filter.drop_part(france, &places);
        assert_eq!(filter.parts(), [FilterPart::Include(location(2))]);
    }

    #[test]
    fn a_filter_outlasts_the_borders_of_its_date() {
        // Paris is English for a time, so its exclusion does nothing there.
        let [reims, paris, london] = [0, 1, 2].map(LocationIdx::new);
        let mut places = places();
        let filter = after(&[(Add, &[country(1)]), (Remove, &[location(1)])], &places);
        places.locations[paris].country = places.locations[london].country;
        let mut added = filter.clone();
        added.change(Remove, vec![country(2)], &places);
        assert_eq!(added, filter, "England was not in it");
        added.change(Add, vec![location(2)], &places);
        assert_eq!(added.parts()[..2], *filter.parts());
        // Reims turns English too, and leaves France.
        let mut resolved = added.resolve(&places);
        let from = places.locations[reims];
        places.locations[reims].country = places.locations[london].country;
        assert!(!resolved.step(paris, &places.locations[paris], &places.locations[paris]));
        assert!(resolved.step(reims, &from, &places.locations[reims]));
        assert_eq!(resolved.land, FxHashSet::from_iter([london]));
    }

    #[test]
    fn a_country_is_found_in_the_next_save() {
        // YMT became NTC and kept its id, and POR came back with another.
        let countries = |has_land| {
            let landed = [
                ("NTC", 611, true),
                ("AAA26", 1259, false),
                ("POR", 5000, has_land),
            ];
            landed
                .into_iter()
                .map(|(tag, id, has_land)| (tag, CountryId::new(id).into(), tag, has_land))
        };
        let find =
            |has_land, id, tag| find_lasting(countries(has_land), CountryId::new(id).into(), tag);
        assert_eq!(find(true, 611, "YMT"), Some("NTC"));
        assert_eq!(find(true, 611, "POR"), Some("NTC"), "both have land");
        assert_eq!(find(true, 1259, "POR"), Some("POR"), "the one with land");
        assert_eq!(find(false, 1259, "POR"), Some("AAA26"), "neither has land");
        assert_eq!(find(true, 7, "POR"), Some("POR"));
        assert_eq!(find(true, 7, "YMT"), None);
        assert_eq!(find(true, 7, "AAA26"), None, "a generated tag says nothing");
    }
}
