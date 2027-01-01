//! What the map and the page say of the land that a country has had.

use super::tables::day;
use super::*;
use crate::land::{AT_START, LandChange, LandEvent, LandHistory};
use crate::map_names::MapNameText;
use crate::presentation::{OwnedCountryName, Present};
use crate::tables::{LandCount, LandDay, LandTable, NONE, RECENT_YEARS};
use crate::timeline::Held;
use crate::view::{KeyCountry, LandKeyStep, MapKey};
use eu5save::models::RealCountryId;
use jomini::common::PdsDate;
use std::cmp::Reverse;

impl Eu5Workspace<'_> {
    /// The land of the location table that a country has had, by its id today. `None`
    /// for a save that does not date its owners.
    pub(super) fn land_history(&self, country: RealCountryId) -> Option<LandHistory> {
        let record = &self.timeline.record;
        let start = record.start()?;
        let country = country.country_id();
        let today = |held: &Held| Held {
            owner: held
                .owner
                .real_id()
                .map_or(held.owner, |id| self.id_today(id).country_id()),
            ..*held
        };
        let owners = self.table_rows().locations.iter().filter_map(|&idx| {
            let owners = record.of(idx);
            let has_had = owners.iter().any(|held| today(held).owner == country);
            has_had.then(|| (idx, owners.iter().map(today).collect()))
        });
        let countries = &self.gamestate.countries;
        let overlord_of = |id| self.overlord_of[countries.get(id)?];
        let country_idx = countries.get(country);
        let is_subject = |id| country_idx.is_some() && overlord_of(id) == country_idx;
        let end = self.save_date();
        Some(LandHistory::new(owners, country, is_subject, start, end))
    }

    /// How the land of the country in a row came and went. `None` for a save that does
    /// not date its owners, and for a row without a page.
    pub fn land_table(&self, country_row: u32) -> Option<LandTable> {
        let country = self.country_at_row(country_row)?;
        let country = self.gamestate.countries.index(country).id().real_id()?;
        let history = self.land_history(country)?;
        let row_of = |idx: LocationIdx| self.table_rows().location[idx];

        let mut changes: Vec<(u32, LocationIdx, LandEvent)> = Vec::new();
        for past in &history.land {
            for &LandChange { date, event } in &past.changes {
                if event != LandEvent::AtStart {
                    changes.push((date.map_or(NONE, day), past.location, event));
                }
            }
        }
        changes.sort_by_key(|&(day, ..)| day);
        let days = changes.chunk_by(|a, b| a.0 == b.0).map(|same| {
            let events = || same.iter().map(|&(.., event)| event);
            let is_gain = |event: &LandEvent| matches!(event, LandEvent::Gained { .. });
            let gained = events().filter(is_gain).count();
            LandDay {
                day: same[0].0,
                locations: same.iter().map(|&(_, idx, _)| row_of(idx)).collect(),
                gained: gained as u32,
                lost: (same.len() - gained) as u32,
                others: self
                    .count_others(events())
                    .into_iter()
                    .map(|(row, _, count)| (row, count))
                    .collect(),
            }
        });
        let counts = history.counts().map(|counts| {
            let counts = counts.into_iter().map(|(date, locations)| LandCount {
                day: day(date),
                locations,
            });
            counts.collect()
        });
        let recent = history.new_since(self.save_date().add_days(-365 * RECENT_YEARS));
        Some(LandTable {
            can_show: history.can_show(),
            days: days.collect(),
            counts,
            recent: recent.map(|land| land.into_iter().map(row_of).collect()),
        })
    }

    /// How many locations came from each other country or went to it, the most first:
    /// with its row, and its id or one of those that the save has no record of.
    fn count_others(&self, events: impl Iterator<Item = LandEvent>) -> Vec<(u32, CountryId, u32)> {
        let mut counts: FxHashMap<u32, (CountryId, u32)> = FxHashMap::default();
        for event in events {
            let (LandEvent::Gained { from: other } | LandEvent::Lost { to: other }) = event else {
                continue;
            };
            counts.entry(self.owner_row(other)).or_insert((other, 0)).1 += 1;
        }
        let counts = counts
            .into_iter()
            .map(|(row, (id, count))| (row, id, count));
        let mut counts: Vec<_> = counts.collect();
        counts.sort_by_key(|&(row, _, count)| (Reverse(count), row));
        counts
    }

    /// The name that a past or present owner has in the tables. `None` for land
    /// without an owner.
    pub(super) fn owner_name(&self, id: CountryId) -> Option<MapNameText> {
        id.real_id()?;
        if let Some(idx) = self.live_country_of(id) {
            return Some(MapNameText::Country(idx));
        }
        Some(match self.timeline.identities.dead(id) {
            Some(dead) => {
                MapNameText::DatedCountry(OwnedCountryName::new(dead.name, dead.tag, dead.flag))
            }
            None => MapNameText::Unknown,
        })
    }

    /// Whether the land of one realm can have both dark and light colors
    pub fn has_mixed_land(&self) -> bool {
        self.shown_land().is_some()
    }

    /// The land history that the map shows
    pub(super) fn shown_land(&self) -> Option<&LandHistory> {
        match &self.shown {
            PreparedMap::Land { history, .. } => Some(history),
            PreparedMap::Mode(_) => None,
        }
    }

    /// On the map of a country's land: what last happened to a location up to the date
    /// of the map, who has it since when, and the location, which for filled terrain is
    /// its donor. `None` where the country has had nothing yet.
    pub(super) fn land_at(&self, idx: LocationIdx) -> Option<(LocationIdx, &LandChange, &Held)> {
        let source = self.political_fill_source(idx);
        let past = self.shown_land()?.at(source)?;
        let (change, holder) = past.on(self.timeline_date())?;
        Some((source, change, holder))
    }

    /// Under a picture of the map: who the land came from and went to, up to its date
    pub(super) fn land_overlay_data<'a>(
        &self,
        history: &LandHistory,
    ) -> OverlayBodyConfigSource<'a> {
        const MAX_ROWS: usize = 10;
        let date = self.timeline_date();
        let changes = history.land.iter().flat_map(|past| &past.changes);
        let changes = changes.filter(|change| change.date.is_some_and(|day| day <= date));
        let (lost, gained): (Vec<_>, Vec<_>) = changes
            .map(|change| change.event)
            .partition(|event| matches!(event, LandEvent::Lost { .. }));
        let table = |title: &str, events: Vec<LandEvent>| {
            let others = self.count_others(events.into_iter());
            let rows = others.into_iter().take(MAX_ROWS).map(|(_, id, count)| {
                let unowned = || TableCellSource::Text("Unowned".to_string());
                vec![
                    self.owner_name(id)
                        .map_or_else(unowned, TableCellSource::Realm),
                    TableCellSource::Integer(count.into()),
                ]
            });
            OverlayTableSource {
                title: Some(title.to_string()),
                headers: ["Country", "Locations"].map(str::to_string).to_vec(),
                rows: rows.collect(),
            }
        };
        OverlayBodyConfigSource {
            left_table: table("Acquired from", gained),
            right_table: table("Lost to", lost),
            max_rows: Some(MAX_ROWS as u32),
        }
    }
}

impl Eu5Presenter<'_, '_> {
    /// The key of a map whose mode does not say what the colors stand for
    pub fn map_key(&self) -> Option<MapKey> {
        let history = self.workspace.shown_land()?;
        let id = history.country;
        let row = self.workspace.country_row(id);
        let country = match self.workspace.gamestate.countries.get(id).zip(row) {
            Some((country_idx, row)) => KeyCountry::Known {
                country: CountryRefSource { country_idx }.present(&self.ctx),
                row,
            },
            None => KeyCountry::Former {
                country: self.former_country(id)?,
            },
        };
        let steps = history.steps.iter().map(|step| LandKeyStep {
            year: step.from.year(),
            gained: step.gained,
            lost: step.lost,
        });
        Some(MapKey::Land {
            country,
            at_start: AT_START,
            steps: steps.collect(),
            has_lost: history.has_lost(),
        })
    }

    /// What a picture of the map is of
    pub fn overlay_title(&self) -> String {
        let land = self.workspace.shown_land();
        match land.and_then(|history| self.workspace.owner_name(history.country)) {
            Some(name) => format!("{}: territorial changes", name.present(&self.ctx)),
            None => self.workspace.get_map_mode().name().to_string(),
        }
    }
}
