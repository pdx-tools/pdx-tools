use pdx_map::{R16, TopologyIndex};
use std::collections::BTreeMap;

/// How the land of a save lies on a map that is not its own: of a mod, or of
/// another version of the game.
///
/// A number of a place says little, as a mod can give it to another one. But
/// countries hang together. Where the numbers still mean the same places, two
/// places next to each other often have one owner. Where they do not, that is
/// as rare as between any two places.
pub(crate) struct Borders<P> {
    /// Two places that touch, and whether they have one owner
    pairs: Vec<(P, P, bool)>,
    /// The part of the pairs with one owner that is enough for a map that fits
    least: f64,
}

impl<P: Copy + Ord> Borders<P> {
    /// `place_of` gives the state of a location, or `None` for water.
    /// `owner_of` gives the owner that the save has for it, or `None` for a
    /// place that is not in the save.
    pub fn read<O: Ord>(
        topology: &TopologyIndex,
        locations: impl IntoIterator<Item = R16>,
        place_of: impl Fn(R16) -> Option<P>,
        owner_of: impl Fn(R16) -> Option<O>,
    ) -> Self {
        /// How far neighbors are from chance (0) to one owner for all (1). Saves
        /// of older versions of the game have 0.7, Kaiserreich and The New Order 0.3
        /// to 0.4, and Millennium Dawn, whose states have new numbers, 0.15.
        const LEAST: f64 = 0.25;

        let mut owners: BTreeMap<O, u32> = BTreeMap::new();
        let mut pairs = Vec::new();
        for location in locations {
            let (Some(place), Some(owner)) = (place_of(location), owner_of(location)) else {
                continue;
            };
            for &next in topology.neighbors_of(location) {
                let (Some(other), Some(neighbor)) = (place_of(next), owner_of(next)) else {
                    continue;
                };
                if place != other {
                    pairs.push((place, other, owner == neighbor));
                    *owners.entry(neighbor).or_default() += 1;
                }
            }
        }
        let part = |count: u32| f64::from(count) / pairs.len() as f64;
        let chance: f64 = owners.values().map(|&count| part(count).powi(2)).sum();
        Self {
            least: chance + LEAST * (1.0 - chance),
            pairs,
        }
    }

    /// Whether the land looks right on the map
    pub fn fit(&self) -> bool {
        let shared = self.pairs.iter().filter(|x| x.2).count();
        !self.pairs.is_empty() && shared as f64 >= self.least * self.pairs.len() as f64
    }

    /// The first state that is another place in the save, as are all after it.
    ///
    /// A mod keeps the numbers of the version that it was made for, and counts
    /// its own states on from there. Newer versions of the game gave the same
    /// numbers to other land. Kaiserreich and The New Order part from the game
    /// at 741, and Kalterkrieg at 788.
    pub fn first_moved(&self) -> Option<P> {
        /// How many more pairs with one owner land that fits would have. In the
        /// mods it is over 800, and in saves of any version at most 1.
        const CLEAR: f64 = 50.0;

        // Each pair counts for its later state, as an earlier one is not wrong
        // for lying next to it.
        let mut lacking: BTreeMap<P, f64> = BTreeMap::new();
        for &(place, _, is_shared) in self.pairs.iter().filter(|x| x.0 > x.1) {
            *lacking.entry(place).or_default() += self.least - f64::from(u8::from(is_shared));
        }
        let mut sum = 0.0;
        let sums = lacking.into_iter().rev().map(|(place, x)| {
            sum += x;
            (sum, place)
        });
        let (most, place) = sums.max_by(|a, b| a.0.total_cmp(&b.0))?;
        (most >= CLEAR).then_some(place)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use pdx_map::{Hemisphere, HemisphereLength, World};

    /// A map of 32 by 16 states of one location each. Every country has a
    /// block of 4 by 4 of them.
    #[test]
    fn a_map_fits_while_countries_hang_together() {
        const WIDTH: u16 = 32;
        const HEIGHT: u16 = 16;
        let half = |from: u16| {
            let rows = (0..HEIGHT).map(|y| y * WIDTH + from);
            let ids = rows.flat_map(|x| (x..x + WIDTH / 2).map(R16::new));
            Hemisphere::new(
                ids.collect::<Vec<_>>(),
                HemisphereLength::new(u32::from(WIDTH / 2)),
            )
        };
        let world = World::builder(half(0), half(WIDTH / 2)).build();
        let topology = world.build_topology_index();
        let country = |x: u16| (x % WIDTH / 4) + (x / WIDTH / 4) * (WIDTH / 4);
        let borders = |owner_of: &dyn Fn(u16) -> Option<u16>| {
            let locations = (0..WIDTH * HEIGHT).map(R16::new);
            let owner_of = |x: R16| owner_of(x.value());
            Borders::read(&topology, locations, |x| Some(x.value()), owner_of)
        };
        let fits = |owner_of: &dyn Fn(u16) -> Option<u16>| borders(owner_of).fit();

        assert!(fits(&|x| Some(country(x))));
        // The save has no state for a quarter of the land, and others own a
        // fifth of the rest.
        let patchy = |x: u16| {
            (!x.is_multiple_of(4)).then(|| match x % 5 {
                0 => 8 + x % 3,
                _ => country(x),
            })
        };
        assert!(fits(&patchy));
        // The same countries, but the states have new numbers.
        assert!(!fits(&|x| Some(country(x * 37 % (WIDTH * HEIGHT)))));
        // One country has most of the land, so most neighbors are of it.
        assert!(!fits(&|x| Some(u16::from(x * 37 % 128 > 100))));
        assert!(!fits(&|_| None));

        // A mod has states of its own from 300 on.
        let moved = |x: u16| match x {
            0..300 => Some(country(x)),
            _ => Some(country(x * 37 % (WIDTH * HEIGHT))),
        };
        assert!(fits(&moved));
        assert!((295..305).contains(&borders(&moved).first_moved().unwrap()));
        assert_eq!(borders(&patchy).first_moved(), None);
    }
}
