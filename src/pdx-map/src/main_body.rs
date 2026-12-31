use crate::{LocationBitset, R16, R16SecondaryMap, TopologyIndex};

/// Finds the connected pieces of a list of land, such as the largest one, where
/// the name of a country stands. A strait of one water location can join two
/// pieces.
#[derive(Debug)]
pub struct MainBody<'a> {
    topology: &'a TopologyIndex,
    /// Whether a strait can lead over a location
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
    pub fn new(topology: &'a TopologyIndex, water: LocationBitset) -> Self {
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
    /// each in the order of the locations, and the size of the piece.
    pub fn of(&mut self, land: &[R16]) -> (Vec<R16>, usize) {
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
        (piece, count)
    }

    /// The locations of `land` that can be reached from `start` over land or
    /// straits, in no particular order. `start` must be in `land`.
    pub fn around(&mut self, land: &[R16], start: R16) -> Vec<R16> {
        self.mark(land);
        self.flood(start, true)
    }

    /// Start a new list of land, and give its locations on the map.
    fn mark(&mut self, land: &[R16]) -> Vec<R16> {
        self.list += 1;
        let len = self.member.len();
        let ids: Vec<R16> = land
            .iter()
            .copied()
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
    use crate::{Hemisphere, HemisphereLength, World};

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

    fn ids(ids: &[u16]) -> Vec<R16> {
        ids.iter().map(|&id| R16::new(id)).collect()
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
        assert_eq!(
            bodies.around(&ids(&[1, 2, 3, 7]), R16::new(1)),
            ids(&[1, 2, 7])
        );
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
