use super::*;
use crate::ColorIdx;
use crate::map_names::{MapNameSource, MapNameText, MapNamesSource};
use crate::presentation::OwnedCountryName;
use pdx_map::{LocationBitset, MainBody, R16};
use std::cmp::Reverse;

/// Great powers up to this rank are named before the other realms.
const FIRST_GREAT_POWERS: i32 = 10;

impl<'bump> Eu5Workspace<'bump> {
    /// The names to set on the map, the most important first. A map of
    /// religions or markets names those. Other maps name the realms of the
    /// map date. A filter that is not empty limits the names to its land.
    pub(crate) fn map_names(&self, filter: &SelectionState) -> MapNamesSource {
        let names = match self.current_map_mode {
            MapMode::Religion => self.category_names(
                filter,
                |_, location| location.religion,
                MapNameText::Religion,
            ),
            MapMode::Markets => self.category_names(
                filter,
                |idx, location| {
                    if self.location_terrain(idx).is_water() {
                        return None;
                    }
                    let market = location.market?;
                    let center = self.gamestate.market_manager.get(market)?.center;
                    let center = self.gamestate.locations.get(center)?;
                    // A market is in scope by its center, as in the list of markets.
                    (filter.is_empty() || filter.contains(center)).then_some(center)
                },
                MapNameText::Market,
            ),
            _ => self.realm_names(filter),
        };
        // A name stands on the main body of its land, so that an enclave or
        // land overseas does not stretch it across land of another realm.
        // Land across a strait is of the body, as the name can cross it.
        let mut water = LocationBitset::new();
        for entry in self.gamestate.locations.iter() {
            if self.location_terrain(entry.idx()).is_water()
                && let Some(color) = self.center_at(entry.idx())
            {
                water.set(R16::from(color));
            }
        }
        let mut bodies = MainBody::new(&self.game_data.topology, water);
        let names = names
            .into_iter()
            .map(|(text, land)| {
                let land: Vec<_> = land.into_iter().map(R16::from).collect();
                let (locations, piece) = bodies.of(&land);
                let locations = locations.into_iter().map(ColorIdx::from).collect();
                MapNameSource {
                    text,
                    locations,
                    piece,
                }
            })
            .collect();
        MapNamesSource { names }
    }

    /// The categories of the land in scope, the largest first. A category
    /// that the filter only touches is named for that land only.
    fn category_names<K: Copy + Ord>(
        &self,
        filter: &SelectionState,
        category_of: impl Fn(LocationIdx, &eu5save::models::Location<'_>) -> Option<K>,
        text: impl Fn(K) -> MapNameText,
    ) -> Vec<(MapNameText, Vec<ColorIdx>)> {
        let mut groups = self.land_by(filter, category_of);
        // Locations come in order, so the first one breaks a tie the same way each time.
        groups.sort_by_key(|(_, locations)| (Reverse(locations.len()), locations[0]));
        groups
            .into_iter()
            .map(|(key, locations)| (text(key), locations))
            .collect()
    }

    /// The realms of the map date. The players come first, then the great
    /// powers, each by rank, then the realms with the most land. A past date
    /// has no ranks, because the save keeps only the ranks of the save date.
    fn realm_names(&self, filter: &SelectionState) -> Vec<(MapNameText, Vec<ColorIdx>)> {
        let on_save_date = self.is_timeline_live();
        let players: FnvHashSet<CountryIdx> = self.players().map(|player| player.country).collect();

        // With a filter, a realm is named for its land in the filter.
        let land = self.land_by(filter, |idx, _| self.places.locations[idx].country);
        let landed = self.landed_countries();
        let mut names: Vec<_> = land
            .into_iter()
            .filter_map(|(id, locations)| {
                let country = self.gamestate.countries.get(id);
                let player = country.is_some_and(|idx| players.contains(&idx));
                let current = country.filter(|_| on_save_date);
                let text = self.realm_name(landed[&id].0)?;
                let rank = current
                    .and_then(|idx| self.gamestate.countries.index(idx).data())
                    .map(|data| data.great_power_rank)
                    .filter(|&rank| rank > 0);
                let tier = match rank {
                    _ if player => (0, rank.unwrap_or(i32::MAX)),
                    Some(rank) if rank <= FIRST_GREAT_POWERS => (1, rank),
                    _ => (2, 0),
                };
                let order = (tier, Reverse(locations.len()), id);
                Some((order, (text, locations)))
            })
            .collect();
        names.sort_by_key(|(order, _)| *order);
        names.into_iter().map(|(_, name)| name).collect()
    }

    /// The name of an owner on the timeline date.
    pub(super) fn realm_name(&self, owner: CountryId) -> Option<MapNameText> {
        if self.is_timeline_live()
            && let Some(idx) = self.gamestate.countries.get(owner)
        {
            return Some(MapNameText::Country(idx));
        }
        let identity = self.country_identity_at_timeline_date(owner)?;
        let name = OwnedCountryName::new(identity.name, identity.tag, identity.flag);
        Some(MapNameText::DatedCountry(name))
    }

    /// The land in scope of each key, in the order of the locations.
    pub(super) fn land_by<K: Copy + Ord>(
        &self,
        selection: &SelectionState,
        key_of: impl Fn(LocationIdx, &eu5save::models::Location<'_>) -> Option<K>,
    ) -> Vec<(K, Vec<ColorIdx>)> {
        let mut land = Vec::new();
        for entry in self.gamestate.locations.iter() {
            let idx = entry.idx();
            // Terrain that the map paints in the color around it is of that
            // land, and selected with it.
            let source = self.fill_source(idx);
            if !selection.is_empty() && !selection.contains(source) {
                continue;
            }
            let location = self.gamestate.locations.index(source).location();
            if let (Some(key), Some(color)) = (key_of(source, location), self.center_at(idx)) {
                land.push((key, color));
            }
        }
        // A sort groups them in a fraction of the time that a map of lists takes.
        land.sort_by_key(|(key, _)| *key);
        land.chunk_by(|a, b| a.0 == b.0)
            .map(|group| (group[0].0, group.iter().map(|(_, color)| *color).collect()))
            .collect()
    }
}
