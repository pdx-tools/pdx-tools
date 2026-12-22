use super::*;
use crate::ColorIdx;
use crate::map_names::{MapNameSource, MapNameText, MapNamesSource};
use crate::presentation::OwnedCountryName;
use crate::selection::SelectionPreset;
use pdx_map::{LocationBitset, R16, R16SecondaryMap, TopologyIndex};
use std::cmp::Reverse;

/// Great powers up to this rank are named before the other realms.
const FIRST_GREAT_POWERS: i32 = 10;

impl<'bump> Eu5Workspace<'bump> {
    /// The names to set on the map, the most important first. A map of
    /// religions or markets names those. Other maps name the realms of the
    /// map date. A selection that is not empty limits the names to its land.
    pub(crate) fn map_names(&self, selection: &SelectionState) -> MapNamesSource {
        let names = match self.current_map_mode {
            MapMode::Religion => self.category_names(
                selection,
                |_, location| location.religion,
                MapNameText::Religion,
            ),
            MapMode::Markets => self.category_names(
                selection,
                |idx, location| {
                    if self.location_terrain(idx).is_water() {
                        return None;
                    }
                    let market = location.market?;
                    let center = self.gamestate.market_manager.get(market)?.center;
                    let center = self.gamestate.locations.get(center)?;
                    // A market is in scope by its center, as in the list of markets.
                    (selection.is_empty() || selection.contains(center)).then_some(center)
                },
                MapNameText::Market,
            ),
            _ => self.realm_names(selection),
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
                let (locations, piece) = bodies.of(&land);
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
    /// that the selection only touches is named for that land only.
    fn category_names<K: Copy + Ord>(
        &self,
        selection: &SelectionState,
        category_of: impl Fn(LocationIdx, &eu5save::models::Location<'_>) -> Option<K>,
        text: impl Fn(K) -> MapNameText,
    ) -> Vec<(MapNameText, Vec<ColorIdx>)> {
        let mut groups = self.land_by(selection, category_of);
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
    fn realm_names(&self, selection: &SelectionState) -> Vec<(MapNameText, Vec<ColorIdx>)> {
        let on_save_date = self.is_timeline_live();
        let players: FnvHashSet<CountryIdx> = self.players().map(|player| player.country).collect();
        let players_only = selection.preset() == Some(SelectionPreset::Players);

        // With a selection, a realm is named for its land in the selection.
        let land = self.land_by(selection, |idx, _| {
            let owner = self.owner_at_timeline_date(idx);
            (!owner.is_dummy()).then_some(owner)
        });
        let mut names: Vec<_> = land
            .into_iter()
            .filter_map(|(owner, locations)| {
                let country = self.live_country_of(owner);
                let player = country.is_some_and(|idx| players.contains(&idx));
                // The preset also selects the subjects of the players.
                if players_only && !player {
                    return None;
                }

                let current = country.filter(|_| on_save_date);
                let text = match current {
                    Some(idx) => MapNameText::Country(idx),
                    None => {
                        let identity = self.country_identity_at_timeline_date(owner)?;
                        MapNameText::DatedCountry(OwnedCountryName::new(
                            identity.name,
                            identity.tag,
                            identity.flag,
                        ))
                    }
                };
                let rank = current
                    .and_then(|idx| self.gamestate.countries.index(idx).data())
                    .map(|data| data.great_power_rank)
                    .filter(|&rank| rank > 0);
                let tier = match rank {
                    _ if player => (0, rank.unwrap_or(i32::MAX)),
                    Some(rank) if rank <= FIRST_GREAT_POWERS => (1, rank),
                    _ => (2, 0),
                };
                let order = (tier, Reverse(locations.len()), owner.value());
                Some((order, (text, locations)))
            })
            .collect();
        names.sort_by_key(|(order, _)| *order);
        names.into_iter().map(|(_, name)| name).collect()
    }

    /// The land in scope of each key, in the order of the locations.
    fn land_by<K: Copy + Ord>(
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

/// Finds the largest piece of a list of land, and the pieces that a strait
/// of one water location joins to it.
struct MainBody<'a> {
    topology: &'a TopologyIndex,
    /// Whether a location is sea or lake
    water: LocationBitset,
    /// The number of the list that a location is in
    member: R16SecondaryMap<u32>,
    /// The number of the list in which a location was reached
    reached: R16SecondaryMap<u32>,
    /// The number of the list in which a water location was crossed
    crossed: R16SecondaryMap<u32>,
    list: u32,
}

impl<'a> MainBody<'a> {
    fn new(topology: &'a TopologyIndex, water: LocationBitset) -> Self {
        let lists = || R16SecondaryMap::new(vec![0; topology.len()]);
        Self {
            topology,
            water,
            member: lists(),
            reached: lists(),
            crossed: lists(),
            list: 0,
        }
    }

    /// The largest piece of `land`, then the land that straits join to it,
    /// each in the order of the color ids, and the size of the piece.
    fn of(&mut self, land: &[ColorIdx]) -> (Vec<ColorIdx>, usize) {
        let mut piece: Vec<R16> = Vec::new();
        for start in self.mark(land) {
            if self.reached[start] != self.list {
                let found = self.flood(start, false);
                if found.len() > piece.len() {
                    piece = found;
                }
            }
        }
        piece.sort_unstable();
        let Some(&start) = piece.first() else {
            return (Vec::new(), 0);
        };
        // A new list, so that the search across straits goes over the piece again.
        self.mark(land);
        let mut across = self.flood(start, true);
        across.retain(|id| piece.binary_search(id).is_err());
        across.sort_unstable();
        let count = piece.len();
        piece.extend(across);
        (piece.into_iter().map(ColorIdx::from).collect(), count)
    }

    /// Start a new list of land, and give its locations on the map.
    fn mark(&mut self, land: &[ColorIdx]) -> Vec<R16> {
        self.list += 1;
        let len = self.member.len();
        let ids: Vec<R16> = land
            .iter()
            .map(|&id| R16::from(id))
            .filter(|id| usize::from(id.value()) < len)
            .collect();
        for &id in &ids {
            self.member[id] = self.list;
        }
        ids
    }

    /// The land of the list that touches `start`, and with `straits`, the
    /// land that straits join to it.
    fn flood(&mut self, start: R16, straits: bool) -> Vec<R16> {
        let (topology, list) = (self.topology, self.list);
        self.reached[start] = list;
        let mut found = vec![start];
        let mut stack = vec![start];
        while let Some(at) = stack.pop() {
            for &next in topology.neighbors_of(at) {
                if straits && self.water.contains(next) && self.crossed[next] != list {
                    self.crossed[next] = list;
                    // The land across the strait, which the search goes on from.
                    for &shore in topology.neighbors_of(next) {
                        if self.member[shore] == list && self.reached[shore] != list {
                            self.reached[shore] = list;
                            found.push(shore);
                            stack.push(shore);
                        }
                    }
                } else if self.member[next] == list && self.reached[next] != list {
                    self.reached[next] = list;
                    found.push(next);
                    stack.push(next);
                }
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pdx_map::{Hemisphere, HemisphereLength, World};

    fn topology(rows: &[[u16; 8]]) -> TopologyIndex {
        let (mut west, mut east) = (Vec::new(), Vec::new());
        for row in rows {
            west.extend(row[..4].iter().map(|&id| R16::new(id)));
            east.extend(row[4..].iter().map(|&id| R16::new(id)));
        }
        World::builder(
            Hemisphere::new(west, HemisphereLength::new(4)),
            Hemisphere::new(east, HemisphereLength::new(4)),
        )
        .build()
        .build_topology_index()
    }

    fn bodies<'a>(topology: &'a TopologyIndex, water: &[u16]) -> MainBody<'a> {
        let mut sea = LocationBitset::new();
        water.iter().for_each(|&id| sea.set(R16::new(id)));
        MainBody::new(topology, sea)
    }

    fn ids(ids: &[u16]) -> Vec<ColorIdx> {
        ids.iter().map(|&id| ColorIdx::new(id)).collect()
    }

    #[test]
    fn a_name_stands_on_the_largest_piece_of_its_land() {
        // Location 0 is another realm. Location 1 is an enclave, apart from 2 and 4, which touch.
        let topology = topology(&[[0, 1, 0, 2, 4, 0, 3, 0], [0, 0, 0, 2, 4, 0, 0, 0]]);
        let mut bodies = bodies(&topology, &[]);
        assert_eq!(bodies.of(&ids(&[1, 2, 3, 4])), (ids(&[2, 4]), 2));
        // The next list does not see the marks of the last one.
        assert_eq!(bodies.of(&ids(&[3])), (ids(&[3]), 1));
    }

    #[test]
    fn a_strait_joins_land_and_a_wider_sea_does_not() {
        // 1 is across the strait 4 from the piece of 2 and 7, and 3 across
        // the two waters 5 and 6. 1 and 3 are also apart across 0, the land
        // of another realm, at the edge of the world.
        let topology = topology(&[[1, 4, 2, 7, 5, 6, 3, 0]; 2]);
        let mut bodies = bodies(&topology, &[4, 5, 6]);
        // The larger piece comes first, as the name takes its shape.
        assert_eq!(bodies.of(&ids(&[1, 2, 3, 7])), (ids(&[2, 7, 1]), 2));
        // The next list crosses the strait again.
        assert_eq!(bodies.of(&ids(&[1, 2])), (ids(&[1, 2]), 1));
        assert_eq!(bodies.of(&ids(&[1, 3])), (ids(&[1]), 1));
    }

    #[test]
    fn a_name_stands_on_its_largest_piece_and_not_a_chain_of_islands() {
        // The islands 1, 2 and 3 share the strait 4. They are more land
        // than 5 and 6 together, but each is less.
        let topology = topology(&[[0, 5, 6, 0, 1, 4, 2, 0], [0, 5, 6, 0, 0, 0, 4, 3]]);
        let mut bodies = bodies(&topology, &[4]);
        assert_eq!(bodies.of(&ids(&[1, 2, 3, 5, 6])), (ids(&[5, 6]), 2));
    }
}
