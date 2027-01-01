use crate::series::Measure;
use crate::world::{CountryIdx, StateIdx, World};
use pdx_game_data::ProvinceKind;
use pdx_map::{
    GpuColor, GpuLocationIdx, GroupId, LocationArrays, LocationBitset, LocationFlags, LocationId,
    MainBody, R16,
};
use std::cmp::Reverse;
use vic3save::models::CountryRank;

/// What the land shows
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapMode {
    /// The color of the country, and of the overlord as a band inside its border
    Political,
    /// By country
    Gdp,
    /// By state
    StandardOfLiving,
    /// By country
    Literacy,
}

/// A country or a state on the map
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapSubject {
    Country(CountryIdx),
    State(StateIdx),
}

/// What the page asks the map to show
#[derive(Debug, Clone)]
pub struct MapView {
    pub mode: MapMode,
    /// The day of the figures by country. The land, its colors and the figures by
    /// state are always those of the save's day.
    pub day: i32,
    /// The color of land that the mode does not cover
    pub neutral: GpuColor,
    /// Has a double stroke inside its edge
    pub picked: Option<MapSubject>,
    /// Is lit, as what the pointer is on
    pub lit: Option<MapSubject>,
}

/// The map for a view, and what its legend has to explain
#[derive(Debug)]
pub struct Painted {
    /// Empty without a map
    pub locations: LocationArrays,
    /// Some country has no color of its own in this mode.
    pub has_neutral: bool,
    /// Some country has the band of its overlord.
    pub has_band: bool,
}

/// The colors of a map mode that measures. The color of a value outside the
/// ends is that of the end.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Scale {
    pub from: f64,
    pub to: f64,
    pub logarithmic: bool,
    /// From the low end to the high one, at even distances
    pub colors: [GpuColor; 5],
}

/// In both ramps each color is darker than the one before, so they keep their
/// order in gray.
const WARM: [GpuColor; 5] = [
    GpuColor::from_rgb(0xf3, 0xe9, 0xcf),
    GpuColor::from_rgb(0xe5, 0xbf, 0x75),
    GpuColor::from_rgb(0xcb, 0x81, 0x42),
    GpuColor::from_rgb(0x94, 0x44, 0x33),
    GpuColor::from_rgb(0x4b, 0x1b, 0x2a),
];
const COOL: [GpuColor; 5] = [
    GpuColor::from_rgb(0xea, 0xf0, 0xe2),
    GpuColor::from_rgb(0xa8, 0xcf, 0xbb),
    GpuColor::from_rgb(0x58, 0x9c, 0xa3),
    GpuColor::from_rgb(0x2c, 0x63, 0x8c),
    GpuColor::from_rgb(0x1b, 0x2b, 0x59),
];

impl MapMode {
    /// `None` for the political map, which measures nothing
    pub fn scale(self) -> Option<Scale> {
        let (from, to, logarithmic, colors) = match self {
            MapMode::Political => return None,
            MapMode::Gdp => (1e5, 1.5e8, true, WARM),
            MapMode::StandardOfLiving => (5.0, 18.0, false, COOL),
            MapMode::Literacy => (0.0, 1.0, false, COOL),
        };
        Some(Scale {
            from,
            to,
            logarithmic,
            colors,
        })
    }
}

impl Scale {
    /// The value in the middle of the legend
    pub fn middle(&self) -> f64 {
        if self.logarithmic {
            (self.from * self.to).sqrt()
        } else {
            (self.from + self.to) / 2.0
        }
    }

    pub fn color(&self, value: f64) -> GpuColor {
        let share = if self.logarithmic {
            (value.max(self.from) / self.from).ln() / (self.to / self.from).ln()
        } else {
            (value - self.from) / (self.to - self.from)
        };
        let place = share.clamp(0.0, 1.0) * (self.colors.len() - 1) as f64;
        let below = (place as usize).min(self.colors.len() - 2);
        self.colors[below].blend(self.colors[below + 1], (place - below as f64) as f32)
    }
}

/// What is under the pointer
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Hover {
    pub country: CountryIdx,
    pub state: StateIdx,
}

/// A name on the map
#[derive(Debug)]
pub struct MapName {
    pub country: CountryIdx,
    /// The land that the name stands on: one piece, then what straits join to it
    pub land: Vec<R16>,
    /// The number of locations in the piece
    pub piece: usize,
}

impl World {
    pub fn paint(&self, view: &MapView) -> Painted {
        let mut arrays = LocationArrays::allocate(self.locations.len());
        let (mut has_neutral, mut has_band) = (false, false);
        let measured = |value: Option<f64>| Some(view.mode.scale()?.color(value?));
        let paint = |color| (color, color, false);
        // The fill of a country, its band, and whether it has one
        let countries: Vec<_> = self
            .countries()
            .map(|(country, row)| match view.mode {
                MapMode::Political if !self.has_color(country) => paint(None),
                MapMode::Political => match self.banded_overlord(country) {
                    Some(overlord) => (Some(row.color), Some(self.country(overlord).color), true),
                    None => paint(Some(row.color)),
                },
                MapMode::StandardOfLiving => paint(None),
                MapMode::Gdp | MapMode::Literacy => {
                    paint(measured(self.map_value(view.mode, country, None, view.day)))
                }
            })
            .collect();

        for (location, province) in self.game.data.provinces().iter().enumerate() {
            let Some(&state) = self.locations.get(location) else {
                break;
            };
            let mut target = arrays.get_mut(GpuLocationIdx::new(location as u16));
            target.set_location_id(LocationId::new(location as u32));
            let water = match province.kind {
                ProvinceKind::Land => None,
                ProvinceKind::Sea => Some(LocationFlags::WATER),
                ProvinceKind::Lake => Some(LocationFlags::LAKE),
            };
            if let Some(water) = water {
                target.set_primary_color(GpuColor::WATER);
                target.set_secondary_color(GpuColor::WATER);
                target.set_border_color(GpuColor::WATER);
                let flags = water.union(LocationFlags::NO_LOCATION_BORDERS);
                target.flags_mut().set(flags);
                continue;
            }
            let Some(state) = state else {
                target.set_primary_color(view.neutral);
                target.set_secondary_color(view.neutral);
                target.flags_mut().set(LocationFlags::UNOWNED);
                continue;
            };

            let owner = self.state(state).owner;
            let (mut color, mut band, banded) = countries[owner.value()];
            if view.mode == MapMode::StandardOfLiving {
                color = measured(self.map_value(view.mode, owner, Some(state), view.day));
                band = color;
            }
            has_neutral |= color.is_none();
            has_band |= banded;
            target.set_primary_color(color.unwrap_or(view.neutral));
            target.set_secondary_color(band.unwrap_or(view.neutral));
            // A border runs where this differs, so it need not be a color.
            target.set_border_color(GpuColor::from_packed(owner.value() as u32 + 1));

            let is = |subject| match subject {
                Some(MapSubject::Country(country)) => country == owner,
                Some(MapSubject::State(x)) => x == state,
                None => false,
            };
            let mut flags = LocationFlags::empty().with_region(state.value() as u16 + 1);
            for (set, flag) in [
                (banded, LocationFlags::BANDED),
                (is(view.picked), LocationFlags::PICKED),
                (is(view.lit), LocationFlags::HIGHLIGHTED),
            ] {
                if set {
                    flags.set(flag);
                }
            }
            target.flags_mut().set(flags);
        }
        Painted {
            locations: arrays,
            has_neutral,
            has_band,
        }
    }

    fn map_value(
        &self,
        mode: MapMode,
        country: CountryIdx,
        state: Option<StateIdx>,
        day: i32,
    ) -> Option<f64> {
        match mode {
            MapMode::Political => None,
            MapMode::Gdp => self.value(country, Measure::Gdp, day),
            MapMode::StandardOfLiving => self.state(state?).standard_of_living,
            MapMode::Literacy => self.value(country, Measure::Literacy, day),
        }
    }

    /// With several players, only their countries have a color.
    fn has_color(&self, country: CountryIdx) -> bool {
        !self.is_multiplayer() || self.is_played(country)
    }

    fn banded_overlord(&self, country: CountryIdx) -> Option<CountryIdx> {
        let overlord = self.country(country).overlord.as_ref()?.country;
        self.has_color(overlord).then_some(overlord)
    }

    /// The country of each location, so that the map handles its land as one
    pub fn groups(&self) -> Vec<GroupId> {
        let owner = |x: &Option<StateIdx>| x.map(|x| self.state(x).owner);
        self.locations
            .iter()
            .map(|x| owner(x).map_or(GroupId::NONE, |x| GroupId::new(x.value() as u32)))
            .collect()
    }

    /// The land that shows what a state or a country is. For a country that is its most populous
    /// state and the land around it, so Great Britain is not Labrador.
    pub fn focus(&self, subject: MapSubject) -> Vec<R16> {
        let land = |is_part: &dyn Fn(StateIdx) -> bool| -> Vec<_> {
            let locations = self.locations.iter().enumerate();
            locations
                .filter(|(_, state)| state.is_some_and(is_part))
                .map(|(location, _)| R16::new(location as u16))
                .collect()
        };
        let country = match subject {
            MapSubject::Country(country) => country,
            MapSubject::State(state) => return land(&|x| x == state),
        };
        let largest = self
            .states()
            .filter(|(_, row)| row.owner == country)
            .max_by_key(|(_, row)| row.people);
        let Some((largest, _)) = largest else {
            return Vec::new();
        };
        let mut body = MainBody::new(&self.game.topology, self.sea());
        // A state can have islets far from its people, like the ones of Kantō.
        let (piece, _) = body.of(&land(&|x| x == largest));
        let owned = land(&|x| self.state(x).owner == country);
        piece
            .first()
            .map_or_else(Vec::new, |start| body.around(&owned, *start))
    }

    /// The water that can be a strait. A lake is none: one lake of the map can have parts on two
    /// continents.
    fn sea(&self) -> LocationBitset {
        let mut sea = LocationBitset::new();
        for (location, province) in self.game.data.provinces().iter().enumerate() {
            if province.kind == ProvinceKind::Sea && location < self.locations.len() {
                sea.set(R16::new(location as u16));
            }
        }
        sea
    }

    /// The names of the countries, the most important first: the ones with a
    /// player, the great powers, then those with the most land
    pub fn map_names(&self) -> Vec<MapName> {
        let mut land = vec![Vec::new(); self.countries.len()];
        for (location, state) in self.locations.iter().enumerate() {
            if let Some(state) = state {
                land[self.state(*state).owner.value()].push(R16::new(location as u16));
            }
        }
        let mut names: Vec<_> = self.countries().zip(land).collect();
        names.retain(|(_, land)| !land.is_empty());
        names.sort_by_key(|((country, row), land)| {
            let tier = match row.rank {
                _ if self.is_played(*country) => (0, row.position),
                CountryRank::GreatPower => (1, row.position),
                _ => (2, 0),
            };
            (tier, Reverse(land.len()))
        });
        let mut bodies = MainBody::new(&self.game.topology, self.sea());
        names
            .into_iter()
            .map(|((country, _), land)| {
                let (land, piece) = bodies.of(&land);
                MapName {
                    country,
                    land,
                    piece,
                }
            })
            .collect()
    }

    /// The land that the map opens on: a location in the capital of the only
    /// country with a player
    pub fn opening_location(&self) -> Option<R16> {
        let player = self.players().first().filter(|_| !self.is_multiplayer())?;
        let capital = self.country(player.country).capital?;
        let location = self.locations.iter().position(|x| *x == Some(capital))?;
        Some(R16::new(location as u16))
    }

    /// `None` on water and on land that no country owns
    pub fn hover(&self, location: R16) -> Option<Hover> {
        let state = self.state_on_map(location)?;
        let country = self.state(state).owner;
        Some(Hover { country, state })
    }
}
