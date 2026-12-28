use crate::economy::Economy;
use crate::series::Record;
use crate::tables::short_name;
use crate::wars::{self, War};
use crate::{CountryNameKeys, GameData, MapFit};
use pdx_game_data::{ProvinceId, ProvinceKind, color_of_tag, readable_key};
use pdx_map::{GpuColor, R16, TopologyIndex};
use std::collections::HashMap;
use std::sync::Arc;
use vic3save::Vic3Date;
use vic3save::models::{
    Country, CountryId, CountryRank, CountryRanking, Gamestate, State, StateId,
};

/// A country by its place in [`World::countries`]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct CountryIdx(u16);

/// A state by its place in [`World::states`]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct StateIdx(u16);

macro_rules! row {
    ($name:ident) => {
        impl $name {
            pub(crate) fn new(row: usize) -> Self {
                Self(row as u16)
            }

            pub fn value(self) -> usize {
                usize::from(self.0)
            }
        }
    };
}
row!(CountryIdx);
row!(StateIdx);

/// The game files of the version of a save, or of the nearest version that has files. [`MapFit`]
/// tells how well their map fits the save.
#[derive(Debug, Default)]
pub struct GameBundle {
    pub data: GameData,
    pub topology: TopologyIndex,
}

/// The countries and states of a save on the day it was written, and the
/// figures of the countries since the start of the game.
#[derive(Debug)]
pub struct World {
    day: i32,
    pub(crate) game: Arc<GameBundle>,
    pub(crate) countries: Vec<CountryRow>,
    pub(crate) states: Vec<StateRow>,
    players: Vec<Player>,
    mods: Vec<String>,
    map_fit: MapFit,
    /// By map location. Empty without a map that fits.
    pub(crate) locations: Vec<Option<StateIdx>>,
    pub(crate) economy: Economy,
    pub(crate) wars: Vec<War>,
}

/// A country that is not dead
#[derive(Debug)]
pub struct CountryRow {
    pub id: CountryId,
    pub tag: String,
    /// The name in the game, which goes on the map. Two countries can share it.
    pub plain_name: String,
    /// The name, with the overlord or the largest state where others have the
    /// same one: "Senegal (France)"
    pub name: String,
    /// The names of its earlier tags, oldest first
    pub former: Vec<String>,
    pub color: GpuColor,
    pub rank: CountryRank,
    /// The word for the rank, like "Great power"
    pub rank_name: String,
    /// From 1, sorted by rank and then by prestige. 0 without a ranking.
    pub position: u32,
    pub overlord: Option<Overlord>,
    pub people: i64,
    pub battalions: u32,
    pub(crate) record: Record,
    pub(crate) capital: Option<StateIdx>,
}

#[derive(Debug, Clone)]
pub struct Overlord {
    pub country: CountryIdx,
    /// What the subject is, like "Dominion"
    pub subject: String,
}

/// The part of a state region that one country owns
#[derive(Debug)]
pub struct StateRow {
    pub id: StateId,
    /// The name of the state in the culture of its people, like "Lwow"
    pub name: String,
    /// The name of the region, like "East Galicia"
    pub region: String,
    pub owner: CountryIdx,
    pub people: i64,
    pub radicals: i64,
    pub standard_of_living: Option<f64>,
}

#[derive(Debug)]
pub struct Player {
    pub name: String,
    pub country: CountryIdx,
}

/// Days since the year 0 in a calendar of 365 days a year, as the page counts
/// them
pub fn day_number(date: &Vic3Date) -> i32 {
    365 + Vic3Date::from_ymdh(1, 1, 1, 0).days_until(date)
}

impl World {
    pub fn new(save: &Gamestate<'_>, game: Arc<GameBundle>) -> Self {
        let provinces = |state: &State| {
            let ids = state.provinces.iter();
            let ids = ids.filter_map(|id| ProvinceId::new(id.value()));
            ids.collect::<Vec<_>>()
        };
        // Land that no country owns is in the map as well, so test all states.
        let all = save.states.values().map(|x| (x.region, provinces(x)));
        let map_fit = game.data.map_fit(all);
        let game = match map_fit {
            MapFit::None => Arc::new(GameBundle {
                data: game.data.without_world(),
                topology: TopologyIndex::default(),
            }),
            _ => game,
        };
        let rankings: HashMap<_, _> = save
            .country_rankings
            .iter()
            .map(|x| (x.country, x))
            .collect();
        let living = || {
            save.country_manager
                .database
                .iter()
                .filter(|(_, x)| !x.dead)
        };
        let country_rows: HashMap<_, _> = living()
            .enumerate()
            .map(|(row, (id, _))| (id, CountryIdx::new(row)))
            .collect();
        let owned = || {
            save.states
                .iter()
                .filter_map(|(id, state)| Some((id, state, *country_rows.get(&state.country?)?)))
        };
        let state_rows: HashMap<_, _> = owned()
            .enumerate()
            .map(|(row, (id, ..))| (id, StateIdx::new(row)))
            .collect();

        let mut countries: Vec<_> = living()
            .map(|(id, country)| {
                let ranking = rankings.get(&id).copied();
                let capital = country.capital.and_then(|x| state_rows.get(&x).copied());
                CountryRow::new(save, &game.data, id, country, ranking, capital)
            })
            .collect();

        let states: Vec<_> = owned()
            .map(|(id, state, owner)| {
                let region = match game.data.region_id(state.region) {
                    Some(region) => game.data.region(region).name.clone(),
                    None => readable_region(state.region),
                };
                let localized = state.naming_data.and_then(|x| x.localized_name);
                StateRow {
                    id,
                    name: game
                        .data
                        .state_name(localized)
                        .unwrap_or(&region)
                        .to_owned(),
                    region,
                    owner,
                    people: state.pop_statistics.people(),
                    radicals: state.pop_statistics.population_radicals.0,
                    standard_of_living: state.pop_statistics.standard_of_living(),
                }
            })
            .collect();

        for pact in save.pacts.values() {
            let Some(subject) = game.data.subject_name(pact.action) else {
                continue;
            };
            let row = |id| country_rows.get(&id).copied();
            let (Some(overlord), Some(country)) =
                (row(pact.targets.first), row(pact.targets.second))
            else {
                continue;
            };
            countries[country.value()].overlord = Some(Overlord {
                country: overlord,
                subject: sentence_case(subject),
            });
            let of = |id| save.country_manager.database.get(id);
            let prefixed = of(pact.targets.second)
                .and_then(|x| x.dynamic_name)
                .is_some_and(|x| x.use_overlord_prefix);
            if prefixed && let Some(overlord) = of(pact.targets.first) {
                let adjective = game.data.country_adjective(name_keys(overlord));
                let name = &mut countries[country.value()].plain_name;
                *name = format!("{adjective} {name}");
            }
        }

        for unit in save.combat_units.values() {
            if let Some(row) = unit.country.and_then(|x| country_rows.get(&x)) {
                countries[row.value()].battalions += 1;
            }
        }
        tell_apart(&mut countries, &states);

        let now = save.players.values().map(|x| (x.user, x.country));
        let mut playing: Vec<_> = now.collect();
        if playing.is_empty() {
            let previous = save.previous_played.iter();
            playing.extend(previous.map(|x| (x.name, x.country)));
        }
        let players = playing.into_iter().filter_map(|(name, country)| {
            Some(Player {
                name: name.to_owned(),
                country: *country_rows.get(&country)?,
            })
        });
        let players = players.collect();

        let locations = match map_fit {
            MapFit::None => Vec::new(),
            _ => {
                let land = save.states.iter().map(|(id, state)| {
                    let row = state_rows.get(&id).copied();
                    (state.region, provinces(state), row)
                });
                locate(&game.data, map_fit, land)
            }
        };

        let mut world = World {
            day: day_number(&save.metadata.game_date),
            game,
            countries,
            states,
            players,
            mods: save.metadata.mods.iter().map(|x| (*x).to_owned()).collect(),
            map_fit,
            locations,
            economy: Economy::default(),
            wars: Vec::new(),
        };
        world.economy = Economy::new(save, &world, &state_rows);
        world.wars = wars::running_wars(save, &world, |id| country_rows.get(&id).copied());
        world
    }

    /// The names of the mods that the save was played with
    pub fn mods(&self) -> &[String] {
        &self.mods
    }

    /// The day the save was written
    pub fn day(&self) -> i32 {
        self.day
    }

    pub fn countries(&self) -> impl Iterator<Item = (CountryIdx, &CountryRow)> {
        let rows = self.countries.iter().enumerate();
        rows.map(|(row, country)| (CountryIdx::new(row), country))
    }

    pub fn country(&self, country: CountryIdx) -> &CountryRow {
        &self.countries[country.value()]
    }

    pub fn country_at(&self, row: usize) -> Option<CountryIdx> {
        (row < self.countries.len()).then(|| CountryIdx::new(row))
    }

    pub fn states(&self) -> impl Iterator<Item = (StateIdx, &StateRow)> {
        let rows = self.states.iter().enumerate();
        rows.map(|(row, state)| (StateIdx::new(row), state))
    }

    pub fn state(&self, state: StateIdx) -> &StateRow {
        &self.states[state.value()]
    }

    pub fn state_at(&self, row: usize) -> Option<StateIdx> {
        (row < self.states.len()).then(|| StateIdx::new(row))
    }

    /// In the order of the save. Two can share a country.
    pub fn players(&self) -> &[Player] {
        &self.players
    }

    pub fn is_played(&self, country: CountryIdx) -> bool {
        self.players.iter().any(|x| x.country == country)
    }

    /// Do two or more countries have a player?
    pub fn is_multiplayer(&self) -> bool {
        let mut countries = self.players.iter().map(|x| x.country);
        let first = countries.next();
        countries.any(|x| Some(x) != first)
    }

    pub fn map_fit(&self) -> MapFit {
        self.map_fit
    }

    pub fn state_on_map(&self, location: R16) -> Option<StateIdx> {
        *self.locations.get(usize::from(location.value()))?
    }
}

impl CountryRow {
    fn new(
        save: &Gamestate<'_>,
        game: &GameData,
        id: CountryId,
        country: &Country<'_>,
        ranking: Option<&CountryRanking>,
        capital: Option<StateIdx>,
    ) -> Self {
        let tag = country.definition;
        let name = game.country_name(name_keys(country));
        let mut former: Vec<_> = country
            .previous_definitions
            .iter()
            .filter(|x| **x != tag)
            .map(|tag| {
                game.country_name(CountryNameKeys {
                    tag,
                    name: None,
                    adjective: None,
                })
            })
            .filter(|x| *x != name)
            .collect();
        former.dedup();

        let dynamic = save.country_manager.dynamic_definitions.iter();
        let dynamic = dynamic.rev().find(|(x, _)| *x == tag).map(|(_, x)| x.color);
        let color = country.map_color.or(dynamic).map(|x| GpuColor::from(x.0));
        let color = color.or_else(|| Some(game.country(tag)?.color().into()));

        let rank = ranking.map_or(CountryRank::Other, |x| x.rank);
        CountryRow {
            id,
            tag: tag.to_owned(),
            name: String::new(),
            plain_name: name,
            former,
            color: color.unwrap_or_else(|| color_of_tag(tag).into()),
            rank,
            rank_name: sentence_case(&game.rank_name(rank_key(rank))),
            position: ranking.map_or(0, |x| x.position),
            overlord: None,
            people: country.pop_statistics.people(),
            battalions: 0,
            record: Record::new(
                country,
                day_number(&save.metadata.game_date),
                ranking.map_or(f64::NAN, |x| x.prestige),
                save.country_manager.timeline(id).as_ref(),
            ),
            capital,
        }
    }
}

/// The state of each map location. `states` gives the region, the provinces and the row of each
/// state.
///
/// The provinces of the save can have other numbers than those of the map. But every version
/// numbers the provinces of a region one after another, so if a region has as many provinces in the
/// save as on the map, they match in order. If the counts differ, [`MapFit::Numbers`] uses the
/// numbers of the save, and [`MapFit::Regions`] gives the whole region to the state with the most
/// provinces in it.
fn locate<'a>(
    data: &GameData,
    map_fit: MapFit,
    states: impl Iterator<Item = (&'a str, Vec<ProvinceId>, Option<StateIdx>)>,
) -> Vec<Option<StateIdx>> {
    let mut regions: HashMap<_, Vec<_>> = HashMap::new();
    for (region, provinces, state) in states {
        let provinces = provinces.into_iter().map(|x| (x.location(), state));
        regions.entry(region).or_default().extend(provinces);
    }
    let mut on_map: HashMap<_, Vec<_>> = HashMap::new();
    for (location, province) in data.provinces().iter().enumerate() {
        if province.kind == ProvinceKind::Land {
            let region = on_map.entry(province.region).or_default();
            region.push(R16::new(location as u16));
        }
    }

    let mut locations = vec![None; data.provinces().len()];
    let mut set = |location: R16, state| {
        let province = data.province(location);
        if province.is_some_and(|x| x.kind == ProvinceKind::Land) {
            locations[usize::from(location.value())] = state;
        }
    };
    let mut same = Vec::new();
    for (key, mut provinces) in regions {
        let region = data.region_id(key).and_then(|x| on_map.get(&Some(x)));
        provinces.sort_unstable();
        match region {
            _ if map_fit == MapFit::Same => same.extend(provinces),
            Some(region) if region.len() == provinces.len() => {
                let states = provinces.into_iter().map(|x| x.1);
                same.extend(region.iter().copied().zip(states));
            }
            _ if map_fit == MapFit::Numbers => {
                for (location, state) in provinces {
                    set(location, state);
                }
            }
            Some(region) => {
                let mut counts: HashMap<_, usize> = HashMap::new();
                for (_, state) in provinces {
                    *counts.entry(state).or_default() += 1;
                }
                let largest = counts.into_iter().max_by_key(|(x, count)| (*count, *x));
                same.extend(region.iter().map(|x| (*x, largest.and_then(|x| x.0))));
            }
            None => {}
        }
    }
    for (location, state) in same {
        set(location, state);
    }
    locations
}

/// Give each country a name that no other has.
fn tell_apart(countries: &mut [CountryRow], states: &[StateRow]) {
    let mut largest: Vec<Option<&StateRow>> = vec![None; countries.len()];
    for state in states {
        let largest = &mut largest[state.owner.value()];
        if largest.is_none_or(|x| state.people > x.people) {
            *largest = Some(state);
        }
    }
    let mut same_name: HashMap<String, Vec<usize>> = HashMap::new();
    for (row, country) in countries.iter_mut().enumerate() {
        // The game files name no country that the game makes during play. A country of a mod keeps
        // its tag, by which players know it.
        let is_made = matches!(country.tag.as_bytes(), [b'D', b'0'..=b'9', b'0'..=b'9']);
        if is_made && country.plain_name == country.tag {
            country.plain_name = match largest[row] {
                Some(state) => format!("Unnamed country, {}", state.name),
                None => "Unnamed country".to_owned(),
            };
        }
        country.name = country.plain_name.clone();
        let rows = same_name.entry(country.plain_name.clone());
        rows.or_default().push(row);
    }

    for mut rows in same_name.into_values().filter(|x| x.len() > 1) {
        let overlord = |row: &usize| countries[*row].overlord.as_ref().map(|x| x.country);
        let mut overlords: Vec<_> = rows.iter().filter_map(overlord).collect();
        overlords.sort_unstable();
        overlords.dedup();
        if overlords.len() == rows.len() {
            for row in rows {
                if let Some(overlord) = &countries[row].overlord {
                    let of = &countries[overlord.country.value()].plain_name;
                    countries[row].name = format!("{} ({})", countries[row].name, short_name(of));
                }
            }
        } else {
            // The one with the most people keeps the plain name
            rows.sort_by_key(|row| std::cmp::Reverse(countries[*row].people));
            for row in rows.into_iter().skip(1) {
                if let Some(state) = largest[row] {
                    countries[row].name = format!("{} ({})", countries[row].name, state.name);
                }
            }
        }
    }
}

fn name_keys<'a>(country: &Country<'a>) -> CountryNameKeys<'a> {
    CountryNameKeys {
        tag: country.definition,
        name: country.dynamic_name.and_then(|x| x.dynamic_country_name),
        adjective: country
            .dynamic_name
            .and_then(|x| x.dynamic_country_adjective),
    }
}

/// "Great Power" as "Great power"
fn sentence_case(name: &str) -> String {
    let mut name = name.to_lowercase();
    if let Some(first) = name.get_mut(..1) {
        first.make_ascii_uppercase();
    }
    name
}

/// `STATE_EAST_GALICIA` as "East galicia", for a region that the game files lack
fn readable_region(key: &str) -> String {
    let key = key.strip_prefix("STATE_").unwrap_or(key);
    readable_key(&key.to_ascii_lowercase())
}

fn rank_key(rank: CountryRank) -> &'static str {
    match rank {
        CountryRank::GreatPower => "great_power",
        CountryRank::MajorPower => "major_power",
        CountryRank::MinorPower => "minor_power",
        CountryRank::InsignificantPower => "insignificant_power",
        CountryRank::UnrecognizedMajorPower => "unrecognized_major_power",
        CountryRank::UnrecognizedRegionalPower => "unrecognized_regional_power",
        CountryRank::UnrecognizedPower => "unrecognized_power",
        CountryRank::DecentralizedPower => "decentralized_power",
        CountryRank::Other => "",
    }
}
