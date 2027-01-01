//! What the people of a country work at, and what they make

use crate::Sector;
use crate::goods::places_of_goods;
use crate::world::{CountryIdx, StateIdx, World};
use std::collections::{BTreeMap, HashMap};
use vic3save::markets::{Vic3Good, Vic3Trade, mean_prices};
use vic3save::models::{Gamestate, StateId};

/// The figures of all countries on the day of the save
#[derive(Debug, Default)]
pub(crate) struct Economy {
    /// By country. A worker belongs to the country he lives in.
    workers: Vec<i64>,
    /// By country, then by sector. The last is of the buildings that the game files lack.
    sectors: Vec<[i64; SECTORS]>,
    /// By the number that a good has in the save
    goods: Vec<Good>,
    /// By country, see [`GoodRow::price`]
    prices: Vec<BTreeMap<Vic3Good, f64>>,
}

#[derive(Debug)]
struct Good {
    name: String,
    /// See [`GoodRow::world_price`]
    world_price: Option<f64>,
    /// By country: units a week, and whether its buildings use the good
    countries: Vec<(f64, bool)>,
}

/// Those of [`Sector::ALL`], and that of the buildings that the game files lack
const SECTORS: usize = Sector::ALL.len() + 1;

/// The economy of one country next to that of the world
#[derive(Debug)]
pub struct CountryEconomy {
    pub workers: i64,
    pub world_workers: i64,
    /// In the order of [`Sector::ALL`], and last the work in buildings that the game files lack, if
    /// there is any in the world. Empty without workers, and when the files have none of the buildings.
    pub sectors: Vec<SectorShare>,
    /// The goods that the country makes, and those that its buildings use and that have a price
    pub goods: Vec<GoodRow>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SectorShare {
    /// `None` for buildings that the game files lack
    pub sector: Option<Sector>,
    /// Of the workers of the country, from 0 to 1
    pub share: f64,
    /// Of the workers of the world, from 0 to 1
    pub world: f64,
}

#[derive(Debug, PartialEq)]
pub struct GoodRow {
    /// Like "Good 54" for a good of a mod, by its number in the save
    pub name: String,
    /// `None` for one that the buildings only use
    pub made: Option<GoodOutput>,
    /// The mean of what the buildings that trade this good alone paid and earned for a unit, in
    /// pounds. `None` without such a building, as the save has no prices, and for a good with a
    /// market in each state.
    pub price: Option<f64>,
    /// What the trade centers of all countries pay on the world market in the week of the save, in
    /// pounds. `None` before version 1.9, and for goods that the world does not trade: gold, and
    /// those with a market in each state.
    pub world_price: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GoodOutput {
    /// Units a week
    pub output: f64,
    /// Of the output of the world, from 0 to 1
    pub share: f64,
    /// From 1, among the countries that make it
    pub rank: u32,
}

impl Economy {
    pub(crate) fn new(
        save: &Gamestate<'_>,
        world: &World,
        state_rows: &HashMap<StateId, StateIdx>,
    ) -> Self {
        let game = &world.game.data;
        let owner = |id| Some(world.state(*state_rows.get(&id)?).owner.value());
        let mut workers = vec![0; world.countries.len()];
        let mut sectors = vec![[0; SECTORS]; world.countries.len()];
        for pop in save.pops.values() {
            // Many people have no work
            let Some(building) = pop.workplace.and_then(|x| save.buildings.get(x)) else {
                continue;
            };
            let Some(owner) = owner(pop.location) else {
                continue;
            };
            workers[owner] += pop.workforce.0;
            let sector = game.sector(building.kind);
            let sector = sector.map_or(Sector::ALL.len(), |x| x as usize);
            sectors[owner][sector] += pop.workforce.0;
        }

        let places = places_of_goods(save, game);
        let world_prices: HashMap<_, _> = save.markets.world_market.prices().collect();
        let good = |(number, place): (usize, &Option<usize>)| Good {
            name: match place {
                Some(place) => game.goods[*place].name.clone(),
                None => format!("Good {number}"),
            },
            world_price: world_prices.get(&Vic3Good::new(number as u32)).copied(),
            countries: vec![(0.0, false); world.countries.len()],
        };
        let mut goods: Vec<_> = places.iter().enumerate().map(good).collect();
        let mut trades = vec![Vec::new(); world.countries.len()];
        let mut units = vec![BTreeMap::new(); world.countries.len()];
        let is_local = |good: Vic3Good| {
            let place = places[good.value() as usize];
            place.is_some_and(|x| game.goods[x].is_local)
        };
        for building in save.buildings.values() {
            let Some(owner) = owner(building.state) else {
                continue;
            };
            let used = building.input_goods.iter();
            for (good, amount) in used.chain(building.output_goods.iter()) {
                *units[owner].entry(good).or_default() += amount;
            }
            for (good, output) in building.output_goods.iter() {
                goods[good.value() as usize].countries[owner].0 += output;
            }
            for (good, input) in building.input_goods.iter() {
                goods[good.value() as usize].countries[owner].1 |= input > 0.0;
            }
            trades[owner].extend(building.trades().filter(|x| !is_local(x.good)));
        }
        Self {
            workers,
            sectors,
            goods,
            prices: trades.into_iter().zip(&units).map(prices).collect(),
        }
    }
}

/// The least share of the units of a good that a country buys and sells that must have a known
/// price. Below it, the country shows no price for the good.
const LEAST_PRICED: f64 = 0.05;

/// The prices of a country, given its trades that show one and the units of all trades
fn prices(
    (mut trades, units): (Vec<Vic3Trade>, &BTreeMap<Vic3Good, f64>),
) -> BTreeMap<Vic3Good, f64> {
    let mut priced: BTreeMap<Vic3Good, f64> = BTreeMap::new();
    for trade in &trades {
        *priced.entry(trade.good).or_default() += trade.units;
    }
    trades.retain(|x| priced[&x.good] >= LEAST_PRICED * units[&x.good]);
    mean_prices(trades)
}

/// Equal outputs are sums in another order, which differ in the last digits.
const SAME_OUTPUT: f64 = 1.0 + 1e-9;

impl World {
    pub fn workers(&self, country: CountryIdx) -> i64 {
        self.economy.workers[country.value()]
    }

    pub fn economy(&self, country: CountryIdx) -> CountryEconomy {
        let workers = self.workers(country);
        let world_workers = self.economy.workers.iter().sum::<i64>();
        let sectors = (0..SECTORS).map(|i| SectorShare {
            sector: Sector::ALL.get(i).copied(),
            share: self.economy.sectors[country.value()][i] as f64 / workers as f64,
            world: self.economy.sectors.iter().map(|x| x[i]).sum::<i64>() as f64
                / world_workers as f64,
        });
        let sectors = sectors.filter(|x| x.sector.is_some() || x.world > 0.0);
        let mut sectors: Vec<_> = sectors.collect();
        if workers == 0
            || sectors
                .last()
                .is_some_and(|x| x.sector.is_none() && x.world == 1.0)
        {
            sectors.clear();
        }

        let prices = &self.economy.prices[country.value()];
        let goods = self.economy.goods.iter().enumerate();
        let goods = goods.filter_map(|(number, good)| {
            let (output, is_used) = good.countries[country.value()];
            let outputs = || good.countries.iter().map(|x| x.0);
            let price = prices.get(&Vic3Good::new(number as u32)).copied();
            let is_made = output > 0.0;
            let has_price = price.is_some() || good.world_price.is_some();
            (is_made || (is_used && has_price)).then(|| GoodRow {
                name: good.name.clone(),
                made: is_made.then(|| GoodOutput {
                    output,
                    share: output / outputs().sum::<f64>(),
                    rank: 1 + outputs().filter(|x| *x > output * SAME_OUTPUT).count() as u32,
                }),
                price,
                world_price: good.world_price,
            })
        });
        CountryEconomy {
            workers,
            world_workers,
            sectors,
            goods: goods.collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_price_of_few_units_is_left_out() {
        let good = Vic3Good::new(3);
        let trades = || {
            let trade = |units, total| Vic3Trade { good, units, total };
            vec![trade(1.0, 20.0), trade(3.0, 100.0)]
        };
        let of = |all| prices((trades(), &BTreeMap::from([(good, all)])));
        assert_eq!(of(80.0), BTreeMap::from([(good, 30.0)]));
        assert!(of(81.0).is_empty());
    }
}
