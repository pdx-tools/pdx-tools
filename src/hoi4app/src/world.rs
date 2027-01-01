//! A save as the pages and the map read it: its countries, the sides that they
//! are on, their wars, and who holds each province.

use crate::date::day_of;
use crate::fit::Borders;
use crate::game_data::{CountryIdentity, StateId, Subject, read_topology};
use crate::war::{self, Pair, War};
use crate::{Flag, GameData, GameDate};
use hoi4save::CountryTag;
use hoi4save::models::{self, FactoryReport, Hoi4Save};
use jomini::common::Date;
use pdx_game_data::{GameDataError, ProvinceId, ProvinceKind, color_of_tag, readable_key};
use pdx_map::{R16, Rgb, TopologyIndex};
use std::borrow::Cow;
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

/// The steps from a subject to an overlord in a faction
const OVERLORDS: usize = 4;
/// A report older than this is of a country that is gone.
const REPORT_DAYS: i32 = 21;

/// The `game.zip` of a game version
#[derive(Debug)]
pub struct GameFiles {
    pub(crate) data: GameData,
    pub(crate) topology: TopologyIndex,
}

impl GameFiles {
    pub fn read(zip: &[u8]) -> Result<Self, GameDataError> {
        Ok(Self {
            data: GameData::read(zip)?,
            topology: read_topology(zip)?,
        })
    }
}

/// The place of a country in the save, which is the row of its figures
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) struct CountryIdx(u16);

impl CountryIdx {
    pub fn new(index: usize) -> Self {
        Self(index as u16)
    }

    pub fn index(self) -> usize {
        usize::from(self.0)
    }

    pub fn row(self) -> u32 {
        u32::from(self.0)
    }
}

/// A faction, or a country outside every faction with its subjects
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub(crate) enum Side {
    /// In the order of the save
    Faction(u16),
    Country(CountryIdx),
}

#[derive(Debug)]
pub(crate) struct Faction {
    pub name: String,
    pub color: Rgb,
}

#[derive(Debug)]
pub(crate) struct Country {
    pub tag: CountryTag,
    pub name: String,
    /// The name is a key of the save, as a mod can have given the country
    /// another name than the game files do.
    pub is_named_by_key: bool,
    /// All that search finds it by: its tag, its users, and all names that the
    /// game files have for the tag
    pub names: Vec<String>,
    pub color: Rgb,
    pub flag: Option<Flag>,
    /// The users that play it
    pub players: Vec<String>,
    pub faction: Option<u16>,
    pub joined: Option<Date>,
    pub overlord: Option<CountryIdx>,
    pub side: Side,
    pub is_major: bool,
    /// When it capitulated, while another country holds its first capital. A
    /// country that got it back keeps the date in the save.
    pub capitulated: Option<Date>,
    /// Whether it holds a province, or a whole state in a save whose map is
    /// not that of the game files
    pub has_land: bool,
    /// Oldest first
    pub reports: Vec<FactoryReport>,
    /// In the states that it controls, damaged ones too
    pub held: Factories,
    /// In the states that it owns, damaged ones too
    pub owned_factories: u32,
    /// Its own land by who holds it
    pub lost_land: BTreeMap<CountryIdx, LostLand>,
    pub divisions: u32,
    pub men: u32,
    pub men_needed: u32,
    pub planes: u32,
    pub ships: u32,
    pub made: Made,
    pub fuel: f64,
    pub max_fuel: f64,
    /// What its production lines lack, the most first
    pub missing: Vec<(String, f64)>,
}

#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct Factories {
    pub civilian: u32,
    pub military: u32,
    pub dockyards: u32,
}

impl Factories {
    pub fn total(self) -> u32 {
        self.civilian + self.military + self.dockyards
    }
}

/// Pieces of equipment since the start of the game
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct Made {
    pub tanks: f64,
    pub fighters: f64,
    pub artillery: f64,
    pub infantry: f64,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub(crate) struct LostLand {
    /// Provinces, or states when the save has no map
    pub places: u32,
    pub factories: u32,
}

impl Country {
    /// Whether it still does something: a government in exile has divisions and no land.
    pub fn is_active(&self) -> bool {
        self.has_land || self.divisions > 0
    }

    /// The report that says what the country has on `day`
    pub fn report(&self, day: Date) -> Option<&FactoryReport> {
        let next = self.reports.partition_point(|x| day_of(x.date) <= day);
        let report = &self.reports[next.checked_sub(1)?];
        (day_of(report.date).days_until(&day) < REPORT_DAYS).then_some(report)
    }
}

/// Who holds and who owns the land, by map location. Water has neither.
#[derive(Debug)]
pub(crate) struct Land {
    pub holders: Vec<Option<CountryIdx>>,
    pub owners: Vec<Option<CountryIdx>>,
}

impl Land {
    pub fn holder(&self, location: R16) -> Option<CountryIdx> {
        *self.holders.get(usize::from(location.value()))?
    }

    pub fn owner(&self, location: R16) -> Option<CountryIdx> {
        *self.owners.get(usize::from(location.value()))?
    }

    /// The land that another map has in common with the save. `None` when that
    /// map has nothing to do with it.
    fn on_other_map(mut self, game: &GameFiles) -> Option<Self> {
        let locations = (0..self.owners.len()).map(|x| R16::new(x as u16));
        let state_of = |x| game.data.province(x)?.state;
        let borders = Borders::read(&game.topology, locations, state_of, |x| self.owner(x));
        if !borders.fit() {
            return None;
        }
        if let Some(first) = borders.first_moved() {
            let land = self.holders.iter_mut().zip(&mut self.owners);
            for ((holder, owner), province) in land.zip(game.data.provinces()) {
                if province.state >= Some(first) {
                    (*holder, *owner) = (None, None);
                }
            }
        }
        Some(self)
    }

    fn read(save: &Hoi4Save, data: &GameData, index: &TagIndex) -> Self {
        let mut land = Land {
            holders: Vec::with_capacity(data.provinces().len()),
            owners: Vec::with_capacity(data.provinces().len()),
        };
        for (location, province) in data.provinces().iter().enumerate() {
            let owner = province
                .state
                .filter(|_| province.kind == ProvinceKind::Land)
                .and_then(|id| {
                    save.states
                        .get(&models::StateId::new(id.value().into())?)?
                        .owner
                })
                .and_then(|tag| index.get(tag));
            let holder = models::ProvinceId::new(location as u32 + 1)
                .and_then(|id| index.get(save.provinces.get(&id)?.controller?))
                .filter(|_| province.kind == ProvinceKind::Land);
            land.holders.push(holder.or(owner));
            land.owners.push(owner);
        }
        land
    }
}

struct TagIndex(HashMap<CountryTag, CountryIdx>);

impl TagIndex {
    fn get(&self, tag: CountryTag) -> Option<CountryIdx> {
        self.0.get(&tag).copied()
    }
}

/// The save writes "Operation Postern v1.20.2.1.0f3f (cd8b)". The game calls
/// that version 1.20.2.
pub fn version_number(raw: &str) -> Option<&str> {
    let number = raw.split(' ').find_map(|word| {
        let number = word.strip_prefix('v')?;
        let is_number = number.starts_with(|x: char| x.is_ascii_digit());
        is_number.then_some(number)
    })?;
    let end = number.match_indices('.').nth(2);
    Some(end.map_or(number, |(end, _)| &number[..end]))
}

/// Everything that the app shows of a save
#[derive(Debug)]
pub struct World {
    pub(crate) date: Date,
    pub(crate) campaign_id: Option<String>,
    pub(crate) version: Option<String>,
    pub(crate) mods: Vec<String>,
    pub(crate) game: Option<Arc<GameFiles>>,
    /// `None` when the map of the game files has nothing to do with the save,
    /// or there are none
    pub(crate) land: Option<Land>,
    /// Whether the save has the map of the game files. On another one, nothing
    /// is counted.
    pub(crate) is_own_map: bool,
    /// Those that the save has. A state of a mod can have the number of
    /// another one in the game files.
    state_names: HashMap<StateId, String>,
    city_names: HashMap<ProvinceId, String>,
    /// The value of the city in each province that has one
    pub(crate) victory_points: Vec<(ProvinceId, u32)>,
    pub(crate) factions: Vec<Faction>,
    pub(crate) countries: Vec<Country>,
    /// Whether the states have factories. The New Order has other buildings in
    /// their place.
    pub(crate) has_factories: bool,
    /// The country of the user that wrote the save
    pub(crate) host: Option<CountryIdx>,
    /// All countries at war with each other, also those whose war is left out
    pub(crate) pairs: Vec<Pair>,
    /// The costliest first
    pub(crate) wars: Vec<War>,
}

impl World {
    pub fn new(save: Hoi4Save, game: Option<Arc<GameFiles>>) -> Self {
        let index = TagIndex(
            (save.countries.iter().enumerate())
                .map(|(i, (tag, _))| (*tag, CountryIdx::new(i)))
                .collect(),
        );
        let data = game.as_ref().map(|x| &x.data);
        let is_own_map = data.is_some_and(|data| {
            data.matches_save(
                save.states.keys().map(|id| StateId::new(id.value() as u16)),
                (save.weather.provinces.iter()).filter_map(|id| ProvinceId::new(id.value())),
            )
        });
        let land = game.as_ref().and_then(|game| {
            let land = Land::read(&save, &game.data, &index);
            match is_own_map {
                true => Some(land),
                false => land.on_other_map(game),
            }
        });
        let names = data.filter(|x| has_known_countries(&save, x, land.is_some()));
        let mut countries = read_countries(&save, Known { data, names }, &index);
        if is_own_map && let Some(land) = &land {
            count_land(&mut countries, land);
        }
        let factions = save.factions.iter().map(|x| {
            let first = x.members.iter().find_map(|&tag| index.get(tag));
            let first = first.map(|x| &countries[x.index()]);
            let name = faction_name(x, first);
            Faction {
                color: x
                    .color
                    .map(Rgb::from)
                    .or_else(|| Some(first?.color))
                    .unwrap_or_else(|| color_of_tag(&name)),
                name,
            }
        });
        let factions = factions.collect();

        let date = day_of(save.date);
        let host = save.player;
        let host = host.and_then(|tag| index.get(tag));
        let (pairs, sunk) = war::read_conflicts(&save, |tag| index.get(tag));
        let topology = game.as_ref().map(|x| &x.topology);
        let wars = war::group_pairs(
            &pairs,
            &sunk,
            &countries,
            host.map(|x| countries[x.index()].side),
            land.as_ref().zip(topology),
            date,
        );

        let mut victory_points: Vec<_> = (save.provinces.iter())
            .filter(|(_, x)| x.victory_points > 0)
            .filter_map(|(id, x)| Some((ProvinceId::new(id.value())?, x.victory_points)))
            .collect();
        victory_points.sort_unstable();
        let state_names = (save.states.iter())
            .filter_map(|(id, x)| {
                Some((
                    StateId::new(id.value() as u16),
                    place_name(x.name.as_deref())?,
                ))
            })
            .collect();
        let city_names = (save.provinces.iter())
            .filter_map(|(id, x)| {
                Some((ProvinceId::new(id.value())?, place_name(x.name.as_deref())?))
            })
            .collect();

        Self {
            date,
            campaign_id: save.game_unique_id,
            version: (save.version.as_deref())
                .and_then(version_number)
                .map(str::to_owned),
            mods: save.mods,
            game,
            land,
            is_own_map,
            state_names,
            city_names,
            victory_points,
            factions,
            has_factories: (countries.iter()).any(|x| x.held.civilian + x.held.military > 0),
            countries,
            host,
            pairs,
            wars,
        }
    }

    pub(crate) fn country(&self, country: CountryIdx) -> &Country {
        &self.countries[country.index()]
    }

    pub(crate) fn countries(&self) -> impl Iterator<Item = (CountryIdx, &Country)> {
        (self.countries.iter().enumerate()).map(|(i, country)| (CountryIdx::new(i), country))
    }

    /// The faction of a side, or the country that stands alone
    pub(crate) fn side_name(&self, side: Side) -> &str {
        match side {
            Side::Faction(i) => &self.factions[usize::from(i)].name,
            Side::Country(country) => &self.country(country).name,
        }
    }

    pub(crate) fn side_color(&self, side: Side) -> Rgb {
        match side {
            Side::Faction(i) => self.factions[usize::from(i)].color,
            Side::Country(country) => self.country(country).color,
        }
    }

    /// The factions with land, that of the most countries first, then the
    /// countries at war outside them
    pub(crate) fn world_sides(&self) -> Vec<Side> {
        // A subject on the side of its overlord is no member itself.
        let size = |&i: &u16| {
            let countries = self.countries.iter();
            countries
                .filter(|x| x.side == Side::Faction(i) && x.has_land)
                .count()
        };
        let mut factions: Vec<_> = (0..self.factions.len() as u16).collect();
        factions.retain(|i| size(i) > 0);
        factions.sort_by_key(|i| Reverse(size(i)));
        let mut alone: Vec<_> = (self.wars.iter())
            .flat_map(|war| &war.sides)
            .map(|side| side.side)
            .filter(|side| matches!(side, Side::Country(_)))
            .collect();
        alone.sort_unstable();
        alone.dedup();
        (factions.into_iter().map(Side::Faction))
            .chain(alone)
            .collect()
    }

    /// The one country that users play. `None` in a game of several
    /// countries, and when it has no land.
    pub(crate) fn own_country(&self) -> Option<CountryIdx> {
        let mut played = (self.countries()).filter(|(_, x)| !x.players.is_empty());
        let (own, country) = played.next()?;
        (played.next().is_none() && country.has_land).then_some(own)
    }

    pub(crate) fn date(&self) -> GameDate {
        self.date.into()
    }

    pub(crate) fn has_map(&self) -> bool {
        self.land.is_some()
    }

    /// Whether a number of a place is the same place in the game files. A
    /// version of the game keeps the numbers of the one before it.
    pub(crate) fn has_known_places(&self) -> bool {
        self.is_own_map || self.mods.is_empty()
    }

    pub(crate) fn state_name(&self, id: StateId) -> Cow<'_, str> {
        let known = (self.game.as_ref()).filter(|_| self.has_known_places());
        (self.state_names.get(&id).map(String::as_str))
            .or_else(|| Some(known?.data.state(id)?.name.as_str()))
            .map_or_else(|| format!("State {}", id.value()).into(), Cow::from)
    }

    /// The name of the city in a province, like "Berlin"
    pub(crate) fn city_name(&self, province: ProvinceId) -> Option<&str> {
        let known = (self.game.as_ref()).filter(|_| self.has_known_places());
        (self.city_names.get(&province).map(String::as_str)).or_else(|| known?.data.city(province))
    }

    /// The name of the state stands in for that of a city without one.
    pub(crate) fn city_or_state_name(&self, province: ProvinceId) -> Option<Cow<'_, str>> {
        let state = || {
            self.game
                .as_ref()?
                .data
                .province(province.location())?
                .state
        };
        (self.city_name(province).map(Cow::from)).or_else(|| Some(self.state_name(state()?)))
    }
}

/// The save can have a key in place of a name, like `VICTORY_POINTS_678`, or a
/// text about spies with a key in it. No place has a name with an underscore.
fn place_name(name: Option<&str>) -> Option<String> {
    name.filter(|x| !x.contains('_')).map(str::to_owned)
}

/// Whether a tag is the same country in the game files. A mod that only adds to
/// the game keeps its ideologies and its map. One that has others gives most
/// tags a country with another name: Germany is not the German Reich.
fn has_known_countries(save: &Hoi4Save, data: &GameData, has_map: bool) -> bool {
    let mut parties = save.countries.iter().filter_map(|(_, x)| {
        let party = x.politics.as_ref()?.ruling_party.as_ref();
        party.filter(|x| !x.is_empty())
    });
    save.mods.is_empty() || (has_map && parties.all(|x| data.ideologies.contains(x)))
}

/// A faction without a name in the save has that of its template, whose key
/// says it too: `faction_template_axis`.
fn faction_name(faction: &models::Faction, first: Option<&Country>) -> String {
    if let Some(name) = &faction.name {
        return name.clone();
    }
    let template = faction.template.as_deref();
    match template.and_then(|x| x.strip_prefix("faction_template_")) {
        Some(key) => {
            let words = readable_key(key.strip_suffix("_faction").unwrap_or(key));
            let words = words.split(' ').map(readable_key);
            words.collect::<Vec<_>>().join(" ")
        }
        None => first.map_or_else(
            || "Faction".to_owned(),
            |x| format!("Faction of {}", x.name),
        ),
    }
}

/// What the game files say of the countries of a save
#[derive(Clone, Copy)]
struct Known<'a> {
    data: Option<&'a GameData>,
    /// The same, or `None` where a tag can be another country in the save
    names: Option<&'a GameData>,
}

fn read_countries(save: &Hoi4Save, known: Known<'_>, index: &TagIndex) -> Vec<Country> {
    let mut overlords: HashMap<CountryIdx, CountryIdx> = HashMap::new();
    for (_, country) in &save.countries {
        for relation in &country.diplomacy.relations.subjects {
            if let (Some(overlord), Some(subject)) =
                (index.get(relation.overlord), index.get(relation.subject))
            {
                overlords.insert(subject, overlord);
            }
        }
    }
    let mut factions: HashMap<CountryIdx, u16> = HashMap::new();
    for (i, faction) in save.factions.iter().enumerate() {
        for member in faction.members.iter().filter_map(|&tag| index.get(tag)) {
            factions.insert(member, i as u16);
        }
    }

    let mut countries: Vec<_> = (save.countries.iter().enumerate())
        .map(|(i, (tag, country))| {
            let idx = CountryIdx::new(i);
            let overlord = overlords.get(&idx).copied();
            let identity = CountryIdentity {
                tag: tag.as_str(),
                cosmetic_tag: country.cosmetic_tag.as_deref(),
                original_tag: country.original_tag.as_ref().map(|x| x.as_str()),
                ideology: (country.politics.as_ref()).and_then(|x| x.ruling_party.as_deref()),
                subject: overlord.and_then(|overlord| {
                    Some(Subject {
                        overlord: save.countries[overlord.index()].0.as_str(),
                        autonomy: &country.diplomacy.autonomy_state.as_ref()?.current_state,
                    })
                }),
            };
            // A mod can form a country that the game does not have.
            let has_name = |x: &&GameData| save.mods.is_empty() || x.has_cosmetic_tag(identity);
            read_country(
                country,
                *tag,
                identity,
                Known {
                    names: known.names.filter(has_name),
                    ..known
                },
                overlord,
                factions.get(&idx).copied(),
                side_of(idx, &factions, &overlords),
            )
        })
        .collect();

    for wing in &save.air_wings {
        if let Some(idx) = index.get(wing.tag) {
            countries[idx.index()].planes += wing.count;
        }
    }
    for (&id, state) in &save.states {
        let buildings = &state.buildings;
        let factories = Factories {
            civilian: buildings.civilian_factories.level,
            military: buildings.military_factories.level,
            dockyards: buildings.dockyards.level,
        };
        let owner = state.owner.and_then(|x| index.get(x));
        let Some(holder) = state.controller.and_then(|x| index.get(x)).or(owner) else {
            continue;
        };
        countries[holder.index()].has_land = true;
        if save.countries[holder.index()].1.original_capital == Some(id) {
            countries[holder.index()].capitulated = None;
        }
        let held = &mut countries[holder.index()].held;
        held.civilian += factories.civilian;
        held.military += factories.military;
        held.dockyards += factories.dockyards;
        if let Some(owner) = owner {
            let country = &mut countries[owner.index()];
            country.owned_factories += factories.total();
            if owner != holder {
                let lost = country.lost_land.entry(holder).or_default();
                lost.factories += factories.total();
                lost.places += 1;
            }
        }
    }
    for (tag, player) in save.players() {
        if let Some(idx) = tag.and_then(|tag| index.get(tag)) {
            let country = &mut countries[idx.index()];
            country.players.push(player.user.clone());
            country.names.push(player.user.clone());
        }
    }
    countries
}

fn side_of(
    country: CountryIdx,
    factions: &HashMap<CountryIdx, u16>,
    overlords: &HashMap<CountryIdx, CountryIdx>,
) -> Side {
    let line = std::iter::successors(Some(country), |x| overlords.get(x).copied());
    let mut last = country;
    for at in line.take(OVERLORDS + 1) {
        if let Some(&faction) = factions.get(&at) {
            return Side::Faction(faction);
        }
        last = at;
    }
    Side::Country(last)
}

fn read_country(
    country: &models::Country,
    tag: CountryTag,
    identity: CountryIdentity<'_>,
    Known { data, names }: Known<'_>,
    overlord: Option<CountryIdx>,
    faction: Option<u16>,
    side: Side,
) -> Country {
    let reports = country.country_reports.as_ref();
    let divisions = &country.units.divisions;
    let lines = (country.production.military_lines.iter()).chain(&country.production.naval_lines);
    let mut missing: Vec<(String, f64)> = Vec::new();
    for need in lines.flat_map(|x| &x.resources).filter(|x| x.need > 0.0) {
        match missing.iter_mut().find(|(key, _)| *key == need.resource) {
            Some((_, sum)) => *sum += need.need,
            None => missing.push((need.resource.clone(), need.need)),
        }
    }
    // A line can lack a part of a unit.
    missing.retain(|(_, units)| *units >= 0.5);
    missing.sort_by(|a, b| b.1.total_cmp(&a.1));
    for (name, _) in &mut missing {
        *name = data.map_or_else(
            || readable_key(name),
            |x| x.resource_name(name).into_owned(),
        );
    }
    let made = reports.map(|x| &x.equipment_production);
    let name = names.and_then(|x| x.country_name(identity));
    // What the mod made of the country says nothing of what the game calls it.
    let identity_in_game = match name {
        Some(_) => identity,
        None => CountryIdentity {
            cosmetic_tag: None,
            original_tag: None,
            subject: None,
            ..identity
        },
    };
    let all_names = data
        .into_iter()
        .flat_map(|x| x.all_country_names(identity_in_game));
    Country {
        tag,
        is_named_by_key: name.is_none(),
        name: name.unwrap_or_else(|| tag.to_string()),
        names: all_names
            .map(str::to_owned)
            .chain([tag.to_string()])
            .collect(),
        color: data
            .and_then(|x| x.country_color(identity))
            .unwrap_or_else(|| color_of_tag(tag.as_str())),
        flag: names.and_then(|x| x.country_flag(identity)),
        players: Vec::new(),
        faction,
        joined: country.diplomacy.faction_join_date.map(day_of),
        overlord,
        side,
        is_major: country.major,
        capitulated: country.diplomacy.capitulated_date.map(day_of),
        has_land: false,
        reports: reports.map_or_else(Vec::new, |x| x.factories.clone()),
        held: Factories::default(),
        owned_factories: 0,
        lost_land: BTreeMap::new(),
        divisions: divisions.len() as u32,
        men: divisions.iter().map(|x| x.army_manpower.value).sum(),
        men_needed: divisions.iter().map(|x| x.army_manpower.need).sum(),
        planes: 0,
        ships: country.units.ships().count() as u32,
        made: made.map_or_else(Made::default, |x| Made {
            tanks: x.armor,
            fighters: x.fighter + x.heavy_fighter + x.interceptor,
            artillery: x.artillery,
            infantry: x.infantry,
        }),
        fuel: country.fuel_status.fuel,
        max_fuel: country.fuel_status.max_fuel,
        missing,
    }
}

/// With its own map, land is counted in provinces, and only a country that holds one
/// has land.
fn count_land(countries: &mut [Country], land: &Land) {
    for country in &mut *countries {
        country.has_land = false;
        for lost in country.lost_land.values_mut() {
            lost.places = 0;
        }
    }
    for (holder, owner) in land.holders.iter().zip(&land.owners) {
        let Some(holder) = *holder else { continue };
        countries[holder.index()].has_land = true;
        if let Some(owner) = owner.filter(|&x| x != holder) {
            let lost = countries[owner.index()].lost_land.entry(holder);
            lost.or_default().places += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::version_number;

    #[test]
    fn a_version_has_three_numbers() {
        let raw = "Operation Postern v1.20.2.1.0f3f (cd8b)";
        assert_eq!(version_number(raw), Some("1.20.2"));
        assert_eq!(version_number("Husky v1.10.8.8a99 (fbdb)"), Some("1.10.8"));
        assert_eq!(version_number("unknown"), None);
    }
}
