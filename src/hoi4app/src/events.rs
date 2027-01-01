use crate::GameDate;
use crate::war::{Pair, sorted};
use crate::world::{CountryIdx, Side, World};
use jomini::common::Date;
use serde::Serialize;
use std::cmp::Reverse;
use std::collections::BTreeMap;

/// Majors that join this soon after the first member of any faction were in
/// one from the start.
const FOUNDING_DAYS: i32 = 31;
/// An event of this place or a later one shows only among all.
const MAIN: usize = 6;

/// One of the dates that the save keeps: a war that still runs, a
/// capitulation that holds, or a major that joined its faction
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub date: GameDate,
    pub what: EventKind,
    /// Whether it is one of the first that a short list has
    pub is_main: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EventKind {
    /// The two that lost most men of those whose war began on this day
    War {
        /// The row of the war
        war: u32,
        /// The rows of the countries
        countries: [u32; 2],
    },
    /// Another country still holds its first capital
    Capitulated { country: u32 },
    Joined {
        country: u32,
        /// The name of the faction
        faction: String,
    },
}

impl World {
    /// Oldest first
    pub(crate) fn events(&self) -> Vec<Event> {
        let mut kinds = [self.war_starts(), self.capitulations(), self.joins()].map(Vec::into_iter);
        let mut events = Vec::new();
        // A short list has some of each kind.
        for counts in [[3, 2, 1], [2, 1, 1]] {
            for (kind, count) in kinds.iter_mut().zip(counts) {
                events.extend(kind.take(count));
            }
        }
        let mut events: Vec<_> = (events.into_iter().enumerate())
            .map(|(i, (date, what))| (date, what, i < MAIN))
            .collect();
        events.sort_by_key(|&(date, ..)| date);
        let events = events.into_iter().map(|(date, what, is_main)| Event {
            date: date.into(),
            what,
            is_main,
        });
        events.collect()
    }

    /// By the men lost since
    fn war_starts(&self) -> Vec<(Date, EventKind)> {
        let mut starts: BTreeMap<(Date, [Side; 2]), Vec<_>> = BTreeMap::new();
        for pair in &self.pairs {
            let sides = sorted(pair.countries.map(|x| self.country(x).side));
            starts.entry((pair.start, sides)).or_default().push(pair);
        }
        let mut starts: Vec<_> = (starts.into_iter())
            .filter_map(|((date, sides), pairs)| {
                let war = self.wars.iter().position(|x| x.has(sides))?;
                let lost = |x: &Pair| x.lost[0] + x.lost[1];
                let all: u32 = pairs.iter().map(|x| lost(x)).sum();
                let main = pairs.into_iter().max_by_key(|x| lost(x))?;
                let what = EventKind::War {
                    war: war as u32,
                    countries: main.countries.map(CountryIdx::row),
                };
                Some((all, date, what))
            })
            .collect();
        starts.sort_by_key(|&(lost, ..)| Reverse(lost));
        starts.into_iter().map(|(_, date, x)| (date, x)).collect()
    }

    /// By the factories in the states that the country still owns
    fn capitulations(&self) -> Vec<(Date, EventKind)> {
        let mut fallen: Vec<_> = (self.countries())
            .filter_map(|(idx, x)| Some((x.owned_factories, x.capitulated?, idx)))
            .collect();
        fallen.sort_by_key(|&(factories, ..)| Reverse(factories));
        let fallen = fallen.into_iter().map(|(_, date, country)| {
            let country = country.row();
            (date, EventKind::Capitulated { country })
        });
        fallen.collect()
    }

    /// By the factories that the major holds
    fn joins(&self) -> Vec<(Date, EventKind)> {
        let Some(first) = self.countries.iter().filter_map(|x| x.joined).min() else {
            return Vec::new();
        };
        let mut joined: Vec<_> = (self.countries())
            .filter(|(_, x)| x.is_major)
            .filter_map(|(idx, x)| Some((x.held.total(), x.joined?, idx, x.faction?)))
            .filter(|&(_, date, ..)| first.days_until(&date) > FOUNDING_DAYS)
            .collect();
        joined.sort_by_key(|&(factories, ..)| Reverse(factories));
        let joined = joined.into_iter().map(|(_, date, country, faction)| {
            let what = EventKind::Joined {
                country: country.row(),
                faction: self.side_ref(Side::Faction(faction)).name,
            };
            (date, what)
        });
        joined.collect()
    }
}
