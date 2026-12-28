//! The figures of the page as columns. A row of a country table is a
//! [`CountryIdx`], and a row of a state table is a [`StateIdx`](crate::StateIdx).

use crate::world::{CountryRow, StateRow, World};
use vic3save::models::CountryRank;

/// What the save says of each country on its day. The figures that it has over
/// time are in [`World::value`].
#[derive(Debug)]
pub struct CountryTable {
    pub id: Vec<u32>,
    pub tag: Vec<String>,
    /// See [`CountryRow::name`]
    pub name: Vec<String>,
    /// The name where room is short, like "United States"
    pub short_name: Vec<String>,
    /// The names of its earlier tags, oldest first, with commas between them
    pub former: Vec<String>,
    /// Packed, as 0xAARRGGBB
    pub color: Vec<u32>,
    pub rank: Vec<String>,
    /// Without a government, and most often without a GDP
    pub decentralized: Vec<u8>,
    /// A row of this table, or [`NO_ROW`]
    pub overlord: Vec<u32>,
    /// What the country is to its overlord, like "Dominion"
    pub subject: Vec<String>,
    pub people: Vec<f64>,
    /// Those with work
    pub workers: Vec<f64>,
    pub battalions: Vec<u32>,
}

/// What the save says of each state on its day
#[derive(Debug)]
pub struct StateTable {
    pub id: Vec<u32>,
    pub name: Vec<String>,
    /// A row of [`CountryTable`]
    pub owner: Vec<u32>,
    pub people: Vec<f64>,
    /// NaN without a record
    pub standard_of_living: Vec<f64>,
    /// The share of people with radical views, from 0 to 1. NaN without people,
    /// and for a state whose people died out: the save keeps an old count of
    /// its radicals, which can be more than the people who are left.
    pub radicals: Vec<f64>,
}

/// In a column of rows, that there is none
pub const NO_ROW: u32 = u32::MAX;

impl World {
    pub fn country_table(&self) -> CountryTable {
        fn column<T>(world: &World, of: impl Fn(&CountryRow) -> T) -> Vec<T> {
            world.countries.iter().map(of).collect()
        }
        CountryTable {
            workers: self
                .countries()
                .map(|(x, _)| self.workers(x) as f64)
                .collect(),
            id: column(self, |x| x.id.value()),
            tag: column(self, |x| x.tag.clone()),
            name: column(self, |x| x.name.clone()),
            short_name: column(self, |x| short_name(&x.name).to_owned()),
            former: column(self, |x| x.former.join(", ")),
            color: column(self, |x| x.color.packed()),
            rank: column(self, |x| x.rank_name.clone()),
            decentralized: column(self, |x| {
                u8::from(x.rank == CountryRank::DecentralizedPower)
            }),
            overlord: column(self, |x| match &x.overlord {
                Some(overlord) => overlord.country.value() as u32,
                None => NO_ROW,
            }),
            subject: column(self, |x| match &x.overlord {
                Some(overlord) => overlord.subject.clone(),
                None => String::new(),
            }),
            people: column(self, |x| x.people as f64),
            battalions: column(self, |x| x.battalions),
        }
    }

    pub fn state_table(&self) -> StateTable {
        fn column<T>(world: &World, of: impl Fn(&StateRow) -> T) -> Vec<T> {
            world.states.iter().map(of).collect()
        }
        StateTable {
            id: column(self, |x| x.id.value()),
            name: column(self, |x| x.name.clone()),
            owner: column(self, |x| x.owner.value() as u32),
            people: column(self, |x| x.people as f64),
            standard_of_living: column(self, |x| x.standard_of_living.unwrap_or(f64::NAN)),
            radicals: column(self, |x| {
                let share = x.radicals as f64 / x.people as f64;
                if share <= 1.0 { share } else { f64::NAN }
            }),
        }
    }
}

/// A name for a table cell or the end of a line
pub(crate) fn short_name(name: &str) -> &str {
    match name {
        "United States of America" => "United States",
        "Confederate States of America" => "Confederate States",
        _ => name,
    }
}
