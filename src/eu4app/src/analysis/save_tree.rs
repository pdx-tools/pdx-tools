//! The saves of one playthrough as a tree. A player who goes back to an
//! older save and plays on starts another line beside the saves of the first.
//!
//! A save does not name the save it was played on from, but it has two logs
//! of the past that the game adds to and never rewrites:
//!
//! - On each January 1 the ledger gets the income of every country.
//! - A province logs each change of its owner, development and buildings, by
//!   day. A mod can add owners to it dated a century back.
//!
//! The other logs do not tell lines apart: the game later drops or rewrites
//! some of the controllers, rulers, leaders and battles in them.

use bitcode::{Decode, Encode};
use campaign_analysis::date_sort;
use eu4save::{
    Eu4Date, PdsDate, ProvinceId,
    models::{Eu4Save, LedgerData, ProvinceEvent, ProvinceEventValue, ProvinceHistory},
};
use serde::{Deserialize, Serialize, Serializer};
use std::collections::BTreeMap;

/// The past of a save in some hundred bytes, to compare it with other saves
/// of its playthrough by [`save_tree`]. It can be stored, but a later version
/// of this code may not read it: then it must come from the save again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Encode, Decode)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HistorySignature(
    #[serde(serialize_with = "bytes")]
    #[cfg_attr(
        feature = "tsify",
        tsify(type = "Uint8Array<ArrayBuffer> & { readonly __history: \"eu4\" }")
    )]
    pub Vec<u8>,
);

fn bytes<S: Serializer>(data: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_bytes(data)
}

/// The first byte of a signature. Raise it when [`History`] or a hash in it
/// changes.
const VERSION: u8 = 1;

impl HistorySignature {
    pub fn from_save(save: &Eu4Save) -> Self {
        let provinces = save.game.provinces.iter();
        let provinces = provinces.map(|(id, province)| (id, &province.history));
        History::new(save.meta.date, &save.game.income_statistics, provinces).encode()
    }
}

/// How many months before a save its signature tells apart. Of the time
/// before them it tells only years apart.
const MONTHS: i32 = 36;

/// Months since year 0.
fn month_index(date: Eu4Date) -> i32 {
    i32::from(date.year()) * 12 + i32::from(date.month()) - 1
}

/// Hashes of what the logs of a save say of each period. A period that is
/// over never changes, so saves that differ in one are of different lines. A
/// period that only one of them has says nothing.
#[derive(Encode, Decode)]
struct History {
    /// The date of the save as `YYYYMMDD`.
    date: i32,
    /// The incomes that the ledger got on January 1 of each year. Some modded
    /// saves lack years, and the ledger starts over after 1821.
    years: BTreeMap<u16, u16>,
    /// The province changes in each of the last [`MONTHS`] full months, by
    /// [`month_index`].
    months: BTreeMap<i32, u16>,
}

impl History {
    fn new<'a>(
        date: Eu4Date,
        incomes: &LedgerData,
        provinces: impl Iterator<Item = (&'a ProvinceId, &'a ProvinceHistory)>,
    ) -> Self {
        let mut years = BTreeMap::new();
        for country in &incomes.ledger {
            for (year, income) in &country.data {
                let income = hash(&[country.name.as_bytes(), &income.to_le_bytes()]);
                add(years.entry(*year).or_default(), income);
            }
        }

        let month = month_index(date);
        let mut months: BTreeMap<_, _> = (month - MONTHS..month).map(|x| (x, 0)).collect();
        for (id, history) in provinces {
            for (date, event) in &history.events {
                let Some(sum) = months.get_mut(&month_index(*date)) else {
                    continue;
                };
                let id = id.as_u16().to_le_bytes();
                let change =
                    |kind: &str, value: &[u8]| hash(&[&id, &[date.day()], kind.as_bytes(), value]);
                let change = match event {
                    ProvinceEvent::Owner(tag) => change("owner", tag.as_bytes()),
                    ProvinceEvent::BaseTax(x) => change("tax", &x.to_le_bytes()),
                    ProvinceEvent::BaseProduction(x) => change("production", &x.to_le_bytes()),
                    ProvinceEvent::BaseManpower(x) => change("manpower", &x.to_le_bytes()),
                    // A building, built or gone
                    ProvinceEvent::KV((building, ProvinceEventValue::Bool(built))) => {
                        change(building, &[u8::from(*built)])
                    }
                    _ => continue,
                };
                add(sum, change);
            }
        }
        Self {
            date: date_sort(date),
            years,
            months,
        }
    }

    fn encode(&self) -> HistorySignature {
        let mut data = vec![VERSION];
        data.extend(bitcode::encode(self));
        HistorySignature(data)
    }

    /// `None` for a signature of another version.
    fn decode(HistorySignature(data): &HistorySignature) -> Option<Self> {
        let data = data.strip_prefix(&[VERSION])?;
        bitcode::decode(data).ok()
    }

    fn contradicts(&self, other: &Self) -> bool {
        differ(&self.years, &other.years) || differ(&self.months, &other.months)
    }
}

fn differ<K: Ord>(a: &BTreeMap<K, u16>, b: &BTreeMap<K, u16>) -> bool {
    a.iter()
        .any(|(period, x)| b.get(period).is_some_and(|y| x != y))
}

/// Hashes add up, as saves list countries and provinces in no fixed order.
fn add(sum: &mut u16, hash: u16) {
    *sum = sum.wrapping_add(hash);
}

/// FNV-1a, folded to 16 bits. Stored signatures rely on it, and the hashes of
/// the standard library can change with the compiler.
fn hash(parts: &[&[u8]]) -> u16 {
    let hash = parts
        .iter()
        .copied()
        .flatten()
        .fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
            (hash ^ u64::from(*byte)).wrapping_mul(0x100_0000_01b3)
        });
    ((hash ^ (hash >> 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15) >> 48) as u16
}

/// How the saves of a playthrough follow from each other.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum SaveTree {
    /// For each save, the index of the last save before it on its line. Saves
    /// with one parent start different lines, and so do saves without one.
    Parents(Vec<Option<usize>>),
    /// The indices of the saves whose signature is of another version of this
    /// code. The tree is unknown until they get a new one.
    Stale(Vec<usize>),
}

/// The tree of the saves of one playthrough. Of saves of one in-game date,
/// each follows the ones given before it. Saves are on one line unless their
/// histories contradict each other: play that was abandoned within a month, or
/// within a year when the next save is years later, does not show.
pub fn save_tree(signatures: &[HistorySignature]) -> SaveTree {
    let histories: Vec<_> = signatures.iter().map(History::decode).collect();
    let stale: Vec<_> = (0..histories.len())
        .filter(|&i| histories[i].is_none())
        .collect();
    if !stale.is_empty() {
        return SaveTree::Stale(stale);
    }

    let mut saves: Vec<_> = histories.into_iter().flatten().enumerate().collect();
    saves.sort_by_key(|(_, history)| history.date);
    let mut parents = vec![None; saves.len()];
    for (position, (save, history)) in saves.iter().enumerate() {
        parents[*save] = saves[..position]
            .iter()
            .rev()
            .find(|(_, earlier)| !earlier.contradicts(history))
            .map(|(earlier, _)| *earlier);
    }
    SaveTree::Parents(parents)
}

#[cfg(test)]
mod tests {
    use super::*;
    use eu4game::shared::Eu4Parser;
    use eu4save::models::LedgerDatum;

    /// The start of each course that the player took: the date of a reload,
    /// and what tells the course from others.
    type Line<'a> = &'a [(&'a str, i32)];
    const FIRST: Line = &[];

    fn date(date: &str) -> Eu4Date {
        date.parse().unwrap()
    }

    /// A save of a playthrough from 1445 with one country, which develops its
    /// province in each month by the course that it is on.
    fn save(saved: &str, line: Line) -> HistorySignature {
        let saved = date(saved);
        let mut income = 0;
        let mut ledger = Vec::new();
        let mut history = ProvinceHistory::default();
        for month in
            (1445 * 12..).map(|x| Eu4Date::from_ymd((x / 12) as i16, (x % 12) as u8 + 1, 15))
        {
            if month.month() == 1 && Eu4Date::from_ymd(month.year(), 1, 1) <= saved {
                ledger.push((month.year() as u16, income));
            }
            if month >= saved {
                break;
            }
            let course = line.iter().rev().find(|(from, _)| date(from) <= month);
            let course = course.map_or(1, |(_, course)| *course);
            income += course;
            let tax = ProvinceEvent::BaseTax(course as f32);
            history.events.push((month, tax));
        }
        let name = "SWE".parse().unwrap();
        let ledger = vec![LedgerDatum { name, data: ledger }];
        let provinces = [(&ProvinceId::new(1), &history)];
        History::new(saved, &LedgerData { ledger }, provinces.into_iter()).encode()
    }

    #[track_caller]
    fn assert_parents<const N: usize>(saves: [HistorySignature; N], parents: [Option<usize>; N]) {
        assert_eq!(save_tree(&saves), SaveTree::Parents(parents.into()));
    }

    #[test]
    fn one_line_in_any_order() {
        let saves = [
            save("1500.3.1", FIRST),
            save("1444.11.11", FIRST),
            // Centuries without a save, then two of one date
            save("1821.1.2", FIRST),
            save("1821.1.2", FIRST),
            save("1500.4.1", FIRST),
        ];
        assert_parents(saves, [Some(1), None, Some(4), Some(2), Some(0)]);
    }

    #[test]
    fn each_reload_starts_a_line() {
        let second: Line = &[("1500.3.1", 2)];
        let third: Line = &[("1500.3.1", 3)];
        let saves = [
            save("1500.3.1", FIRST),
            save("1500.5.1", FIRST),
            // Two reloads of the first save, seen on the date of the second
            save("1500.5.1", second),
            save("1500.5.1", third),
            save("1501.8.1", second),
            // Back to the first line
            save("1502.1.1", FIRST),
            // A reload on the second line
            save("1503.1.1", &[("1500.3.1", 2), ("1501.8.1", 4)]),
            save("1503.2.1", second),
        ];
        let parents = [
            None,
            Some(0),
            Some(0),
            Some(0),
            Some(2),
            Some(1),
            Some(4),
            Some(4),
        ];
        assert_parents(saves, parents);
    }

    #[test]
    fn lines_may_share_no_save() {
        let saves = [
            save("1510.1.1", FIRST),
            save("1560.1.1", &[("1480.1.1", 2)]),
        ];
        assert_parents(saves, [None, None]);
    }

    #[test]
    fn unsure_is_one_line() {
        // No month is over since the reload
        let saves = [
            save("1500.3.20", FIRST),
            save("1500.3.25", &[("1500.3.1", 2)]),
        ];
        assert_parents(saves, [None, Some(0)]);
        // The months of 1500 are too old for the later save to tell apart
        let saves = [
            save("1500.6.1", FIRST),
            save("1540.1.1", &[("1500.3.1", 2)]),
        ];
        assert_parents(saves, [None, Some(0)]);
        // The ledger started over
        let mut late = History::decode(&save("1823.7.21", FIRST)).unwrap();
        late.years.retain(|year, _| *year > 1821);
        assert_parents([save("1821.1.3", FIRST), late.encode()], [None, Some(0)]);
    }

    #[test]
    fn other_versions_are_stale() {
        let mut old = save("1500.1.1", FIRST);
        old.0[0] = VERSION - 1;
        let saves = [old, save("1501.1.1", FIRST), HistorySignature(vec![])];
        assert_eq!(save_tree(&saves), SaveTree::Stale(vec![0, 2]));
    }

    /// Saves of 1528-07, 1528-08 and 1547 of one playthrough
    #[test]
    fn real_saves_are_on_one_line_until_their_past_differs() {
        let [first, second, mut third] = ["ita2.eu4", "ita2_later.eu4", "ita2_later13.eu4"]
            .map(|name| std::fs::read(pdx_fixtures::request("eu4", name)).unwrap())
            .map(|data| Eu4Parser::new().parse(&data).unwrap().save);
        let [first, second] = [first, second].map(|save| HistorySignature::from_save(&save));
        let tree = |third: &Eu4Save| {
            save_tree(&[
                first.clone(),
                second.clone(),
                HistorySignature::from_save(third),
            ])
        };
        let line = SaveTree::Parents(vec![None, Some(0), Some(1)]);
        assert_eq!(tree(&third), line);

        let incomes = &mut third.game.income_statistics.ledger;
        let (_, income) = incomes
            .iter_mut()
            .flat_map(|country| &mut country.data)
            .find(|(year, _)| *year == 1528)
            .unwrap();
        *income += 1;
        assert_eq!(tree(&third), SaveTree::Parents(vec![None, Some(0), None]));
    }
}
