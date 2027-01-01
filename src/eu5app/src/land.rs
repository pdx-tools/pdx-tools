//! When the land of a country came and went, and its shades on the map.

use crate::color::Srgb;
use crate::timeline::Held;
use eu5save::Eu5Date;
use eu5save::models::{CountryId, LocationIdx};
use jomini::common::PdsDate;
use pdx_map::GpuColor;

const DAYS_PER_YEAR: i32 = 365;

/// What happened to a location. A country goes by its id today, and the dummy
/// country is for land without an owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LandEvent {
    /// The country had it when the record starts.
    AtStart,
    Gained {
        from: CountryId,
    },
    Lost {
        to: CountryId,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LandChange {
    /// `None` where the save has no day. For land that went to an owner that the
    /// history lacks, the latest that it can have been: when the next owner came.
    pub date: Option<Eu5Date>,
    pub event: LandEvent,
}

/// A location that the country had at any time
#[derive(Debug)]
pub(crate) struct PastLand {
    pub location: LocationIdx,
    /// When it came to the country's realm and left it, oldest first
    pub changes: Vec<LandChange>,
    /// Everyone who had it by their id today, also before the country, oldest first
    owners: Vec<Held>,
}

impl PastLand {
    fn change_on(&self, date: Eu5Date) -> Option<&LandChange> {
        self.changes.iter().rfind(|x| is_by(x.date, date))
    }

    fn holder_on(&self, date: Eu5Date) -> Option<&Held> {
        self.owners.iter().rfind(|x| is_by(x.date, date))
    }

    /// What happened to it last up to `date`, and who has had it since when
    pub fn on(&self, date: Eu5Date) -> Option<(&LandChange, &Held)> {
        Some((self.change_on(date)?, self.holder_on(date)?))
    }
}

/// An unknown day is up to no date.
fn is_by(day: Option<Eu5Date>, date: Eu5Date) -> bool {
    day.is_some_and(|day| day <= date)
}

/// What a country won and lost since the start. Land that a present subject took
/// over is still the country's: the save has no subjects of the past.
#[derive(Debug)]
pub(crate) struct LandHistory {
    /// The country by its id today
    pub country: CountryId,
    /// In the order of the locations
    pub land: Vec<PastLand>,
    /// Oldest first
    pub steps: Vec<LandStep>,
    /// The first and the last date of the record
    start: Eu5Date,
    end: Eu5Date,
}

/// Who truly had a location, from all its owners, oldest first. Whoever had it for a
/// day at most, such as in a revolt put down at once, never did. Nor did one that the
/// history lacks, if the land went back: nothing says that it was longer. One that
/// `hands_on` the land did have it.
fn holders(entries: &[Held], start: Eu5Date, hands_on: impl Fn(&Held, &Held) -> bool) -> Vec<Held> {
    let is_brief = |held: &Held, next: &Held| {
        let days = held.date.zip(next.date);
        days.is_some_and(|(from, to)| to <= from.add_days(1))
    };
    let mut all: Vec<Held> = Vec::with_capacity(entries.len());
    for entry in entries {
        match all.as_slice() {
            // The land went back, so its holder had it all along.
            [.., before, last] if before.owner == entry.owner && is_brief(last, entry) => {
                all.pop();
            }
            _ => all.push(*entry),
        }
    }
    let mut held: Vec<Held> = Vec::with_capacity(all.len());
    for (i, holder) in all.iter().enumerate() {
        let is_first = i == 0 && holder.date == Some(start);
        let next = all.get(i + 1);
        let stays = next.is_none_or(|next| !is_brief(holder, next) || hands_on(holder, next));
        if (is_first || !holder.day_known || stays)
            && held.last().is_none_or(|last| last.owner != holder.owner)
        {
            held.push(*holder);
        }
    }
    held
}

impl LandHistory {
    /// `owners` has the locations in their order, each with its owners by their id
    /// today, oldest first. The record goes from `start` to `end`.
    pub(crate) fn new(
        owners: impl Iterator<Item = (LocationIdx, Vec<Held>)>,
        country: CountryId,
        is_subject: impl Fn(CountryId) -> bool,
        start: Eu5Date,
        end: Eu5Date,
    ) -> Self {
        let mut land = Vec::new();
        for (location, entries) in owners {
            let owners = holders(&entries, start, |holder, next| {
                holder.owner == country && is_subject(next.owner)
            });
            let mut changes = Vec::new();
            let (mut has, mut ever_had) = (false, false);
            for (i, held) in owners.iter().enumerate() {
                ever_had |= held.owner == country;
                let is_in_realm = |owner| owner == country || (ever_had && is_subject(owner));
                let gained = is_in_realm(held.owner);
                let next = owners.get(i + 1);
                if !held.day_known && next.is_some_and(|next| is_in_realm(next.owner) != gained) {
                    // It came at an unknown time and was gone by `date`: only a loss by the
                    // realm to the next owner has a day.
                    has |= gained;
                    continue;
                }
                if gained == has {
                    continue;
                }
                has = gained;
                let event = match i.checked_sub(1).map(|before| owners[before].owner) {
                    _ if !gained => LandEvent::Lost { to: held.owner },
                    None if held.date == Some(start) => LandEvent::AtStart,
                    before => LandEvent::Gained {
                        from: before.unwrap_or_default(),
                    },
                };
                changes.push(LandChange {
                    date: held.date,
                    event,
                });
            }
            if ever_had {
                land.push(PastLand {
                    location,
                    changes,
                    owners,
                });
            }
        }
        Self {
            country,
            land,
            steps: steps(start, end),
            start,
            end,
        }
    }

    /// The map of a country's land needs some land, and a shade for all of it: no change
    /// without a day.
    pub fn can_show(&self) -> bool {
        let mut changes = self.land.iter().flat_map(|past| &past.changes);
        !self.land.is_empty() && changes.all(|change| change.date.is_some())
    }

    pub fn has_lost(&self) -> bool {
        let mut changes = self.land.iter().flat_map(|past| &past.changes);
        changes.any(|change| matches!(change.event, LandEvent::Lost { .. }))
    }

    pub fn at(&self, location: LocationIdx) -> Option<&PastLand> {
        let found = self
            .land
            .binary_search_by_key(&location, |past| past.location);
        found.ok().map(|i| &self.land[i])
    }

    /// The shade of a location by its last change up to `date`. None for land that the
    /// country did not have yet.
    pub fn color(&self, location: LocationIdx, date: Eu5Date) -> Option<GpuColor> {
        let change = self.at(location)?.change_on(date)?;
        let step = self.steps.iter().rfind(|x| Some(x.from) <= change.date)?;
        let Srgb([r, g, b]) = match change.event {
            LandEvent::AtStart => AT_START,
            LandEvent::Gained { .. } => step.gained,
            LandEvent::Lost { .. } => step.lost,
        };
        Some(GpuColor::from_rgb(r, g, b))
    }

    /// The land of the country itself today that someone else had on `date`, or when the
    /// record starts if that is later. None where the save leaves out a day of it.
    pub fn new_since(&self, date: Eu5Date) -> Option<Vec<LocationIdx>> {
        let date = date.max(self.start);
        let is_own = |held: Option<&Held>| held.is_some_and(|held| held.owner == self.country);
        let today = self.land.iter().filter(|past| is_own(past.owners.last()));
        let mut new = Vec::new();
        for past in today {
            if past.owners.iter().any(|held| held.date.is_none()) {
                return None;
            }
            if !is_own(past.holder_on(date)) {
                new.push(past.location);
            }
        }
        Some(new)
    }

    /// How many locations the country had itself, each year from the start and on the
    /// last day. None where a location came or went at an unknown time, which makes
    /// every year wrong.
    pub fn counts(&self) -> Option<Vec<(Eu5Date, u32)>> {
        let mut changes = Vec::new();
        for past in &self.land {
            let mut was_own = false;
            for held in &past.owners {
                let is_own = held.owner == self.country;
                if is_own != was_own {
                    changes.push((held.date?, if is_own { 1 } else { -1 }));
                }
                was_own = is_own;
            }
        }
        changes.sort_unstable();
        let years = (0..).map(|year| self.start.add_days(year * DAYS_PER_YEAR));
        let mut changes = changes.into_iter().peekable();
        let mut count = 0;
        let counts = years.take_while(|&date| date < self.end).chain([self.end]);
        let counts = counts.map(|date| {
            while let Some((_, by)) = changes.next_if(|&(change, _)| change <= date) {
                count += by;
            }
            (date, count as u32)
        });
        Some(counts.collect())
    }
}

/// The colors of land that changed hands in one step of round years
#[derive(Debug)]
pub(crate) struct LandStep {
    /// The first day of it
    pub from: Eu5Date,
    pub gained: Srgb,
    pub lost: Srgb,
}

/// The steps over the whole campaign: at most nine, so that the key has room for
/// them. A first or last one shorter than 0.3 of a step joins its neighbor.
fn steps(start: Eu5Date, end: Eu5Date) -> Vec<LandStep> {
    let (first, last) = (i32::from(start.year()), i32::from(end.year()));
    let mut years = Vec::new();
    for step in [5, 10, 20, 25, 50, 100, 200, 500] {
        let short = f64::from(step) * 0.3;
        let second = ((f64::from(first) + short) / f64::from(step)).ceil() as i32 * step;
        let later = (second..=last).step_by(step as usize);
        let later = later.filter(|&year| f64::from(last - year) >= short);
        years = [first].into_iter().chain(later).collect();
        if years.len() <= 9 {
            break;
        }
    }
    let parts = (years.len() - 1).max(1) as f64;
    let steps = years.into_iter().enumerate().map(|(i, year)| LandStep {
        // The record can start within a year.
        from: Eu5Date::from_ymd_opt(year as i16, 1, 1)
            .map_or(start, |day| day.start_of_day().max(start)),
        gained: shade_at(GAINED, i as f64 / parts),
        lost: shade_at(LOST, i as f64 / parts),
    });
    steps.collect()
}

/// Darker than any land that was gained: the country began with this.
pub(crate) const AT_START: Srgb = Srgb([12, 28, 82]);
/// The shades of land by when it last changed hands, from the oldest to the newest.
/// EU4 has the same in `landShades.ts`.
const GAINED: [[u8; 3]; 3] = [[29, 67, 173], [79, 151, 240], [185, 220, 255]];
const LOST: [[u8; 3]; 3] = [[156, 47, 8], [238, 132, 36], [255, 217, 138]];

/// The shade at a part of the length of `ramp`, from 0 to 1
fn shade_at(ramp: [[u8; 3]; 3], part: f64) -> Srgb {
    let at = part * 2.0;
    let i = at.floor().min(1.0);
    let (from, to) = (ramp[i as usize], ramp[i as usize + 1]);
    Srgb(std::array::from_fn(|c| {
        let (from, to) = (f64::from(from[c]), f64::from(to[c]));
        (from + (to - from) * (at - i)).round() as u8
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The owners of a location as `owner@day`, with `?` for a day that is not known and
    /// nothing for one that the save leaves out
    fn held(owners: &str, start: Eu5Date) -> Vec<Held> {
        let owners = owners.split(' ').map(|held| {
            let (owner, day) = held.split_once('@').unwrap();
            let days = day.trim_end_matches('?').parse().ok();
            Held {
                owner: CountryId::new(owner.parse().unwrap()),
                date: days.map(|days| start.add_days(days)),
                day_known: !day.ends_with('?'),
            }
        });
        owners.collect()
    }

    #[test]
    fn a_change_is_for_who_truly_had_the_land() {
        let start = Eu5Date::from_ymd_opt(1337, 4, 1).unwrap();
        // The land of country 1, whose subject is 2
        for (owners, expected) in [
            ("3@0 1@150", "150+3"),
            ("1@0 3@120 1@180", "0= 120-3 180+3"),
            ("3@0 1@", "?+3"),
            ("1@0 4@130 3@140", "0= 130-4"),
            ("3@0 1@20 4@160 1@170", "20+3 160-4 170+4"),
            // A subject has it for the country, but not land that was always its own.
            ("1@0 2@150", "0="),
            ("2@0", ""),
            // A day of rebels is none.
            ("1@0 4@160 1@161", "0="),
            ("3@0 1@150 4@151 1@152", "150+3"),
            ("1@0 2@130 4@160? 2@160", "0="),
            ("1@0 4@150? 2@150", "0="),
            // Nor is a day of the country, unless it is the first or it gave the land to a subject.
            ("3@0 1@140 4@140", ""),
            ("1@150 3@151", ""),
            ("1@0 3@0", "0= 0-3"),
            ("3@0 1@150 2@151", "150+3"),
            // It came at an unknown time, and was lost on the day.
            ("3@0 1@140? 4@140", "140-4"),
        ] {
            let history = LandHistory::new(
                [(LocationIdx::new(0), held(owners, start))].into_iter(),
                CountryId::new(1),
                |id| id == CountryId::new(2),
                start,
                start.add_days(200),
            );
            let changes = history.land.iter().flat_map(|past| &past.changes);
            let changes: Vec<_> = changes
                .map(|LandChange { date, event }| {
                    let day = date.map_or("?".into(), |date| start.days_until(&date).to_string());
                    match event {
                        LandEvent::AtStart => format!("{day}="),
                        LandEvent::Gained { from } => format!("{day}+{}", from.value()),
                        LandEvent::Lost { to } => format!("{day}-{}", to.value()),
                    }
                })
                .collect();
            assert_eq!(changes.join(" "), expected, "{owners}");
        }
    }
}
