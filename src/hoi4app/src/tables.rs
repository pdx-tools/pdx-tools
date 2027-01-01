//! The figures of the pages, as rows. A figure that the save does not record is `None`.

use crate::color::ThemeColor;
use crate::date::day_of;
use crate::events::Event;
use crate::war::{War, WarSide, sorted};
use crate::world::{Country, CountryIdx, Side, World};
use crate::{Flag, GameDate};
use jomini::common::Date;
use pdx_game_data::ProvinceId;
use serde::Serialize;
use std::cmp::Reverse;

/// The save gives points to small places too, which few know.
const CITY_POINTS: u32 = 3;
/// Divisions with this part of their men are full enough.
const FILLED: f64 = 0.99;

/// The names of the game's own factions, as the map and the charts have room for them
const SHORT_NAMES: [(&str, &str, &str); 2] = [
    (
        "Greater East-Asian Co-Prosperity Sphere",
        "Co-Prosperity Sphere",
        "Co-Prosperity",
    ),
    (
        "Chinese United Front",
        "Chinese United Front",
        "United Front",
    ),
];

/// What the save is, and the rows that its pages show
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct SaveSummary {
    pub date: GameDate,
    /// Such as "1.20.2"
    pub version: Option<String>,
    /// The names of the mods that it was played with, in alphabetical order
    pub mods: Vec<String>,
    pub campaign_id: Option<String>,
    pub has_map: bool,
    /// Whether the save has the states and the provinces of the map. Without
    /// them, nothing is counted in provinces.
    pub is_own_map: bool,
    /// The country of the user that wrote the save
    pub host: Option<u32>,
    /// The one country that users play. `None` in a game of several
    /// countries, and when it has no land.
    pub own_country: Option<u32>,
    /// Whether `own_country` is at war, or without one, whether anybody is
    pub is_at_war: bool,
    /// The country at each place is the row that all other tables name.
    pub countries: Vec<CountryRow>,
    /// The costliest first
    pub wars: Vec<WarRow>,
    /// Oldest first, ten at most
    pub events: Vec<Event>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct CountryRow {
    pub row: u32,
    /// One tag can be two countries at two dates of a campaign, such as `D01`.
    pub tag: String,
    pub name: String,
    /// The name is the tag, as a mod can have given the country another name
    /// than the game files do.
    pub is_named_by_key: bool,
    pub color: ThemeColor,
    pub flag: Option<Flag>,
    /// The users that play it
    pub players: Vec<String>,
    /// The name of its faction
    pub faction: Option<String>,
    /// The number of the side that it is on in every war: its faction, that of
    /// its overlord, or a country that stands alone. Only for this save.
    pub side: u32,
    pub overlord: Option<u32>,
    /// `None` too when it got its first capital back
    pub capitulated: Option<GameDate>,
    pub has_land: bool,
    /// In the states that it controls, damaged ones too. `None` when a mod has
    /// other buildings in their place.
    pub factories: Option<u32>,
    pub divisions: u32,
    /// Men that it lost in the wars that still run
    pub lost: u32,
    /// Men that its enemies lost to it
    pub enemy_lost: u32,
}

/// A faction, or a country that is on no other side
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct SideRef {
    pub name: String,
    /// For a legend or the end of a line
    pub brief: String,
    pub color: ThemeColor,
    /// The row of the country that the side is, or `None` for a faction
    pub country: Option<u32>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct WarRow {
    pub row: u32,
    /// The names or tags of the two sides in a fixed order, such as `Allies|Axis`
    pub key: String,
    pub start: GameDate,
    /// The day from which the save names what was sunk, or `None` when that
    /// is the whole war
    pub sunk_since: Option<GameDate>,
    /// Left and right
    pub sides: [WarSideRow; 2],
    /// Those taken, also those that were lost again, by their points. Empty without its own map.
    pub cities: Vec<CityRow>,
}

/// Men, unless the name says another thing
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct WarSideRow {
    /// The [`CountryRow::side`] of its countries, also of those that the save
    /// has no losses of
    pub id: u32,
    pub side: SideRef,
    pub lost: u32,
    /// Provinces in states of others that the side took, or `None` without its own map
    pub taken: Option<u32>,
    /// Of those taken, the ones that the side holds
    pub held: Option<u32>,
    /// The one that lost most first
    pub members: Vec<MemberRow>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct MemberRow {
    /// The row of the country
    pub row: u32,
    pub lost: u32,
    pub enemy_lost: u32,
    /// Two members can take the same province, so these can add up to more
    /// than the side has.
    pub taken: Option<u32>,
    pub held: Option<u32>,
    pub ships_lost: u32,
    pub convoys_lost: u32,
    /// In its divisions, on every front
    pub men: u32,
    /// In its air wings, on every front
    pub planes: u32,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CityRow {
    pub location: u32,
    /// The name of its state when the game has none for the city
    pub name: String,
    pub points: u32,
    /// The brief name of the side that took it
    pub taken_by: String,
    /// The row of the country that holds it
    pub holder: u32,
}

/// The page of a country, without what its row says
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct CountryPage {
    /// The rows of its wars
    pub wars: Vec<u32>,
    /// The row of the enemy with whom most men were lost on both sides, and
    /// then of the one with the largest army
    pub main_enemy: Option<u32>,
    pub forces: Vec<Force>,
    /// Men that its divisions lack, or `None` when they are full or nearly so
    pub men_missing: Option<u32>,
    /// `None` when it has at least half of what it can store
    pub fuel: Option<FuelLeft>,
    /// What its production lines lack, the most first
    pub missing: Vec<MissingResource>,
    /// Its own land that others hold, by who does
    pub lost_land: Vec<LostLandRow>,
    /// Those with whom it exchanged losses or land
    pub enemies: Vec<EnemyRow>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum Figure {
    Divisions,
    Men,
    Planes,
    Ships,
    /// Factories in the states that the country controls, damaged ones too
    Civilian,
    Military,
    Dockyards,
    /// Pieces of equipment made since the campaign began. The same holds for
    /// the three after it.
    Tanks,
    Fighters,
    Artillery,
    Infantry,
}

impl Figure {
    const ALL: [Self; 11] = [
        Self::Divisions,
        Self::Men,
        Self::Planes,
        Self::Ships,
        Self::Civilian,
        Self::Military,
        Self::Dockyards,
        Self::Tanks,
        Self::Fighters,
        Self::Artillery,
        Self::Infantry,
    ];

    fn of(self, country: &Country) -> f64 {
        match self {
            Self::Divisions => country.divisions.into(),
            Self::Men => country.men.into(),
            Self::Planes => country.planes.into(),
            Self::Ships => country.ships.into(),
            Self::Civilian => country.held.civilian.into(),
            Self::Military => country.held.military.into(),
            Self::Dockyards => country.held.dockyards.into(),
            Self::Tanks => country.made.tanks,
            Self::Fighters => country.made.fighters,
            Self::Artillery => country.made.artillery,
            Self::Infantry => country.made.infantry,
        }
    }
}

/// A figure of a country beside that of its main enemy. One that both have
/// none of is left out.
#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct Force {
    pub figure: Figure,
    pub own: f64,
    /// `None` at peace
    pub enemy: Option<f64>,
    /// `None` when the country has none
    pub rank: Option<u32>,
}

#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct FuelLeft {
    pub left: f64,
    pub capacity: f64,
}

#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct MissingResource {
    pub name: String,
    pub units: f64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
pub struct LostLandRow {
    /// The row of the country that holds it
    pub row: u32,
    /// Provinces, or states without its own map
    pub places: u32,
    /// In the states of which it is the controller. `None` when a mod has other
    /// buildings in their place.
    pub factories: Option<u32>,
}

#[derive(Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct EnemyRow {
    /// The row of the enemy
    pub row: u32,
    /// Men that the country lost to it
    pub lost: u32,
    /// Men that it lost to the country
    pub enemy_lost: u32,
    /// Provinces in states of another side that the country took from it, or
    /// `None` without its own map
    pub taken: Option<u32>,
    /// Provinces in states of the country's side that it took, or `None`
    /// without its own map
    pub taken_from: Option<u32>,
}

/// Factories available, from the reports that each country makes every 14 days.
/// They can be fewer than those that a country holds: occupied land counts in
/// part and those that work for exports do not count, while trade and subjects
/// add some.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct FactoryChart {
    /// The last one is that of the save.
    pub dates: Vec<GameDate>,
    pub lines: Vec<FactoryLine>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify), tsify(missing_as_null))]
#[serde(rename_all = "camelCase")]
pub struct FactoryLine {
    pub side: SideRef,
    /// One for each of the last dates. It has fewer than there are dates
    /// when its first report is later.
    pub values: Vec<u32>,
}

impl World {
    pub fn summary(&self) -> SaveSummary {
        let own_country = self.own_country();
        let is_at_war = match own_country {
            Some(own) => {
                let side = self.country(own).side;
                self.wars.iter().any(|x| x.place_of(side).is_some())
                    || self.pairs.iter().any(|x| x.countries.contains(&own))
            }
            None => !self.wars.is_empty(),
        };
        SaveSummary {
            date: self.date(),
            version: self.version.clone(),
            campaign_id: self.campaign_id.clone(),
            mods: self.mods.clone(),
            has_map: self.has_map(),
            is_own_map: self.is_own_map,
            host: self.host.map(CountryIdx::row),
            own_country: own_country.map(CountryIdx::row),
            is_at_war,
            countries: (self.countries())
                .map(|(idx, country)| self.country_row(idx, country))
                .collect(),
            wars: (self.wars.iter().enumerate())
                .map(|(row, war)| self.war_row(row as u32, war))
                .collect(),
            events: self.events(),
        }
    }

    fn country_row(&self, idx: CountryIdx, country: &Country) -> CountryRow {
        let sides = self.wars.iter().flat_map(|war| &war.sides);
        let (lost, enemy_lost) = (sides.filter_map(|x| x.members.get(&idx)))
            .fold((0, 0), |(own, enemy), x| {
                (own + x.lost, enemy + x.enemy_lost)
            });
        CountryRow {
            row: idx.row(),
            tag: country.tag.to_string(),
            name: country.name.clone(),
            is_named_by_key: country.is_named_by_key,
            color: country.color.into(),
            flag: country.flag,
            players: country.players.clone(),
            faction: (country.faction).map(|x| self.side_ref(Side::Faction(x)).name),
            side: self.side_id(country.side),
            overlord: country.overlord.map(CountryIdx::row),
            capitulated: country.capitulated.map(GameDate::from),
            has_land: country.has_land,
            factories: self.has_factories.then_some(country.held.total()),
            divisions: country.divisions,
            lost,
            enemy_lost,
        }
    }

    /// The factions, then the countries
    fn side_id(&self, side: Side) -> u32 {
        match side {
            Side::Faction(i) => i.into(),
            Side::Country(country) => self.factions.len() as u32 + country.row(),
        }
    }

    pub(crate) fn side_ref(&self, side: Side) -> SideRef {
        let full = self.side_name(side);
        let short = SHORT_NAMES.iter().find(|(name, ..)| *name == full);
        let (name, brief) = short.map_or((full, full), |(_, name, brief)| (*name, *brief));
        SideRef {
            name: name.to_owned(),
            brief: brief.to_owned(),
            color: self.side_color(side).into(),
            country: match side {
                Side::Faction(_) => None,
                Side::Country(country) => Some(country.row()),
            },
        }
    }

    fn war_row(&self, row: u32, war: &War) -> WarRow {
        let keys = war.sides.each_ref().map(|x| match x.side {
            Side::Faction(_) => self.side_name(x.side),
            Side::Country(country) => self.country(country).tag.as_str(),
        });
        WarRow {
            row,
            key: sorted(keys).join("|"),
            start: war.start.into(),
            sunk_since: war.sunk_since.map(GameDate::from),
            sides: war.sides.each_ref().map(|x| self.war_side_row(x)),
            cities: self.cities_taken(war),
        }
    }

    fn war_side_row(&self, side: &WarSide) -> WarSideRow {
        let on_map = |count| self.is_own_map.then_some(count);
        let members = side.members.iter().map(|(&idx, member)| MemberRow {
            row: idx.row(),
            lost: member.lost,
            enemy_lost: member.enemy_lost,
            taken: on_map(member.taken.len() as u32),
            held: on_map(member.held),
            ships_lost: member.ships_lost,
            convoys_lost: member.convoys_lost,
            men: self.country(idx).men,
            planes: self.country(idx).planes,
        });
        let mut members: Vec<_> = members.collect();
        members.sort_by_key(|x| Reverse(x.lost));
        WarSideRow {
            id: self.side_id(side.side),
            side: self.side_ref(side.side),
            lost: side.lost,
            taken: on_map(side.taken.len() as u32),
            held: on_map(side.held),
            members,
        }
    }

    fn cities_taken(&self, war: &War) -> Vec<CityRow> {
        let Some(land) = self.land.as_ref().filter(|_| self.is_own_map) else {
            return Vec::new();
        };
        let city = |&(province, points): &(ProvinceId, u32)| {
            let taker = war.sides.iter().find(|x| x.taken.contains(&province))?;
            let location = province.location();
            Some(CityRow {
                location: location.value().into(),
                name: self.city_or_state_name(province)?.into_owned(),
                points,
                taken_by: self.side_ref(taker.side).brief,
                holder: land.holder(location)?.row(),
            })
        };
        let known = (self.victory_points.iter()).filter(|(_, points)| *points >= CITY_POINTS);
        let mut cities: Vec<_> = known.filter_map(city).collect();
        cities.sort_by_key(|x| Reverse(x.points));
        cities
    }

    /// The page of the country in this row, or `None` past the last one
    pub fn country_page(&self, row: u32) -> Option<CountryPage> {
        let idx = CountryIdx::new(row as usize);
        let country = self.countries.get(idx.index())?;

        let mut enemies: Vec<_> = (self.pairs.iter())
            .filter_map(|pair| {
                let at = pair.countries.iter().position(|&x| x == idx)?;
                let taken = |by: usize, is_own: bool| {
                    let land = self.land.as_ref().filter(|_| self.is_own_map)?;
                    let owners = pair.captured[by].iter();
                    let owners = owners.filter_map(|x| land.owner(x.location()));
                    let of_side = |x: &CountryIdx| self.country(*x).side == country.side;
                    Some(owners.filter(|x| of_side(x) == is_own).count() as u32)
                };
                Some(EnemyRow {
                    row: pair.countries[1 - at].row(),
                    lost: pair.lost[at],
                    enemy_lost: pair.lost[1 - at],
                    taken: taken(at, false),
                    taken_from: taken(1 - at, true),
                })
            })
            .collect();
        enemies.sort_by_key(|x| {
            let men = self.countries[x.row as usize].men;
            (Reverse(x.lost + x.enemy_lost), Reverse(men))
        });
        let main_enemy = enemies.first().map(|x| x.row);
        enemies.retain(|x| {
            x.lost + x.enemy_lost + x.taken.unwrap_or(0) + x.taken_from.unwrap_or(0) > 0
        });

        let ranked: Vec<_> = self.countries.iter().filter(|x| x.has_land).collect();
        let forces = Figure::ALL.into_iter().filter_map(|figure| {
            let own = figure.of(country);
            let enemy = main_enemy.map(|x| figure.of(&self.countries[x as usize]));
            let ahead = || ranked.iter().filter(|x| figure.of(x) > own).count() as u32;
            (own > 0.0 || enemy.is_some_and(|x| x > 0.0)).then(|| Force {
                figure,
                own,
                enemy,
                rank: (country.has_land && own > 0.0).then(|| 1 + ahead()),
            })
        });

        let is_short = f64::from(country.men) < f64::from(country.men_needed) * FILLED;
        Some(CountryPage {
            wars: (self.wars.iter().enumerate())
                .filter(|(_, war)| {
                    let mut own = self.pairs.iter().filter(|x| x.countries.contains(&idx));
                    own.any(|x| war.has(x.countries.map(|x| self.country(x).side)))
                })
                .map(|(row, _)| row as u32)
                .collect(),
            main_enemy,
            forces: forces.collect(),
            men_missing: is_short.then(|| country.men_needed - country.men),
            fuel: (country.fuel < country.max_fuel / 2.0).then_some(FuelLeft {
                left: country.fuel,
                capacity: country.max_fuel,
            }),
            missing: (country.missing.iter())
                .map(|(name, units)| MissingResource {
                    name: name.clone(),
                    units: *units,
                })
                .collect(),
            lost_land: (country.lost_land.iter())
                .map(|(holder, lost)| LostLandRow {
                    row: holder.row(),
                    places: lost.places,
                    factories: self.has_factories.then_some(lost.factories),
                })
                .collect(),
            enemies,
        })
    }

    /// One line for each side of a war, or without one, for each side on the
    /// map. A side has the members of today at every date, as the save does
    /// not say who was in a faction earlier.
    pub fn side_factories(&self, war: Option<u32>) -> FactoryChart {
        let sides = match war.and_then(|row| self.wars.get(row as usize)) {
            Some(war) => war.sides.iter().map(|x| x.side).collect(),
            None => self.world_sides(),
        };
        self.factory_chart(sides.into_iter().map(|side| {
            let members = self.countries.iter().filter(|x| x.side == side);
            (self.side_ref(side), members.collect())
        }))
    }

    /// One line for each country
    pub fn country_factories(&self, rows: &[u32]) -> FactoryChart {
        let countries = rows.iter().map(|&row| CountryIdx::new(row as usize));
        let countries = countries.filter(|x| x.index() < self.countries.len());
        self.factory_chart(
            countries.map(|idx| (self.side_ref(Side::Country(idx)), vec![self.country(idx)])),
        )
    }

    fn factory_chart<'a>(
        &'a self,
        lines: impl Iterator<Item = (SideRef, Vec<&'a Country>)>,
    ) -> FactoryChart {
        // Each country has its own days for its reports. The chart has those
        // of one that has made them the longest, and the day of the save. By
        // its second report every country has made one. A country that is gone
        // keeps its reports, but makes no new ones.
        let reporting = (self.countries.iter()).filter(|x| x.report(self.date).is_some());
        let longest = reporting.max_by_key(|x| x.reports.len());
        let days = longest.into_iter().flat_map(|x| x.reports.iter().skip(1));
        let mut dates: Vec<_> = days.map(|x| day_of(x.date)).collect();
        dates.retain(|&x| x < self.date);
        dates.push(self.date);

        let lines = lines.filter_map(|(side, countries)| {
            let sum_on = |&day: &Date| {
                let reports = countries.iter().filter_map(|x| x.report(day));
                reports
                    .map(|x| x.factories)
                    .reduce(|sum, factories| sum + factories)
            };
            let mut values: Vec<_> = dates.iter().rev().map_while(sum_on).collect();
            values.reverse();
            (!values.is_empty()).then_some(FactoryLine { side, values })
        });
        let lines = lines.collect();
        FactoryChart {
            dates: dates.into_iter().map(GameDate::from).collect(),
            lines,
        }
    }
}
