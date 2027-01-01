use pdx_game_data::{GAME_DATA_ENTRY, GameDataError, Names, ProvinceId, ProvinceKind, read_entry};
use pdx_map::{HemisphereSize, R16, Rgb, TopologyIndex};
use std::borrow::Cow;

/// Half of the map, which is what [`pdx_map::MapBundle::open`] asks for
pub const HEMISPHERE: HemisphereSize<u32> = HemisphereSize::new(4096, 3616);

/// The entry of `game.zip` that holds the [`TopologyIndex`] of the map
pub const TOPOLOGY_ENTRY: &str = "topology.bin";

/// Which map locations touch, from the `game.zip` of a game version
pub fn read_topology(zip: &[u8]) -> Result<TopologyIndex, GameDataError> {
    read_entry(zip, TOPOLOGY_ENTRY)
}

/// What a save needs from the game files of its version. The default has
/// nothing: keys stand in for names, and no save matches its map.
#[derive(Debug, Default, bitcode::Encode, bitcode::Decode)]
pub struct GameData {
    /// By map location
    pub(crate) provinces: Vec<Province>,
    /// By [`RegionId`]
    pub(crate) regions: Vec<StateRegion>,
    /// Names that a state can have instead of the name of its region, by
    /// localization key
    pub(crate) state_names: Names,
    /// Sorted by tag
    pub(crate) countries: Vec<Country>,
    /// Names and adjectives of countries, by localization key
    pub(crate) country_names: Names,
    /// Names of country ranks, by the key of the rank
    pub(crate) ranks: Names,
    /// Names of subject types, by the diplomatic action that a pact in the
    /// save holds
    pub(crate) subjects: Names,
    /// In the order of `common/goods`, which is how a save numbers them. A version
    /// that adds a good moves those after it.
    pub(crate) goods: Vec<Good>,
    /// The sector of each kind of building, sorted by the key of the kind
    pub(crate) sectors: Vec<(String, Sector)>,
    /// Names of what a diplomatic play demands, by the key of its kind
    pub(crate) demands: Names,
}

#[derive(Debug, Clone, PartialEq, bitcode::Encode, bitcode::Decode)]
pub struct Good {
    pub name: String,
    /// Each state has a market of its own for it, such as for electricity, and a country no price.
    pub is_local: bool,
}

/// The building groups of the game, joined where a reader would not tell them
/// apart
#[derive(Debug, Clone, Copy, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub enum Sector {
    Subsistence,
    /// Farms, ranches and plantations
    Farms,
    /// Mines, oil, logging, rubber, fishing and whaling
    Extraction,
    /// With power plants
    Manufacturing,
    /// With railways, ports, trade and the arts
    Services,
    /// Administrations, universities, monuments and construction
    Government,
    Military,
    /// The buildings that own others: manor houses, financial districts and
    /// the headquarters of companies
    Owners,
}

impl Sector {
    pub const ALL: [Sector; 8] = [
        Sector::Subsistence,
        Sector::Farms,
        Sector::Extraction,
        Sector::Manufacturing,
        Sector::Services,
        Sector::Government,
        Sector::Military,
        Sector::Owners,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub struct Province {
    pub kind: ProvinceKind,
    /// Sea has a region as well. A lake has none.
    pub region: Option<RegionId>,
}

/// A state region, by its place in the game files. The save names a region by
/// its key, which [`GameData::region_id`] looks up.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, bitcode::Encode, bitcode::Decode,
)]
pub struct RegionId(pub(crate) u16);

#[derive(Debug, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub struct StateRegion {
    /// Like `STATE_SVEALAND`
    pub key: String,
    /// The name of the region. A state in it can have another: see
    /// [`GameData::state_name`].
    pub name: String,
}

/// A country as the game files define it. In a save, it can have another color.
#[derive(Debug, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub struct Country {
    pub tag: String,
    pub(crate) color: [u8; 3],
}

impl Country {
    pub fn color(&self) -> Rgb {
        Rgb::from(self.color)
    }
}

/// The fields of a country in the save that give its name
#[derive(Debug, Clone, Copy)]
pub struct CountryNameKeys<'a> {
    /// `definition`, the tag
    pub tag: &'a str,
    /// `dynamic_name.dynamic_country_name`
    pub name: Option<&'a str>,
    /// `dynamic_name.dynamic_country_adjective`
    pub adjective: Option<&'a str>,
}

/// What the map of the game files says of the land of a save
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapFit {
    /// It is the map of the save.
    Same,
    /// Nearly all provinces have the same number, as in a mod that splits some states.
    Numbers,
    /// The provinces have other numbers, as in an older version of the game, but most regions are
    /// the same.
    Regions,
    /// The save has another world, and names that are the same mean something else.
    None,
}

impl GameData {
    /// Read the `game.zip` of a game version
    pub fn read(zip: &[u8]) -> Result<Self, GameDataError> {
        read_entry(zip, GAME_DATA_ENTRY)
    }

    /// For a save of another world, where the same tag or region key means other land. Without the
    /// names of countries and regions, the page shows their keys.
    pub fn without_world(&self) -> Self {
        Self {
            ranks: self.ranks.clone(),
            subjects: self.subjects.clone(),
            goods: self.goods.clone(),
            sectors: self.sectors.clone(),
            demands: self.demands.clone(),
            ..Self::default()
        }
    }

    /// How well the map fits a save, given the region and the provinces of each state
    ///
    /// A new minor version of the game numbers the provinces anew, and nothing
    /// else shows it than that a province is in another region.
    pub fn map_fit<'a, P>(&self, states: impl IntoIterator<Item = (&'a str, P)>) -> MapFit
    where
        P: IntoIterator<Item = ProvinceId>,
    {
        let (mut all, mut known, mut same) = (0, 0, 0);
        for (region, provinces) in states {
            let region = self.region_id(region);
            for id in provinces {
                let province = self.province(id.location());
                all += 1;
                known += usize::from(region.is_some());
                same +=
                    usize::from(region.is_some() && province.is_some_and(|x| x.region == region));
            }
        }
        if same == all && all > 0 {
            MapFit::Same
        } else if known * 2 < all || all == 0 {
            MapFit::None
        } else if same * 10 >= known * 9 {
            MapFit::Numbers
        } else {
            MapFit::Regions
        }
    }

    pub fn province(&self, location: R16) -> Option<&Province> {
        self.provinces.get(usize::from(location.value()))
    }

    /// The provinces in the order of their map locations
    pub fn provinces(&self) -> &[Province] {
        &self.provinces
    }

    pub fn region_id(&self, key: &str) -> Option<RegionId> {
        let index = self.regions.iter().position(|x| x.key == key)?;
        Some(RegionId(index as u16))
    }

    pub fn region(&self, id: RegionId) -> &StateRegion {
        &self.regions[usize::from(id.0)]
    }

    /// The name of a state, like "Kiev" where the region is "Kyiv", from its
    /// `naming_data.localized_name`. `None` for a state with the name of its
    /// region.
    pub fn state_name(&self, localized_name: Option<&str>) -> Option<&str> {
        self.state_names.get(localized_name?)
    }

    /// The definition of a tag. The game gives the tags `D00` to `D99` to
    /// countries that it makes during play, and those have none.
    pub fn country(&self, tag: &str) -> Option<&Country> {
        let index = self
            .countries
            .binary_search_by(|x| x.tag.as_str().cmp(tag))
            .ok()?;
        Some(&self.countries[index])
    }

    /// The name of a country, like "German Empire". When the save has
    /// `use_overlord_prefix`, the game puts the adjective of the overlord
    /// before it. A name that the game files lack is not the one that they have
    /// for the tag, so the tag stands for it.
    pub fn country_name(&self, keys: CountryNameKeys<'_>) -> String {
        let name = self.country_names.get(keys.name.unwrap_or(keys.tag));
        self.fill(name.unwrap_or(keys.tag), keys.tag)
    }

    /// The adjective of a country, like "German"
    pub fn country_adjective(&self, keys: CountryNameKeys<'_>) -> String {
        let of_tag = || self.adjective_of_tag(keys.tag);
        let adjective = keys
            .adjective
            .and_then(|key| self.country_names.get(key))
            .map_or_else(of_tag, Cow::Borrowed);
        self.fill(&adjective, keys.tag)
    }

    /// Names of revolts are made from the name of the country they rose in,
    /// like `$ADJECTIVE$ Peasant Revolt`
    fn fill(&self, name: &str, tag: &str) -> String {
        name.replace("$NAME$", &self.country_names.get_or_key(tag))
            .replace("$ADJECTIVE$", &self.adjective_of_tag(tag))
    }

    fn adjective_of_tag<'a>(&'a self, tag: &'a str) -> Cow<'a, str> {
        match self.country_names.get(&format!("{tag}_ADJ")) {
            Some(adjective) => Cow::Borrowed(adjective),
            None => self.country_names.get_or_key(tag),
        }
    }

    /// The name of a country rank in the save, like `great_power`
    pub fn rank_name<'a>(&'a self, rank: &'a str) -> Cow<'a, str> {
        self.ranks.get_or_key(rank)
    }

    /// The name of the subject that a pact makes, like "Dominion", from its
    /// `action`. `None` for a pact that is not between overlord and subject.
    pub fn subject_name(&self, action: &str) -> Option<&str> {
        self.subjects.get(action)
    }

    /// `None` for a kind that the game files lack. Before 1.13 the name of a kind was often a
    /// plural, like `building_artillery_foundries`.
    pub fn sector(&self, building: &str) -> Option<Sector> {
        // The game makes one kind for each company, which no file lists
        if building.starts_with("building_company_")
            || building.starts_with("building_regional_company_")
        {
            return Some(Sector::Owners);
        }
        // Kinds that later versions named anew or joined to others
        match building {
            "building_subsistence_rice_paddies" => return Some(Sector::Subsistence),
            "building_vineyard_plantation" => return Some(Sector::Farms),
            "building_furniture_manufacturies" | "building_military_shipyards" => {
                return Some(Sector::Manufacturing);
            }
            "building_arts_academy" => return Some(Sector::Services),
            "building_naval_base" => return Some(Sector::Military),
            _ => {}
        }
        let find = |kind: &str| {
            let sectors = &self.sectors;
            let index = sectors.binary_search_by(|(key, _)| key.as_str().cmp(kind));
            Some(sectors[index.ok()?].1)
        };
        find(building)
            .or_else(|| find(building.strip_suffix('s')?))
            .or_else(|| find(&format!("{}y", building.strip_suffix("ies")?)))
    }

    /// What a diplomatic play demands, like "Annex Country", from its `type`
    pub fn demand_name<'a>(&'a self, play: &'a str) -> Cow<'a, str> {
        self.demands.get_or_key(play)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game_data() -> GameData {
        let region = |key: &str| StateRegion {
            key: key.to_owned(),
            name: String::new(),
        };
        let land = |region| Province {
            kind: ProvinceKind::Land,
            region: Some(RegionId(region)),
        };
        let names = [
            ("FRA", "France"),
            ("FRA_ADJ", "French"),
            ("generic_revolt_peasant", "$ADJECTIVE$ Peasant Revolt"),
        ];
        GameData {
            provinces: vec![land(0), land(0), land(1)],
            regions: vec![region("STATE_A"), region("STATE_B")],
            state_names: Names::default(),
            countries: Vec::new(),
            country_names: names
                .map(|(key, name)| (key.to_owned(), name.to_owned()))
                .into_iter()
                .collect(),
            ranks: Names::default(),
            subjects: Names::default(),
            goods: Vec::new(),
            sectors: Vec::new(),
            demands: Names::default(),
        }
    }

    #[test]
    fn a_map_fits_by_the_regions_of_its_provinces() {
        let data = game_data();
        let fit = |states: &[(&'static str, &[u32])]| {
            data.map_fit(states.iter().map(|(region, provinces)| {
                let provinces = provinces.iter().filter_map(|id| ProvinceId::new(*id));
                (*region, provinces)
            }))
        };
        // Two countries can each have a part of a region
        let whole = [("STATE_A", &[1][..]), ("STATE_A", &[2]), ("STATE_B", &[3])];
        assert_eq!(fit(&whole), MapFit::Same);
        assert_eq!(
            fit(&[("STATE_A", &[1, 2]), ("STATE_C", &[3])]),
            MapFit::Numbers
        );
        assert_eq!(
            fit(&[("STATE_A", &[1]), ("STATE_B", &[2, 3])]),
            MapFit::Regions
        );
        assert_eq!(
            fit(&[("STATE_A", &[1]), ("STATE_C", &[2, 3])]),
            MapFit::None
        );
        assert_eq!(fit(&[]), MapFit::None);
    }

    #[test]
    fn a_revolt_is_named_after_its_country() {
        let revolt = CountryNameKeys {
            tag: "FRA",
            name: Some("generic_revolt_peasant"),
            adjective: None,
        };
        let data = game_data();
        assert_eq!(data.country_name(revolt), "French Peasant Revolt");
        assert_eq!(data.country_adjective(revolt), "French");
    }
}
