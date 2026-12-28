//! Who made which goods last month.
//!
//! The save records the goods that each country made last month
//! (`last_month_produced`): the raw materials of its provinces and the output
//! of the buildings it owns. Each province records its raw materials too, so
//! the split of a country's goods between raw materials and buildings is
//! exact. Each market records what was made in it by source, which is exact
//! too. A country's base production is an estimate: the base production of a
//! market is made by the unemployed peasants of its locations, so it is given
//! to the owners of those locations in proportion to their unemployed
//! peasants.
//!
//! Every figure is a record of the month before the save date. A country that
//! is gone keeps its last record in the save, so only those that are alive
//! count.

use super::Eu5Workspace;
use eu5save::hash::FxHashMap;
use eu5save::models::{CountryIdx, GoodName, MarketId};

/// The units that a country made of one good, by source.
#[derive(Debug, Default, Clone, Copy)]
pub(super) struct GoodCell {
    pub(super) rgo: f64,
    pub(super) buildings: f64,
    pub(super) base: f64,
}

/// The cell of a good, in cells that grow as goods are found.
fn cell_mut(cells: &mut Vec<GoodCell>, good: usize) -> &mut GoodCell {
    if cells.len() <= good {
        cells.resize(good + 1, GoodCell::default());
    }
    &mut cells[good]
}

/// Production by good. Each list of cells is in the order of `goods`.
#[derive(Debug)]
pub(super) struct ProductionTable {
    pub(super) recorded: bool,
    /// Every good of the markets, and every raw material.
    pub(super) goods: Vec<String>,
    pub(super) base_prices: Vec<f64>,
    /// The countries with a record that are alive. A list ends with the last good
    /// that its country made.
    pub(super) countries: FxHashMap<CountryIdx, Vec<GoodCell>>,
}

impl ProductionTable {
    /// The row of each good by its key.
    pub(super) fn good_rows(&self) -> FxHashMap<&str, u32> {
        self.goods.iter().map(String::as_str).zip(0..).collect()
    }
}

impl<'bump> Eu5Workspace<'bump> {
    pub(super) fn production_table(&self) -> &ProductionTable {
        self.production_table
            .get_or_init(|| self.compute_production_table())
    }

    fn compute_production_table(&self) -> ProductionTable {
        let gamestate = &self.gamestate;
        let mut goods: Vec<String> = Vec::new();
        let mut good_indices: FxHashMap<String, usize> = FxHashMap::default();
        let mut intern = |name: GoodName<'_>| -> usize {
            let name = name.to_str();
            if let Some(&idx) = good_indices.get(name) {
                return idx;
            }
            goods.push(name.to_string());
            good_indices.insert(name.to_string(), goods.len() - 1);
            goods.len() - 1
        };

        let countries_recorded = gamestate
            .countries
            .iter()
            .filter_map(|entry| entry.data())
            .any(|country| country.last_month_produced.is_some());
        let provinces_recorded = gamestate
            .provinces
            .database
            .iter()
            .filter_map(|(_, province)| province.as_ref())
            .any(|province| province.last_month_produced.is_some());
        let pops_recorded = gamestate
            .locations
            .iter()
            .any(|entry| entry.location().population.pop_stats.is_some());
        let by_source_recorded = gamestate
            .market_manager
            .database
            .values()
            .flat_map(|market| market.goods.iter())
            .any(|good| !good.production_supplied.is_empty());
        let recorded =
            countries_recorded && provinces_recorded && pops_recorded && by_source_recorded;

        // The base production of each market, by good.
        let mut market_base: Vec<(MarketId, usize, f64)> = Vec::new();
        for (market_id, market) in gamestate.market_manager.database.iter() {
            for market_good in market.goods {
                let good = intern(market_good.good);
                let sources = market_good.production_supplied.iter();
                let base = sources
                    .filter(|(source, _)| source.to_str() == "Base")
                    .map(|(_, amount)| amount)
                    .sum();
                if base > 0.0 {
                    market_base.push((market_id, good, base));
                }
            }
        }
        for entry in gamestate.locations.iter() {
            if let Some(good) = entry.location().raw_material {
                intern(good);
            }
        }

        let mut countries: FxHashMap<CountryIdx, Vec<GoodCell>> = FxHashMap::default();
        if recorded {
            let alive = &self.table_rows().alive;
            // A country's record is its raw materials and the output of its
            // buildings, so the buildings are what its provinces leave of it.
            for entry in gamestate.countries.iter() {
                let Some(country) = entry.data().filter(|_| alive[entry.idx()]) else {
                    continue;
                };
                for &(good, units) in country.last_month_produced.unwrap_or_default() {
                    let cells = countries.entry(entry.idx()).or_default();
                    cell_mut(cells, intern(good)).buildings += units;
                }
            }
            for (_, province) in gamestate.provinces.database.iter() {
                let Some(province) = province else {
                    continue;
                };
                let owner = self.real_country(province.owner);
                let Some(idx) = owner.filter(|&idx| alive[idx]) else {
                    continue;
                };
                for &(good, units) in province.last_month_produced.unwrap_or_default() {
                    let cells = countries.entry(idx).or_default();
                    cell_mut(cells, intern(good)).rgo += units;
                }
            }
            for cell in countries.values_mut().flatten() {
                // A province that changed hands during the month can give a
                // country more raw materials than its record.
                cell.buildings = (cell.buildings - cell.rgo).max(0.0);
            }

            let mut market_peasants: FxHashMap<MarketId, Vec<(Option<CountryIdx>, f64)>> =
                FxHashMap::default();
            for entry in gamestate.locations.iter() {
                let location = entry.location();
                let Some(stats) = location.population.pop_stats.as_ref() else {
                    continue;
                };
                let owner = self.real_country(location.owner);
                if let Some(market) = location.market
                    && stats.peasants.unemployed > 0.0
                {
                    market_peasants
                        .entry(market)
                        .or_default()
                        .push((owner, stats.peasants.unemployed));
                }
            }

            // The base production of each market goes to the owners of its
            // locations, in proportion to their unemployed peasants.
            for (market, good, base) in market_base {
                let Some(peasants) = market_peasants.get(&market) else {
                    continue;
                };
                let total: f64 = peasants.iter().map(|(_, unemployed)| unemployed).sum();
                for &(owner, unemployed) in peasants {
                    if let Some(owner) = owner {
                        let cells = countries.entry(owner).or_default();
                        cell_mut(cells, good).base += base * unemployed / total;
                    }
                }
            }
        }

        let base_prices: Vec<f64> = goods
            .iter()
            .map(|good| {
                self.game_data
                    .good(good)
                    .map_or(0.0, |data| data.default_market_price)
            })
            .collect();
        ProductionTable {
            recorded,
            goods,
            base_prices,
            countries,
        }
    }
}
