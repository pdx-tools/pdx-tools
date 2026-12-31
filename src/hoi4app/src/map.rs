//! The map of a save: its colors, its lines, its names and what is under the pointer.

use crate::color::{deepen, lift};
use crate::war::{War, WarSide, sorted};
use crate::world::{CountryIdx, GameFiles, Land, Side, World};
use pdx_game_data::{ProvinceId, ProvinceKind};
use pdx_map::{
    GpuColor, GpuLocationIdx, GroupId, LocationArrays, LocationBitset, LocationFlags, LocationId,
    MainBody, R16, Rgb,
};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::BTreeSet;

/// Mixed into a color for land that is pale, or for light stripes on occupied land
const LIGHT: GpuColor = GpuColor::from_rgb(0xf3, 0xf1, 0xea);
const DIM: GpuColor = GpuColor::from_rgb(0xa3, 0xa6, 0x9f);
/// What stripes look like, where they stand for those of any side
const SAMPLE: GpuColor = GpuColor::from_rgb(0x6d, 0x6a, 0x66);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum MapMode {
    /// Land in the color of the holder's faction, or of the two sides of a war
    Factions,
    /// Land in the color of its holder
    Political,
}

/// With more countries at war outside the factions, the legend has one entry
/// for all of them.
const MOST_ALONE: usize = 5;

/// What the map shows
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MapView {
    pub mode: MapMode,
    /// The row of the war whose page is open, also under the page of a country
    pub war: Option<u32>,
    /// The row of the country whose page is open. Its land has an outline.
    pub country: Option<u32>,
    /// The location of the city that was searched for. Its state then has the
    /// outline in place of the country.
    pub city: Option<u16>,
    pub is_dark: bool,
}

/// One color of the map and what it says
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct LegendEntry {
    pub label: String,
    /// One, or that of each side of a war
    pub colors: Vec<String>,
    /// The color of stripes over the first
    pub stripes: Option<String>,
}

/// The land under the pointer
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct Hover {
    /// The name of the state
    pub place: String,
    /// The row of the country that holds the province
    pub holder: u32,
    /// The row of the country whose state it is, when that is another
    pub owner: Option<u32>,
    /// The brief name of the holder's side in the open war, or else the name of
    /// its faction. `None` for one without, and in the political mode.
    pub side: Option<String>,
    /// Who took the province in the open war: left, then right
    pub taken: Vec<Taking>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Taking {
    /// The brief name of the side
    pub side: String,
    pub is_lost: bool,
}

/// The front: enemies stand on both sides of it
#[derive(Debug, PartialEq, Eq)]
pub struct Front {
    /// The number of the holder of each location, and 0 for none
    pub holders: Vec<u16>,
    /// The two numbers of each pair at war, one pair after another
    pub enemies: Vec<u16>,
}

/// One name on the map
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MapName {
    pub text: String,
    /// The number of the name's locations in [`MapNames::locations`]
    pub location_count: u32,
    /// The number of the first of those that are one piece of land. The rest
    /// is across a strait.
    pub piece_count: u32,
    /// Its country has no part in the open war.
    pub is_quiet: bool,
    /// The city that was searched for
    pub is_place: bool,
}

/// The names on the map, the most important first
#[derive(Debug, Default, PartialEq, Eq)]
pub struct MapNames {
    pub names: Vec<MapName>,
    pub locations: Vec<u16>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Paint {
    color: GpuColor,
    /// The same color for land without stripes
    stripes: GpuColor,
}

impl From<GpuColor> for Paint {
    fn from(color: GpuColor) -> Self {
        Paint {
            color,
            stripes: color,
        }
    }
}

/// What land is to the open war. A number is the place of a side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Ground {
    Outside,
    Own(usize),
    /// In a state of another side, by the side that took it and holds it
    Taken(usize),
    /// Taken by one and held by another, or by somebody outside the war
    Lost {
        by: usize,
        holder: Option<usize>,
    },
}

struct Inks {
    is_dark: bool,
}

impl Inks {
    /// Land that the mode does not cover
    fn neutral(&self) -> GpuColor {
        match self.is_dark {
            false => GpuColor::from_rgb(0xdc, 0xda, 0xd2),
            true => GpuColor::from_rgb(0x38, 0x41, 0x4a),
        }
    }

    fn side(&self, color: Rgb) -> GpuColor {
        match self.is_dark {
            false => color.into(),
            true => lift(color).into(),
        }
    }

    /// Land that a side took in the open war
    fn taken(&self, color: Rgb) -> GpuColor {
        match self.is_dark {
            false => deepen(color).into(),
            true => self.side(color),
        }
    }

    /// A side's own land in the open war
    fn pale(&self, color: Rgb) -> GpuColor {
        match self.is_dark {
            false => self.taken(color).blend(LIGHT, 0.5),
            true => self.side(deepen(color)).blend(DIM, 0.6),
        }
    }

    /// Stripes over pale land. On the middle gray of the dark theme, a dark
    /// color needs to be darker still.
    fn stripes(&self, color: Rgb) -> GpuColor {
        let color = self.taken(color);
        let sum: u32 = [color.r(), color.g(), color.b()]
            .map(u32::from)
            .iter()
            .sum();
        match self.is_dark && sum < 420 {
            false => color,
            true => color.dim(0.45),
        }
    }
}

/// The land of a save on the map of the game files
#[derive(Debug)]
pub struct WorldMap {
    arrays: LocationArrays,
}

impl World {
    /// `None` when [`World::has_map`] is false
    pub fn map(&self) -> Option<WorldMap> {
        let (game, land) = (self.game.as_ref()?, self.land.as_ref()?);
        let provinces = game.data.provinces();
        let mut arrays = LocationArrays::allocate(provinces.len());
        for (i, province) in provinces.iter().enumerate() {
            let mut location = arrays.get_mut(GpuLocationIdx::new(i as u16));
            location.set_location_id(LocationId::new(i as u32));
            let water = match province.kind {
                ProvinceKind::Land => None,
                ProvinceKind::Sea => Some(LocationFlags::WATER),
                ProvinceKind::Lake => Some(LocationFlags::LAKE),
            };
            if let Some(water) = water {
                location.set_primary_color(GpuColor::WATER);
                location.set_secondary_color(GpuColor::WATER);
                location.set_border_color(GpuColor::WATER);
                *location.flags_mut() = water.union(LocationFlags::NO_LOCATION_BORDERS);
                continue;
            }
            let state = province.state.map_or(0, |x| x.value());
            let mut flags = LocationFlags::empty().with_region(state);
            let holder = land.holders[i];
            if holder.is_none() {
                flags.set(LocationFlags::UNOWNED);
            }
            *location.flags_mut() = flags;
            // Only tells countries apart. Two can have one color.
            let border = holder.map_or(GpuColor::UNOWNED, |x| {
                GpuColor::from_packed(0xff00_0001 + x.row())
            });
            location.set_border_color(border);
        }
        Some(WorldMap { arrays })
    }

    fn open_war(&self, view: &MapView) -> Option<&War> {
        self.wars.get(view.war? as usize)
    }

    /// `None` on water, and on land that nobody holds
    fn ground(&self, land: &Land, location: R16, war: &War) -> Option<Ground> {
        let holder = war.place_of(self.country(land.holder(location)?).side);
        let province = ProvinceId::from_location(location)?;
        let took = |i: &usize| war.sides[*i].taken.contains(&province);
        Some(match holder {
            Some(i) if took(&i) => Ground::Taken(i),
            _ => match [0, 1].into_iter().find(took) {
                Some(by) => Ground::Lost { by, holder },
                None => holder.map_or(Ground::Outside, Ground::Own),
            },
        })
    }

    /// The color of a country's side. A country that is in no faction and in
    /// no war has none.
    fn side_paint(&self, country: CountryIdx, inks: &Inks, fighters: &BTreeSet<Side>) -> GpuColor {
        match self.country(country).side {
            side @ Side::Country(_) if !fighters.contains(&side) => inks.neutral(),
            side => inks.side(self.side_color(side)),
        }
    }

    /// Land that nobody holds is neutral.
    fn paint(
        &self,
        land: &Land,
        location: R16,
        view: &MapView,
        fighters: &BTreeSet<Side>,
    ) -> Paint {
        let inks = Inks {
            is_dark: view.is_dark,
        };
        let Some(holder) = land.holder(location) else {
            return inks.neutral().into();
        };
        let owner = land.owner(location).unwrap_or(holder);
        if view.mode == MapMode::Political {
            return Paint {
                color: self.country(holder).color.into(),
                stripes: self.country(owner).color.into(),
            };
        }
        let Some(war) = self.open_war(view) else {
            let color = self.side_paint(holder, &inks, fighters);
            return Paint {
                color,
                stripes: match self.side_paint(owner, &inks, fighters) == color {
                    true => color,
                    false => color.blend(LIGHT, 0.5),
                },
            };
        };
        let color_of = |i: usize| self.side_color(war.sides[i].side);
        match self.ground(land, location, war) {
            None | Some(Ground::Outside) => inks.neutral().into(),
            Some(Ground::Own(i)) => inks.pale(color_of(i)).into(),
            Some(Ground::Taken(i)) => inks.taken(color_of(i)).into(),
            Some(Ground::Lost { by, holder }) => Paint {
                color: holder.map_or(inks.neutral(), |i| inks.pale(color_of(i))),
                stripes: inks.stripes(color_of(by)),
            },
        }
    }

    fn fighters(&self) -> BTreeSet<Side> {
        let sides = self.wars.iter().flat_map(|x| &x.sides);
        sides.map(|x| x.side).collect()
    }

    /// The colors that are on the land of this save. Empty without a map.
    pub fn legend(&self, view: &MapView) -> Vec<LegendEntry> {
        let Some(land) = &self.land else {
            return Vec::new();
        };
        let inks = Inks {
            is_dark: view.is_dark,
        };
        let text = |color: GpuColor| format!("#{color:x}");
        let plain = |label: &str, color: GpuColor| LegendEntry {
            label: label.to_owned(),
            colors: vec![text(color)],
            stripes: None,
        };
        let striped = |label: &str, stripes: GpuColor| LegendEntry {
            stripes: Some(text(stripes)),
            ..plain(label, SAMPLE)
        };
        let held = || {
            let land = land.holders.iter().zip(&land.owners);
            land.filter_map(|(holder, owner)| Some(((*holder)?, (*owner)?)))
        };
        let light = SAMPLE.blend(LIGHT, 0.8);
        if view.mode == MapMode::Political {
            // Of a state that only the game files have, or that is another place in the save
            let is_unknown = !self.is_own_map
                && (land.holders.iter().zip(self.kinds()))
                    .any(|(holder, kind)| holder.is_none() && kind == ProvinceKind::Land);
            let is_occupied = held().any(|(holder, owner)| holder != owner);
            let entry = is_occupied.then(|| striped("Occupied", light));
            let unknown = is_unknown.then(|| plain("Owner unknown", inks.neutral()));
            return entry.into_iter().chain(unknown).collect();
        }

        if let Some(war) = self.open_war(view) {
            let locations = (0..land.holders.len()).map(|x| R16::new(x as u16));
            let ground: BTreeSet<_> = locations
                .filter_map(|x| self.ground(land, x, war))
                .collect();
            let color_of = |side: &WarSide| self.side_color(side.side);
            let sides = war.sides.iter().map(|side| {
                let name = self.side_ref(side.side).brief;
                plain(&name, inks.pale(color_of(side)))
            });
            let taken = [0, 1]
                .into_iter()
                .filter(|&i| ground.contains(&Ground::Taken(i)));
            let taken: Vec<_> = taken
                .map(|i| text(inks.taken(color_of(&war.sides[i]))))
                .collect();
            let taken = (!taken.is_empty()).then(|| LegendEntry {
                label: "Taken".to_owned(),
                colors: taken,
                stripes: None,
            });
            let is_lost = ground.iter().any(|x| matches!(x, Ground::Lost { .. }));
            let lost = is_lost.then(|| striped("Taken, then lost", light));
            return sides.chain(taken).chain(lost).collect();
        }

        let fighters = self.fighters();
        let paints: Vec<_> = held()
            .map(|x| <[_; 2]>::from(x).map(|x| self.side_paint(x, &inks, &fighters)))
            .collect();
        let holders: BTreeSet<_> = held().map(|(x, _)| self.country(x).side).collect();
        let mut sides = self.world_sides();
        sides.retain(|x| holders.contains(x));
        let is_alone = |x: &Side| matches!(x, Side::Country(_));
        // The names on the map say which is which.
        let alone: Vec<_> = sides.iter().copied().filter(is_alone).collect();
        let many = (alone.len() > MOST_ALONE).then(|| {
            sides.retain(|x| !is_alone(x));
            let colors = alone.iter().take(3);
            LegendEntry {
                label: "Others at war".to_owned(),
                colors: colors
                    .map(|&x| text(inks.side(self.side_color(x))))
                    .collect(),
                stripes: None,
            }
        });
        let sides = sides.into_iter().map(|side| {
            let color = inks.side(self.side_color(side));
            plain(&self.side_ref(side).brief, color)
        });
        let sides = sides.chain(many);
        let is_occupied = paints.iter().any(|[holder, owner]| holder != owner);
        let occupied = is_occupied.then(|| striped("Occupied", light));
        sides.chain(occupied).collect()
    }

    fn kinds(&self) -> impl Iterator<Item = ProvinceKind> {
        let provinces = self.game.iter().flat_map(|x| x.data.provinces());
        provinces.map(|x| x.kind)
    }

    fn enemies_in(&self, war: &War) -> impl Iterator<Item = [CountryIdx; 2]> {
        let pairs = self.pairs.iter().map(|x| sorted(x.countries));
        pairs.filter(|x| war.has(x.map(|x| self.country(x).side)))
    }

    fn shown_wars(&self, view: &MapView) -> impl Iterator<Item = &War> {
        let open = view.war.map(|x| x as usize);
        let wars = self.wars.iter().enumerate();
        wars.filter(move |(i, _)| open.is_none_or(|x| x == *i))
            .map(|(_, war)| war)
    }

    /// The front of all wars, or of the open one. `None` without a map.
    pub fn front(&self, view: &MapView) -> Option<Front> {
        let number = |country: CountryIdx| country.row() as u16 + 1;
        let pairs: BTreeSet<_> = (self.shown_wars(view))
            .flat_map(|war| self.enemies_in(war))
            .collect();
        let holders = self.land.as_ref()?.holders.iter();
        Some(Front {
            holders: holders.map(|x| x.map_or(0, number)).collect(),
            enemies: pairs.into_iter().flatten().map(number).collect(),
        })
    }

    /// What is at a map location, or `None` on water
    pub fn hover(&self, location: u16, view: &MapView) -> Option<Hover> {
        let (game, land) = (self.game.as_ref()?, self.land.as_ref()?);
        let location = R16::new(location);
        let holder = land.holder(location)?;
        let state = game.data.province(location)?.state?;
        let province = ProvinceId::from_location(location)?;
        let holding = self.country(holder).side;
        let war = (self.open_war(view)).filter(|_| view.mode == MapMode::Factions);
        let sides = war.map_or(&[][..], |war| &war.sides);
        let side = match (view.mode, war, holding) {
            (MapMode::Political, ..) | (_, None, Side::Country(_)) => None,
            (_, Some(war), side) if war.place_of(side).is_none() => None,
            (_, Some(_), side) => Some(self.side_ref(side).brief),
            (_, None, side) => Some(self.side_ref(side).name),
        };
        let taken = |side: &WarSide| Taking {
            side: self.side_ref(side.side).brief,
            is_lost: side.side != holding,
        };
        Some(Hover {
            place: self.state_name(state).into_owned(),
            holder: holder.row(),
            owner: (land.owner(location))
                .filter(|&x| x != holder)
                .map(CountryIdx::row),
            side,
            taken: (sides.iter())
                .filter(|x| x.taken.contains(&province))
                .map(taken)
                .collect(),
        })
    }

    /// The names of the countries on the land that they hold. The played ones
    /// come first, then those in the open war or at war alone, then those
    /// with the most factories.
    pub fn map_names(&self, view: &MapView) -> MapNames {
        let (Some(game), Some(land)) = (&self.game, &self.land) else {
            return MapNames::default();
        };
        let mut held = vec![Vec::new(); self.countries.len()];
        for (i, holder) in land.holders.iter().enumerate() {
            if let Some(holder) = holder {
                held[holder.index()].push(R16::new(i as u16));
            }
        }
        let war = self.open_war(view);
        let fighters = self.fighters();
        let stands_out = |country: CountryIdx| {
            let side = self.country(country).side;
            match war {
                Some(war) => war.place_of(side).is_some(),
                None => matches!(side, Side::Country(_)) && fighters.contains(&side),
            }
        };
        let mut order: Vec<_> = (self.countries())
            .filter(|(idx, _)| !held[idx.index()].is_empty())
            .collect();
        order.sort_by_key(|&(idx, country)| {
            (
                country.players.is_empty(),
                !stands_out(idx),
                Reverse(country.held.total()),
                Reverse(held[idx.index()].len()),
            )
        });

        let mut bodies = MainBody::new(&game.topology, water(game));
        let mut names = MapNames::default();
        let city = view.city.and_then(|x| {
            let province = ProvinceId::from_location(R16::new(x))?;
            Some((x, self.city_or_state_name(province)?))
        });
        if let Some((location, name)) = city {
            names.names.push(MapName {
                text: name.into_owned(),
                location_count: 1,
                piece_count: 1,
                is_quiet: false,
                is_place: true,
            });
            names.locations.push(location);
        }
        for (idx, country) in order {
            let (locations, piece) = bodies.of(&held[idx.index()]);
            names.names.push(MapName {
                text: country.name.clone(),
                location_count: locations.len() as u32,
                piece_count: piece as u32,
                is_quiet: war.is_some() && !stands_out(idx),
                is_place: false,
            });
            names.locations.extend(locations.iter().map(R16::value));
        }
        names
    }

    /// The land to bring into view for a war: what was taken in it, and the
    /// front when that is little. When one piece is at least half of it, or
    /// there is only room for one, that piece. Empty without a map.
    pub fn war_land(&self, row: u32, is_one_piece: bool) -> Vec<u16> {
        /// With less land taken than this, the front says where the war is.
        const FEW: usize = 30;
        let (Some(game), Some(land), Some(war)) =
            (&self.game, &self.land, self.wars.get(row as usize))
        else {
            return Vec::new();
        };
        let mut found: BTreeSet<R16> = (war.sides.iter())
            .flat_map(|x| &x.taken)
            .map(|x| x.location())
            .collect();
        if found.len() < FEW {
            let enemies: BTreeSet<_> = self.enemies_in(war).collect();
            for (i, holder) in land.holders.iter().enumerate() {
                let Some(holder) = *holder else { continue };
                let location = R16::new(i as u16);
                let mut next = game.topology.neighbors_of(location).iter();
                if next.any(|&x| {
                    let other = land.holder(x);
                    other.is_some_and(|other| enemies.contains(&sorted([holder, other])))
                }) {
                    found.insert(location);
                }
            }
        }
        let found: Vec<_> = found.into_iter().collect();
        // Most of a war can be in Europe and a little of it all over Africa.
        let (mut main, piece) = MainBody::new(&game.topology, water(game)).of(&found);
        main.truncate(piece);
        let framed = if is_one_piece || piece * 2 >= found.len() {
            main
        } else {
            found
        };
        framed.iter().map(R16::value).collect()
    }

    /// The land that a country holds or owns
    pub fn country_land(&self, row: u32) -> Vec<u16> {
        let Some(land) = &self.land else {
            return Vec::new();
        };
        let is_of = |x: &Option<CountryIdx>| x.is_some_and(|x| x.row() == row);
        (land.holders.iter().zip(&land.owners).enumerate())
            .filter(|(_, (holder, owner))| is_of(holder) || is_of(owner))
            .map(|(i, _)| i as u16)
            .collect()
    }
}

fn water(game: &GameFiles) -> LocationBitset {
    let mut water = LocationBitset::new();
    for (i, province) in game.data.provinces().iter().enumerate() {
        if province.kind != ProvinceKind::Land {
            water.set(R16::new(i as u16));
        }
    }
    water
}

impl WorldMap {
    /// Paint the land for a view, and outline its country or its city's state.
    pub fn show(&mut self, world: &World, view: &MapView) {
        let Some(land) = &world.land else { return };
        let fighters = world.fighters();
        let state_of = |x| world.game.as_ref()?.data.province(R16::new(x))?.state;
        let city = view.city.and_then(state_of);
        for (i, holder) in land.holders.iter().enumerate() {
            let mut location = self.arrays.get_mut(GpuLocationIdx::new(i as u16));
            if location.has_flag(LocationFlags::WATER) || location.has_flag(LocationFlags::LAKE) {
                continue;
            }
            let paint = world.paint(land, R16::new(i as u16), view, &fighters);
            location.set_primary_color(paint.color);
            location.set_secondary_color(paint.stripes);
            let is_open = match city {
                Some(state) => state_of(i as u16) == Some(state),
                None => holder.is_some_and(|x| Some(x.row()) == view.country),
            };
            let flags = location.flags_mut();
            flags.clear(LocationFlags::PICKED);
            if is_open {
                flags.set(LocationFlags::PICKED);
            }
        }
    }

    /// Light the land of a country, or of none.
    pub fn highlight(&mut self, world: &World, row: Option<u32>) {
        let Some(land) = &world.land else { return };
        for (i, holder) in land.holders.iter().enumerate() {
            let is_lit = holder.is_some_and(|x| Some(x.row()) == row);
            let mut location = self.arrays.get_mut(GpuLocationIdx::new(i as u16));
            let flags = location.flags_mut();
            flags.clear(LocationFlags::HIGHLIGHTED);
            if is_lit {
                flags.set(LocationFlags::HIGHLIGHTED);
            }
        }
    }

    pub fn arrays(&self) -> &LocationArrays {
        &self.arrays
    }

    /// The holder of each location, as an area selection takes whole countries
    pub fn groups(&self, world: &World) -> Vec<GroupId> {
        let holders = world.land.iter().flat_map(|x| &x.holders);
        holders
            .map(|x| x.map_or(GroupId::NONE, |x| GroupId::new(x.row())))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::luminance;

    /// The Co-Prosperity Sphere is as light as land outside the war.
    #[test]
    fn a_light_side_has_land_of_three_shades() {
        let color = Rgb::new(0xcc, 0xb2, 0xa7);
        let light = |x: GpuColor| luminance(Rgb::new(x.r(), x.g(), x.b())) + 0.05;
        for is_dark in [false, true] {
            let inks = Inks { is_dark };
            let mut shades = [inks.neutral(), inks.pale(color), inks.taken(color)].map(light);
            shades.sort_by(f32::total_cmp);
            let [a, b, c] = shades;
            assert!(b / a > 1.2 && c / b > 1.2, "{is_dark} {shades:?}");
        }
    }
}
