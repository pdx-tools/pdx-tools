use pdx_game_data::{GAME_DATA_ENTRY, GameDataError, Names, ProvinceId, ProvinceKind, read_entry};
use pdx_map::{R16, Rgb, TopologyIndex};
use std::borrow::Cow;
use std::collections::BTreeSet;

/// The entry of `game.zip` that holds the [`TopologyIndex`] of the map
pub const TOPOLOGY_ENTRY: &str = "topology.bin";

/// Which map locations touch, from the `game.zip` of a game version. Those
/// across a strait do not.
pub(crate) fn read_topology(zip: &[u8]) -> Result<TopologyIndex, GameDataError> {
    read_entry(zip, TOPOLOGY_ENTRY)
}

/// What a save needs from the game files of its version
#[derive(Debug, bitcode::Encode, bitcode::Decode)]
pub struct GameData {
    /// By map location
    pub(crate) provinces: Vec<Province>,
    /// Sorted by id
    pub(crate) states: Vec<State>,
    /// The provinces with a name of their own, sorted
    pub(crate) cities: Vec<(ProvinceId, String)>,
    /// Colors of tags and cosmetic tags, sorted by key
    pub(crate) colors: Vec<(String, [u8; 3])>,
    /// Names of tags and cosmetic tags, alone and with an ideology or another
    /// suffix
    pub(crate) country_names: Names,
    /// Keys of the flags in the order of the atlases, sorted
    pub(crate) flags: Vec<String>,
    /// Keys
    pub(crate) ideologies: Vec<String>,
    pub(crate) resource_names: Names,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub(crate) struct Province {
    pub kind: ProvinceKind,
    /// `None` for sea. A lake can be in a state.
    pub state: Option<StateId>,
}

#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, bitcode::Encode, bitcode::Decode,
)]
pub(crate) struct StateId(u16);

impl StateId {
    pub const fn new(id: u16) -> Self {
        Self(id)
    }

    pub const fn value(self) -> u16 {
        self.0
    }
}

#[derive(Debug, PartialEq, Eq, bitcode::Encode, bitcode::Decode)]
pub(crate) struct State {
    pub id: StateId,
    pub name: String,
}

/// A page loads only the atlases that hold one of its flags, so each has few
pub const FLAGS_PER_ATLAS: usize = 128;

/// Where a flag is in the atlases `flags/flags-NN.webp` of the version. All
/// flags have the same size, 82 by 52 pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct Flag {
    /// The number in the name of the file
    pub atlas: u16,
    /// How many flags the atlas has in a row
    pub columns: u16,
    pub column: u16,
    pub row: u16,
}

/// The fields of a country in the save that give its name, color, and flag
#[derive(Debug, Clone, Copy)]
pub(crate) struct CountryIdentity<'a> {
    pub tag: &'a str,
    pub cosmetic_tag: Option<&'a str>,
    /// The tag from which a country of a civil war, such as `D01`, split off
    pub original_tag: Option<&'a str>,
    /// `politics.ruling_party`
    pub ideology: Option<&'a str>,
    pub subject: Option<Subject<'a>>,
}

/// What a country is to its overlord. Manchuria is "Manchukuo" only as an
/// imperial protectorate of Japan.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Subject<'a> {
    /// `first` of the `puppet` relation in which the country is `second`
    pub overlord: &'a str,
    /// `autonomy_state.current_state` of the country. The relation has an
    /// `autonomy_state` too, but keeps an old level after a change.
    pub autonomy: &'a str,
}

impl<'a> CountryIdentity<'a> {
    fn tags(self) -> impl Iterator<Item = &'a str> {
        [self.cosmetic_tag, Some(self.tag), self.original_tag]
            .into_iter()
            .flatten()
    }

    /// The keys that the game files can have for the country, from the most to
    /// the least specific
    fn keys(self) -> Vec<String> {
        let mut keys = Vec::new();
        for tag in self.tags() {
            if let Some(Subject { overlord, autonomy }) = self.subject {
                // `ALB_ITA_fascism_subject` is for every autonomy
                for level in [autonomy, "subject"] {
                    keys.extend(
                        self.ideology
                            .map(|x| format!("{tag}_{overlord}_{x}_{level}")),
                    );
                    keys.push(format!("{tag}_{overlord}_{level}"));
                    keys.extend(self.ideology.map(|x| format!("{tag}_{x}_{level}")));
                    keys.push(format!("{tag}_{level}"));
                }
            }
            keys.extend(self.ideology.map(|x| format!("{tag}_{x}")));
            keys.push(tag.to_owned());
        }
        keys
    }
}

impl GameData {
    /// Read the `game.zip` of a game version
    pub fn read(zip: &[u8]) -> Result<Self, GameDataError> {
        read_entry(zip, GAME_DATA_ENTRY)
    }

    /// Does the map have the states and the provinces of the save?
    ///
    /// The provinces are the keys of `weather.provinces`. The save also has
    /// `provinces`, but leaves out those where nothing happened. When this is
    /// false, the save is from a version or a mod with another map.
    pub(crate) fn matches_save(
        &self,
        states: impl IntoIterator<Item = StateId>,
        provinces: impl IntoIterator<Item = ProvinceId>,
    ) -> bool {
        let states: BTreeSet<_> = states.into_iter().collect();
        let provinces: BTreeSet<_> = provinces.into_iter().map(ProvinceId::value).collect();
        states.into_iter().eq(self.states.iter().map(|x| x.id))
            && provinces.into_iter().eq(1..=self.provinces.len() as u16)
    }

    pub(crate) fn province(&self, location: R16) -> Option<&Province> {
        self.provinces.get(usize::from(location.value()))
    }

    /// The provinces in the order of their map locations
    pub(crate) fn provinces(&self) -> &[Province] {
        &self.provinces
    }

    pub(crate) fn state(&self, id: StateId) -> Option<&State> {
        let index = self.states.binary_search_by_key(&id, |x| x.id).ok()?;
        Some(&self.states[index])
    }

    /// The name of the city in a province, like "Berlin"
    pub(crate) fn city(&self, province: ProvinceId) -> Option<&str> {
        let index = self
            .cities
            .binary_search_by_key(&province, |(id, _)| *id)
            .ok()?;
        Some(&self.cities[index].1)
    }

    /// Whether the game files have the cosmetic tag of the country, or it has
    /// none. Some change only the flag or the color, and have no name.
    pub(crate) fn has_cosmetic_tag(&self, country: CountryIdentity<'_>) -> bool {
        let Some(tag) = country.cosmetic_tag else {
            return true;
        };
        let cosmetic = CountryIdentity {
            tag,
            cosmetic_tag: None,
            original_tag: None,
            ..country
        };
        cosmetic.keys().iter().any(|key| {
            self.country_names.get(key).is_some()
                || self.flags.binary_search(key).is_ok()
                || self.colors.binary_search_by(|(x, _)| x.cmp(key)).is_ok()
        })
    }

    /// The name of a country, like "German Reich"
    pub(crate) fn country_name(&self, country: CountryIdentity<'_>) -> Option<String> {
        let keys = country.keys();
        let name = keys.iter().find_map(|key| self.country_names.get(key));
        name.map(str::to_owned)
    }

    /// The names that the country has now and would have under each other
    /// ideology, for search: "Germany" finds the German Reich. Without
    /// duplicates.
    pub(crate) fn all_country_names(&self, country: CountryIdentity<'_>) -> BTreeSet<&str> {
        self.ideologies
            .iter()
            .flat_map(|ideology| {
                CountryIdentity {
                    ideology: Some(ideology),
                    ..country
                }
                .keys()
            })
            .filter_map(|key| self.country_names.get(&key))
            .collect()
    }

    /// The map color of a country. A faction has its own in the save.
    pub(crate) fn country_color(&self, country: CountryIdentity<'_>) -> Option<Rgb> {
        country.keys().iter().find_map(|key| {
            let index = self.colors.binary_search_by(|(x, _)| x.cmp(key)).ok()?;
            Some(Rgb::from(self.colors[index].1))
        })
    }

    pub(crate) fn country_flag(&self, country: CountryIdentity<'_>) -> Option<Flag> {
        let index = country
            .keys()
            .iter()
            .find_map(|key| self.flags.binary_search(key).ok())?;
        let in_atlas = self
            .flags
            .chunks(FLAGS_PER_ATLAS)
            .nth(index / FLAGS_PER_ATLAS)?;
        // The layout of a montage in pdx-assets
        let columns = (in_atlas.len() as f32).sqrt().ceil() as usize;
        let cell = index % FLAGS_PER_ATLAS;
        Some(Flag {
            atlas: (index / FLAGS_PER_ATLAS) as u16,
            columns: columns as u16,
            column: (cell % columns) as u16,
            row: (cell / columns) as u16,
        })
    }

    pub(crate) fn resource_name<'a>(&'a self, key: &'a str) -> Cow<'a, str> {
        self.resource_names.get_or_key(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_save_with_a_part_of_the_states_or_provinces_does_not_match() {
        let province = Province {
            kind: ProvinceKind::Land,
            state: None,
        };
        let state = |id| State {
            id: StateId::new(id),
            name: String::new(),
        };
        let data = GameData {
            provinces: vec![province; 3],
            states: vec![state(1), state(4)],
            cities: Vec::new(),
            colors: Vec::new(),
            country_names: Names::default(),
            flags: Vec::new(),
            ideologies: Vec::new(),
            resource_names: Names::default(),
        };
        let matches = |states: &[u16], provinces: &[u32]| {
            data.matches_save(
                states.iter().map(|id| StateId::new(*id)),
                provinces.iter().filter_map(|id| ProvinceId::new(*id)),
            )
        };
        assert!(matches(&[4, 1], &[3, 1, 2]));
        assert!(!matches(&[1], &[1, 2, 3]));
        assert!(!matches(&[1, 4], &[1, 2]));
        assert!(!matches(&[1, 4, 5], &[1, 2, 3]));
    }

    #[test]
    fn a_civil_war_country_takes_the_name_of_the_tag_it_split_from() {
        let names = [
            ("SPR", "Spain"),
            ("SPR_fascism", "Nationalist Spain"),
            ("SPR_civil_war", "Republican Spain"),
            ("SPRX", "Other"),
        ];
        let names = Names::from_iter(names.map(|(key, name)| (key.to_owned(), name.to_owned())));
        let country = CountryIdentity {
            tag: "D01",
            cosmetic_tag: None,
            original_tag: Some("SPR"),
            ideology: Some("fascism"),
            subject: None,
        };
        let name = |x: CountryIdentity<'_>| x.keys().iter().find_map(|key| names.get(key));
        assert_eq!(name(country), Some("Nationalist Spain"));

        let neutral = CountryIdentity {
            ideology: Some("neutrality"),
            ..country
        };
        assert_eq!(name(neutral), Some("Spain"));

        let cosmetic = CountryIdentity {
            cosmetic_tag: Some("SPR_civil_war"),
            ..country
        };
        assert_eq!(name(cosmetic), Some("Republican Spain"));
    }

    #[test]
    fn a_subject_takes_the_name_that_its_overlord_and_autonomy_give_it() {
        let names = [
            ("CAN_UK_autonomy_dominion", "Dominion of Canada"),
            ("CAN_democratic", "Canada"),
            ("FRA_GER_autonomy_puppet", "German France"),
            ("FRA_GER_fascism_autonomy_puppet", "Vichy France"),
            ("FRA_ITA_fascism_subject", "Italian France"),
            ("FRA_fascism", "Nation Française"),
        ];
        let names = Names::from_iter(names.map(|(key, name)| (key.to_owned(), name.to_owned())));
        let name = |x: CountryIdentity<'_>| x.keys().iter().find_map(|key| names.get(key));

        let vichy = CountryIdentity {
            tag: "D01",
            cosmetic_tag: None,
            original_tag: Some("FRA"),
            ideology: Some("fascism"),
            subject: Some(Subject {
                overlord: "GER",
                autonomy: "autonomy_puppet",
            }),
        };
        assert_eq!(name(vichy), Some("Vichy France"));
        let neutral = CountryIdentity {
            ideology: Some("neutrality"),
            ..vichy
        };
        assert_eq!(name(neutral), Some("German France"));
        let of_another = CountryIdentity {
            subject: Some(Subject {
                overlord: "ITA",
                autonomy: "autonomy_puppet",
            }),
            ..vichy
        };
        assert_eq!(name(of_another), Some("Italian France"));

        let canada = CountryIdentity {
            tag: "CAN",
            cosmetic_tag: Some("CAN_UK"),
            original_tag: None,
            ideology: Some("democratic"),
            subject: Some(Subject {
                overlord: "ENG",
                autonomy: "autonomy_dominion",
            }),
        };
        assert_eq!(name(canada), Some("Dominion of Canada"));
    }
}
