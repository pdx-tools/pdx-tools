//! The wars of a save. It records only pairs of countries at war, so a war
//! here is all the pairs between the same two sides.

use crate::date::day_of;
use crate::world::{Country, CountryIdx, Land, Side};
use hoi4save::CountryTag;
use hoi4save::models::{self, Hoi4Save};
use jomini::common::Date;
use pdx_game_data::ProvinceId;
use pdx_map::{R16, TopologyIndex};
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};

/// A save names the ships and convoys sunk in this many days, 24 months.
const SUNK_DAYS: i32 = 730;

/// What two enemies did to each other. The first of each two is of the first country.
#[derive(Debug, Clone)]
pub(crate) struct Pair {
    pub countries: [CountryIdx; 2],
    pub start: Date,
    /// Men
    pub lost: [u32; 2],
    /// Also has provinces that the country owned and took back
    pub captured: [Vec<ProvinceId>; 2],
}

/// Ships or convoys that one country lost to another
#[derive(Debug, Clone, Copy)]
pub(crate) struct Sunk {
    pub owner: CountryIdx,
    pub killer: CountryIdx,
    /// When they sank: a day, or for convoys a month up to the day after it
    pub from: Date,
    pub to: Date,
    pub ships: u32,
    pub convoys: u32,
}

#[derive(Debug)]
pub(crate) struct War {
    /// Left and right
    pub sides: [WarSide; 2],
    pub start: Date,
    /// When the record of what was sunk starts, if that is after the war did
    pub sunk_since: Option<Date>,
}

impl War {
    pub fn lost(&self) -> u32 {
        self.sides.iter().map(|x| x.lost).sum()
    }

    pub fn place_of(&self, side: Side) -> Option<usize> {
        self.sides.iter().position(|x| x.side == side)
    }

    pub fn has(&self, sides: [Side; 2]) -> bool {
        sides[0] != sides[1] && sides.iter().all(|&x| self.place_of(x).is_some())
    }
}

#[derive(Debug)]
pub(crate) struct WarSide {
    pub side: Side,
    /// All countries of the side, also those that have not met the enemy
    pub members: BTreeMap<CountryIdx, Member>,
    pub lost: u32,
    /// Provinces in states of others that the side took, also those that it
    /// lost again. Empty without a map.
    pub taken: BTreeSet<ProvinceId>,
    /// Of those taken, the ones that the side holds
    pub held: u32,
}

/// What a country did in one war. Two members can take the same province one
/// after the other, so their provinces can add up to more than the side's.
#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct Member {
    pub lost: u32,
    pub enemy_lost: u32,
    pub taken: BTreeSet<ProvinceId>,
    pub held: u32,
    pub ships_lost: u32,
    pub convoys_lost: u32,
}

pub(crate) fn read_conflicts(
    save: &Hoi4Save,
    index: impl Fn(CountryTag) -> Option<CountryIdx>,
) -> (Vec<Pair>, Vec<Sunk>) {
    let provinces = |ids: &[models::ProvinceId]| {
        let ids = ids.iter().filter_map(|id| ProvinceId::new(id.value()));
        ids.collect()
    };
    let wars = (save.countries.iter()).flat_map(|(_, x)| &x.diplomacy.relations.wars);
    let pairs = wars.filter_map(|war| {
        Some(Pair {
            countries: [index(war.first)?, index(war.second)?],
            start: day_of(war.start_date),
            lost: [war.first_casualties, war.second_casualties],
            captured: [
                provinces(&war.first_score.captured_provinces),
                provinces(&war.second_score.captured_provinces),
            ],
        })
    });
    let ships = save.ship_losses.ships.iter().filter_map(|ship| {
        Some(Sunk {
            owner: index(ship.country)?,
            killer: index(ship.killer_country?)?,
            from: day_of(ship.date),
            to: day_of(ship.date).add_days(1),
            ships: 1,
            convoys: 0,
        })
    });
    let convoys = save.convoy_losses.convoys.iter().filter_map(|lost| {
        let (year, month) = (lost.month.year, lost.month.month);
        let from = Date::from_ymd_opt(year, month, 1)?;
        let to = match month {
            12 => Date::from_ymd_opt(year + 1, 1, 1)?,
            _ => Date::from_ymd_opt(year, month + 1, 1)?,
        };
        Some(Sunk {
            owner: index(lost.owner)?,
            killer: index(lost.killer_country?)?,
            from,
            to,
            ships: 0,
            convoys: lost.convoys,
        })
    });
    let sunk = ships.chain(convoys).collect();
    (pairs.collect(), sunk)
}

/// The wars, the costliest first. One in which nobody was lost and in which
/// the enemies do not touch is left out.
pub(crate) fn group_pairs(
    pairs: &[Pair],
    sunk: &[Sunk],
    countries: &[Country],
    own: Option<Side>,
    map: Option<(&Land, &TopologyIndex)>,
    today: Date,
) -> Vec<War> {
    let side_of = |country: CountryIdx| countries[country.index()].side;
    let mut groups: BTreeMap<[Side; 2], Vec<&Pair>> = BTreeMap::new();
    for pair in pairs {
        let sides = sorted(pair.countries.map(side_of));
        if sides[0] != sides[1] {
            groups.entry(sides).or_default().push(pair);
        }
    }
    let places = Places::new(groups.keys(), own);
    let contacts = map.map_or_else(BTreeSet::new, |(land, topology)| contacts(land, topology));

    let mut wars: Vec<_> = groups
        .into_iter()
        .filter_map(|(sides, pairs)| {
            let sides = places.in_order(sides);
            let has_front = (pairs.iter()).any(|x| contacts.contains(&sorted(x.countries)));
            let start = pairs.iter().map(|x| x.start).min().unwrap_or(today);
            let recorded = today.add_days(-SUNK_DAYS);
            let mut sides = sides.map(|side| WarSide {
                side,
                members: (countries.iter().enumerate())
                    .filter(|(_, x)| x.side == side && x.is_active())
                    .map(|(i, _)| (CountryIdx::new(i), Member::default()))
                    .collect(),
                lost: 0,
                taken: BTreeSet::new(),
                held: 0,
            });
            for pair in pairs {
                for (at, country) in pair.countries.into_iter().enumerate() {
                    let side = sides.iter_mut().find(|x| x.side == side_of(country));
                    if let Some(side) = side {
                        side.add_pair(pair, at, map.map(|(land, _)| land), &side_of);
                    }
                }
            }
            for loss in sunk {
                let is_recorded = loss.to > start.max(recorded) && loss.from <= today;
                let [owner, killer] = [loss.owner, loss.killer].map(side_of);
                for i in [0, 1] {
                    if is_recorded && sides[i].side == owner && sides[1 - i].side == killer {
                        sides[i].add_sunk(loss);
                    }
                }
            }
            let war = War {
                sides,
                start,
                sunk_since: (start < recorded).then_some(recorded),
            };
            (has_front || war.lost() > 0).then_some(war)
        })
        .collect();
    wars.sort_by_key(|war| Reverse(war.lost()));
    wars
}

impl WarSide {
    /// `at` is the place of the member in the pair.
    fn add_pair(
        &mut self,
        pair: &Pair,
        at: usize,
        land: Option<&Land>,
        side_of: &impl Fn(CountryIdx) -> Side,
    ) {
        let member = self.members.entry(pair.countries[at]).or_default();
        member.lost += pair.lost[at];
        member.enemy_lost += pair.lost[1 - at];
        self.lost += pair.lost[at];
        let Some(land) = land else { return };
        for &province in &pair.captured[at] {
            let Some(owner) = land.owner(province.location()) else {
                continue;
            };
            // It only took back what its own side had lost.
            if side_of(owner) == self.side {
                continue;
            }
            let holder = land.holder(province.location());
            let is_held = u32::from(holder.is_some_and(|x| side_of(x) == self.side));
            // Each enemy that lost the province has it in its record.
            if member.taken.insert(province) {
                member.held += is_held;
            }
            if self.taken.insert(province) {
                self.held += is_held;
            }
        }
    }

    fn add_sunk(&mut self, loss: &Sunk) {
        let member = self.members.entry(loss.owner).or_default();
        member.ships_lost += loss.ships;
        member.convoys_lost += loss.convoys;
    }
}

pub(crate) fn sorted<T: Ord>(mut two: [T; 2]) -> [T; 2] {
    two.sort_unstable();
    two
}

/// The countries that hold provinces next to each other
fn contacts(land: &Land, topology: &TopologyIndex) -> BTreeSet<[CountryIdx; 2]> {
    let mut contacts = BTreeSet::new();
    for (location, holder) in land.holders.iter().enumerate() {
        let Some(holder) = *holder else { continue };
        for &next in topology.neighbors_of(R16::new(location as u16)) {
            if let Some(other) = land.holder(next).filter(|&other| other > holder) {
                contacts.insert([holder, other]);
            }
        }
    }
    contacts
}

/// Which sides stand left. A side keeps its place in all its wars where that
/// can be, and the reader's own side is left.
struct Places {
    is_right: HashMap<Side, bool>,
    own: Option<Side>,
}

impl Places {
    fn new<'a>(wars: impl Iterator<Item = &'a [Side; 2]>, own: Option<Side>) -> Self {
        let mut enemies: BTreeMap<Side, Vec<Side>> = BTreeMap::new();
        for &[a, b] in wars {
            // A war of two countries outside every faction does not bind them.
            if !matches!((a, b), (Side::Country(_), Side::Country(_))) {
                enemies.entry(a).or_default().push(b);
                enemies.entry(b).or_default().push(a);
            }
        }
        let mut places = Places {
            is_right: HashMap::new(),
            own,
        };
        let mut sides: Vec<_> = enemies.keys().copied().collect();
        sides.sort_by_key(|&side| places.rank(side));
        for side in sides {
            if places.is_right.contains_key(&side) {
                continue;
            }
            places.is_right.insert(side, false);
            let mut next = VecDeque::from([side]);
            while let Some(side) = next.pop_front() {
                let is_right = !places.is_right[&side];
                for &enemy in &enemies[&side] {
                    places.is_right.entry(enemy).or_insert_with(|| {
                        next.push_back(enemy);
                        is_right
                    });
                }
            }
        }
        places
    }

    /// The own side, then the factions, then countries
    fn rank(&self, side: Side) -> (bool, Side) {
        (Some(side) != self.own, side)
    }

    fn in_order(&self, mut sides: [Side; 2]) -> [Side; 2] {
        let is_right = |side| self.is_right.get(&side).copied().unwrap_or(false);
        sides.sort_by_key(|&side| (is_right(side), self.rank(side)));
        sides
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AXIS: Side = Side::Faction(0);
    const ALLIES: Side = Side::Faction(1);
    const COMINTERN: Side = Side::Faction(2);
    const CHINA: Side = Side::Faction(3);
    const JAPAN: Side = Side::Faction(4);

    #[test]
    fn a_side_keeps_its_place_in_all_its_wars() {
        let spain = [0, 1].map(|i| Side::Country(CountryIdx::new(i)));
        let wars = [
            [AXIS, ALLIES],
            [AXIS, COMINTERN],
            [ALLIES, JAPAN],
            [CHINA, JAPAN],
            spain,
        ];
        let order = |own| wars.map(|war| Places::new(wars.iter(), own).in_order(war));

        // Japan fights the enemies of the Axis, so both stand left.
        let expected = [
            [AXIS, ALLIES],
            [AXIS, COMINTERN],
            [JAPAN, ALLIES],
            [JAPAN, CHINA],
            spain,
        ];
        assert_eq!(order(None), expected);

        // The own side is left, and the others follow it.
        let expected = [
            [ALLIES, AXIS],
            [COMINTERN, AXIS],
            [ALLIES, JAPAN],
            [CHINA, JAPAN],
            [spain[1], spain[0]],
        ];
        assert_eq!(order(Some(COMINTERN))[..4], expected[..4]);
        assert_eq!(order(Some(spain[1]))[4], expected[4]);
    }
}
