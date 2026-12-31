use crate::world::{CountryIdx, World};
use pdx_game_data::ProvinceId;
use serde::Serialize;
use std::cmp::Reverse;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum SearchKind {
    War,
    Country,
    City,
}

/// Something that search finds
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct SearchEntry {
    pub kind: SearchKind,
    /// The row of the war or of the country, or the map location of the city
    pub id: u32,
    pub name: String,
    /// All that finds it: "Germany" and the user that plays it find the German Reich
    pub names: Vec<String>,
    /// The row of the country that holds the city
    pub holder: Option<u32>,
    /// The victory points of the city
    pub points: Option<u32>,
}

impl World {
    /// The wars by their losses, then all countries by their
    /// factories, then the cities by their value
    pub fn search_entries(&self) -> Vec<SearchEntry> {
        let wars = self.wars.iter().enumerate().map(|(row, war)| {
            let sides = war.sides.each_ref().map(|x| self.side_ref(x.side));
            let name = format!("{} \u{2013} {}", sides[0].name, sides[1].name);
            // The game has a longer name for some factions.
            let full = war.sides.iter().map(|x| self.side_name(x.side).to_owned());
            SearchEntry {
                kind: SearchKind::War,
                id: row as u32,
                names: [name.clone()].into_iter().chain(full).collect(),
                name,
                holder: None,
                points: None,
            }
        });

        let mut countries: Vec<_> = self.countries().collect();
        countries.sort_by_key(|(_, x)| Reverse((x.has_land, x.held.total())));
        let countries = countries.into_iter().map(|(idx, country)| SearchEntry {
            kind: SearchKind::Country,
            id: idx.row(),
            name: country.name.clone(),
            names: country.names.clone(),
            holder: None,
            points: None,
        });

        // On the map of another game, a city can be in the wrong place.
        let mut cities: Vec<(u32, ProvinceId, &str, CountryIdx)> = Vec::new();
        if self.has_map() && self.has_known_places() {
            cities.extend(self.victory_points.iter().filter_map(|&(province, value)| {
                let holder = self.land.as_ref()?.holder(province.location())?;
                Some((value, province, self.city_name(province)?, holder))
            }));
        }
        cities.sort_by_key(|&(value, province, ..)| (Reverse(value), province));
        let cities = cities
            .into_iter()
            .map(|(points, province, name, holder)| SearchEntry {
                kind: SearchKind::City,
                id: u32::from(province.location().value()),
                name: name.to_owned(),
                names: vec![name.to_owned()],
                holder: Some(holder.row()),
                points: Some(points),
            });
        wars.chain(countries).chain(cities).collect()
    }
}
