//! Who made which goods last month.
//!
//! The save records the goods that each country made last month
//! (`last_month_produced`): the raw materials of its provinces and the output
//! of the buildings it owns. Each province records its raw materials too, so
//! the split of a country's goods between raw materials and buildings is
//! exact. The markets record their production by source, and the base
//! production of a market is made by the unemployed peasants of its
//! locations, so it is given to the owners of those locations in proportion
//! to their unemployed peasants.
//!
//! Every figure is a record of the month before the save date. A country that
//! no longer owns a location or a building keeps its last record in the save,
//! so only the countries that own one count.

use super::Eu5Workspace;
use crate::insights::production::ProductionRecords;
use crate::insights::production::workspace::{
    CountryGoodProductionRow, CountryProductionData, CountryProductionValueRow, GoodProducerRow,
    GoodProductionData, ProductionCountriesLine, ProductionGoodOption, ProductionMarketsLine,
    ProductionOverviewData, ProductionSelection,
};
use crate::presentation::{CountryRefSource, GoodRefSource, MarketRefSource};
use crate::selection::SelectionTarget;
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{BStr, CountryIdx, GoodName, MarketGood, MarketId};

/// The production of a market's good that its records give, from all
/// sources.
fn recorded_production(good: &MarketGood) -> f64 {
    good.supplied
        .iter()
        .find(|(category, _)| category.to_str() == "Production")
        .map_or(0.0, |(_, amount)| *amount)
}

/// One country's production of one good.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct ProductionCell {
    pub rgo: f64,
    pub buildings: f64,
    pub base: f64,
    /// The workers of the country's raw material of this good, in thousands.
    pub rgo_workers: f64,
}

impl ProductionCell {
    pub fn units(&self) -> f64 {
        self.rgo + self.buildings + self.base
    }
}

/// The production of one good in the world.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct WorldGood {
    /// The production that the markets record, from all sources.
    pub units: f64,
    /// The production of each market times its price.
    pub market_value: f64,
    pub rgo: f64,
    pub buildings: f64,
    pub base: f64,
    /// The production that no country has.
    pub unattributed: f64,
    pub base_price: f64,
}

impl WorldGood {
    /// The average market price, weighted by the production of each market.
    pub fn world_price(&self) -> f64 {
        if self.units > 0.0 {
            self.market_value / self.units
        } else {
            0.0
        }
    }
}

#[derive(Debug)]
pub(crate) struct ProductionTable {
    pub records: ProductionRecords,
    pub goods: Vec<String>,
    pub world: Vec<WorldGood>,
    /// The production of each country, in the order of `goods`. Only the
    /// countries that made something are here.
    pub countries: FxHashMap<CountryIdx, Vec<ProductionCell>>,
}

impl ProductionTable {
    pub fn good_index(&self, good: &str) -> Option<usize> {
        self.goods.iter().position(|name| name == good)
    }

    /// The good of an index, as a borrowed name.
    fn good_ref(&self, idx: usize) -> GoodRefSource<'_> {
        GoodRefSource(GoodName::new(BStr::new(self.goods[idx].as_bytes())))
    }

    /// The value of a country's production at base prices and at world
    /// prices.
    fn values(&self, cells: &[ProductionCell]) -> (f64, f64) {
        cells
            .iter()
            .zip(&self.world)
            .fold((0.0, 0.0), |(base, world), (cell, good)| {
                let units = cell.units();
                (
                    base + units * good.base_price,
                    world + units * good.world_price(),
                )
            })
    }
}

impl<'bump> Eu5Workspace<'bump> {
    pub(crate) fn production_table(&self) -> &ProductionTable {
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
            .iter_with_id()
            .flat_map(|(_, market)| market.goods.iter())
            .any(|good| !good.production_supplied.is_empty());
        let recorded =
            countries_recorded && provinces_recorded && pops_recorded && by_source_recorded;
        let records = ProductionRecords { recorded };

        // The world production of each good, from the markets.
        let mut world_by_good: FxHashMap<usize, WorldGood> = FxHashMap::default();
        for (_, market) in gamestate.market_manager.database.iter_with_id() {
            for market_good in market.goods {
                let units = recorded_production(market_good);
                let idx = intern(market_good.good);
                let world = world_by_good.entry(idx).or_default();
                world.units += units;
                world.market_value += units * market_good.price;
                for (source, amount) in market_good.production_supplied {
                    match source.to_str() {
                        "RawMaterials" => world.rgo += amount,
                        "Buildings" => world.buildings += amount,
                        "Base" => world.base += amount,
                        _ => {}
                    }
                }
            }
        }

        let mut countries: FxHashMap<CountryIdx, Vec<ProductionCell>> = FxHashMap::default();
        if recorded {
            // A country that owns no location and no building keeps the
            // record of its last month in the save.
            let mut live: FxHashSet<CountryIdx> = FxHashSet::default();
            for entry in gamestate.locations.iter() {
                if let Some(owner) = entry.location().owner.real_id()
                    && let Some(idx) = gamestate.countries.get(owner.country_id())
                {
                    live.insert(idx);
                }
            }
            for building in gamestate.building_manager.database.iter() {
                if let Some(idx) = gamestate.countries.get(building.owner) {
                    live.insert(idx);
                }
            }

            // Every good a country made.
            let mut totals: FxHashMap<(CountryIdx, usize), f64> = FxHashMap::default();
            for entry in gamestate.countries.iter() {
                let (Some(country), true) = (entry.data(), live.contains(&entry.idx())) else {
                    continue;
                };
                for &(good, units) in country.last_month_produced.unwrap_or_default() {
                    *totals.entry((entry.idx(), intern(good))).or_default() += units;
                }
            }

            // The raw materials of each country, from its provinces.
            let mut rgo: FxHashMap<(CountryIdx, usize), f64> = FxHashMap::default();
            for (_, province) in gamestate.provinces.database.iter() {
                let Some(province) = province else {
                    continue;
                };
                let Some(idx) = gamestate.countries.get(province.owner) else {
                    continue;
                };
                if !live.contains(&idx) {
                    continue;
                }
                for &(good, units) in province.last_month_produced.unwrap_or_default() {
                    *rgo.entry((idx, intern(good))).or_default() += units;
                }
            }

            // The workers of the raw material of each country's locations,
            // and the unemployed peasants of each market's locations.
            let mut rgo_workers: FxHashMap<(CountryIdx, usize), f64> = FxHashMap::default();
            let mut market_peasants: FxHashMap<MarketId, Vec<(Option<CountryIdx>, f64)>> =
                FxHashMap::default();
            for entry in gamestate.locations.iter() {
                let location = entry.location();
                let Some(stats) = location.population.pop_stats.as_ref() else {
                    continue;
                };
                let owner = location
                    .owner
                    .real_id()
                    .and_then(|owner| gamestate.countries.get(owner.country_id()))
                    .filter(|idx| live.contains(idx));
                if let (Some(owner), Some(good)) = (owner, location.raw_material) {
                    let workers = stats.laborers.employed_in_rgo
                        + stats.slaves.employed_in_rgo
                        + stats.peasants.employed_in_rgo;
                    if workers > 0.0 {
                        *rgo_workers.entry((owner, intern(good))).or_default() += workers;
                    }
                }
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
            let mut base: FxHashMap<(CountryIdx, usize), f64> = FxHashMap::default();
            {
                for (market_id, market) in gamestate.market_manager.database.iter_with_id() {
                    let Some(peasants) = market_peasants.get(&market_id) else {
                        continue;
                    };
                    let total: f64 = peasants.iter().map(|(_, unemployed)| unemployed).sum();
                    for market_good in market.goods {
                        let amount = market_good
                            .production_supplied
                            .iter()
                            .find(|(source, _)| source.to_str() == "Base")
                            .map_or(0.0, |(_, amount)| *amount);
                        if amount <= 0.0 || total <= 0.0 {
                            continue;
                        }
                        let good = intern(market_good.good);
                        for &(owner, unemployed) in peasants {
                            if let Some(owner) = owner {
                                *base.entry((owner, good)).or_default() +=
                                    amount * unemployed / total;
                            }
                        }
                    }
                }
            }

            let good_count = goods.len();
            fn cell(
                countries: &mut FxHashMap<CountryIdx, Vec<ProductionCell>>,
                good_count: usize,
                idx: CountryIdx,
                good: usize,
            ) -> &mut ProductionCell {
                &mut countries
                    .entry(idx)
                    .or_insert_with(|| vec![ProductionCell::default(); good_count])[good]
            }
            for (&(idx, good), &total) in &totals {
                let rgo = rgo.get(&(idx, good)).copied().unwrap_or(0.0);
                let entry = cell(&mut countries, good_count, idx, good);
                entry.rgo = rgo;
                // A province that changed hands during the month can give a
                // country more raw materials than its record.
                entry.buildings = (total - rgo).max(0.0);
            }
            for (&(idx, good), &units) in &rgo {
                if !totals.contains_key(&(idx, good)) {
                    cell(&mut countries, good_count, idx, good).rgo = units;
                }
            }
            for (&(idx, good), &units) in &base {
                cell(&mut countries, good_count, idx, good).base = units;
            }
            for (&(idx, good), &workers) in &rgo_workers {
                if let Some(cells) = countries.get_mut(&idx)
                    && cells[good].rgo > 0.0
                {
                    cells[good].rgo_workers = workers;
                }
            }
        }

        let good_count = goods.len();
        for cells in countries.values_mut() {
            cells.resize(good_count, ProductionCell::default());
        }
        let mut world: Vec<WorldGood> = (0..good_count)
            .map(|idx| world_by_good.get(&idx).copied().unwrap_or_default())
            .collect();
        for (idx, good) in world.iter_mut().enumerate() {
            good.base_price = self
                .game_data
                .good(&goods[idx])
                .map_or(0.0, |data| data.default_market_price);
            let attributed: f64 = countries.values().map(|cells| cells[idx].units()).sum();
            good.unattributed = (good.units - attributed).max(0.0);
        }

        ProductionTable {
            records,
            goods,
            world,
            countries,
        }
    }

    /// The countries that the production views mark: the selected countries,
    /// when the selection is the Players preset or whole countries.
    fn production_highlight(&self) -> FxHashSet<CountryIdx> {
        match self.selection_target() {
            Some(SelectionTarget::Players) => self.players().map(|p| p.country).collect(),
            Some(_) => self
                .whole_countries()
                .unwrap_or_default()
                .into_iter()
                .collect(),
            None => FxHashSet::default(),
        }
    }

    /// The selection block of the production views. `amount` gives the
    /// units of a country's cells and `market_amount` the units of a market's
    /// good, both as (units, base value, world value).
    fn production_selection(
        &self,
        table: &ProductionTable,
        highlight: &FxHashSet<CountryIdx>,
        amount: impl Fn(&[ProductionCell]) -> (f64, f64, f64),
        market_amount: impl Fn(usize, f64) -> (f64, f64, f64),
    ) -> Option<ProductionSelection> {
        if self.selection_state.is_empty() {
            return None;
        }

        let mut scoped_markets: Vec<MarketId> = Vec::new();
        let mut markets_total = (0.0, 0.0, 0.0);
        let good_indices: FxHashMap<&str, usize> = table
            .goods
            .iter()
            .enumerate()
            .map(|(idx, good)| (good.as_str(), idx))
            .collect();
        for (market_id, market) in self.gamestate.market_manager.database.iter_with_id() {
            let Some(center) = self.gamestate.locations.get(market.center) else {
                continue;
            };
            if !self.selection_state.contains(center) {
                continue;
            }
            scoped_markets.push(market_id);
            for market_good in market.goods {
                let Some(&good) = good_indices.get(market_good.good.to_str()) else {
                    continue;
                };
                let (units, base_value, world_value) =
                    market_amount(good, recorded_production(market_good));
                markets_total.0 += units;
                markets_total.1 += base_value;
                markets_total.2 += world_value;
            }
        }
        scoped_markets.sort_unstable_by_key(|id| id.value());

        let markets = (!scoped_markets.is_empty()).then(|| ProductionMarketsLine {
            markets: scoped_markets
                .iter()
                .map(|&market_id| MarketRefSource { market_id })
                .collect(),
            units: markets_total.0,
            base_value: markets_total.1,
            world_value: markets_total.2,
        });

        let (players, countries): (bool, Vec<CountryIdx>) = if highlight.is_empty() {
            (true, self.players().map(|p| p.country).collect())
        } else {
            (false, highlight.iter().copied().collect())
        };
        let countries = (!countries.is_empty()).then(|| {
            let mut countries = countries;
            countries.sort_unstable_by_key(|idx| idx.value());
            let mut total = (0.0, 0.0, 0.0);
            for idx in &countries {
                if let Some(cells) = table.countries.get(idx) {
                    let (units, base_value, world_value) = amount(cells);
                    total.0 += units;
                    total.1 += base_value;
                    total.2 += world_value;
                }
            }
            let within_markets = !scoped_markets.is_empty()
                && self.production_within_markets(&countries, &scoped_markets);
            ProductionCountriesLine {
                players,
                countries: countries
                    .iter()
                    .map(|&country_idx| CountryRefSource { country_idx })
                    .collect(),
                units: total.0,
                base_value: total.1,
                world_value: total.2,
                within_markets,
            }
        });

        Some(ProductionSelection { markets, countries })
    }

    /// Whether every location of the countries at the save date, and every
    /// location with a building they own, is in one of the markets. A
    /// location without a market is outside.
    fn production_within_markets(&self, countries: &[CountryIdx], markets: &[MarketId]) -> bool {
        let ids: FxHashSet<_> = countries
            .iter()
            .map(|&idx| self.gamestate.countries.index(idx).id())
            .collect();
        let in_markets = |market: Option<MarketId>| market.is_some_and(|m| markets.contains(&m));
        let locations_within = self.gamestate.locations.iter().all(|entry| {
            let location = entry.location();
            let owned = location
                .owner
                .real_id()
                .is_some_and(|owner| ids.contains(&owner.country_id()));
            !owned || in_markets(location.market)
        });
        locations_within
            && self
                .gamestate
                .building_manager
                .database
                .iter()
                .filter(|building| ids.contains(&building.owner))
                .all(|building| {
                    self.gamestate
                        .locations
                        .get(building.location)
                        .is_some_and(|idx| {
                            in_markets(self.gamestate.locations.index(idx).location().market)
                        })
                })
    }

    /// The producers of one good in the world last month. None when the
    /// save has no market with the good.
    pub(crate) fn calculate_good_production<'a>(
        &'a self,
        good: &str,
    ) -> Option<GoodProductionData<'a>> {
        let table = self.production_table();
        let idx = table.good_index(good)?;
        let world = table.world[idx];
        let highlight = self.production_highlight();

        let mut producers: Vec<GoodProducerRow> = table
            .countries
            .iter()
            .filter(|(_, cells)| cells[idx].units() > 0.0)
            .map(|(&country_idx, cells)| {
                let cell = cells[idx];
                GoodProducerRow {
                    country: CountryRefSource { country_idx },
                    rgo: cell.rgo,
                    buildings: cell.buildings,
                    base: cell.base,
                    rgo_workers: cell.rgo_workers,
                    highlighted: highlight.contains(&country_idx),
                }
            })
            .collect();
        producers.sort_by(|a, b| {
            let units = |row: &GoodProducerRow| row.rgo + row.buildings + row.base;
            units(b).total_cmp(&units(a)).then(
                a.country
                    .country_idx
                    .value()
                    .cmp(&b.country.country_idx.value()),
            )
        });

        let selection = self.production_selection(
            table,
            &highlight,
            |cells| {
                let units = cells[idx].units();
                (units, units * world.base_price, units * world.world_price())
            },
            |good, units| {
                if good == idx {
                    (units, units * world.base_price, units * world.world_price())
                } else {
                    (0.0, 0.0, 0.0)
                }
            },
        );

        Some(GoodProductionData {
            records: table.records.clone(),
            good: table.good_ref(idx),
            world_units: world.units,
            rgo_units: world.rgo,
            building_units: world.buildings,
            base_units: world.base,
            unattributed_units: world.unattributed,
            base_price: self
                .game_data
                .good(good)
                .map(|data| data.default_market_price),
            world_price: world.world_price(),
            producers,
            selection,
        })
    }

    /// The production of all goods by country last month.
    pub(crate) fn calculate_production_overview(&self) -> ProductionOverviewData<'_> {
        let table = self.production_table();
        let highlight = self.production_highlight();

        let mut goods: Vec<ProductionGoodOption<'_>> = table
            .world
            .iter()
            .enumerate()
            .filter(|(_, world)| world.units > 0.0)
            .map(|(idx, world)| ProductionGoodOption {
                good: table.good_ref(idx),
                world_units: world.units,
                world_base_value: world.units * world.base_price,
            })
            .collect();
        goods.sort_by(|a, b| {
            b.world_base_value
                .total_cmp(&a.world_base_value)
                .then(a.good.0.to_str().cmp(b.good.0.to_str()))
        });

        let mut countries: Vec<CountryProductionValueRow<'_>> = table
            .countries
            .iter()
            .filter_map(|(&country_idx, cells)| {
                let (base_value, world_value) = table.values(cells);
                if base_value <= 0.0 && world_value <= 0.0 {
                    return None;
                }
                let mut made: Vec<(usize, f64)> = cells
                    .iter()
                    .enumerate()
                    .filter(|(_, cell)| cell.units() > 0.0)
                    .map(|(idx, cell)| (idx, cell.units() * table.world[idx].base_price))
                    .collect();
                made.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
                Some(CountryProductionValueRow {
                    country: CountryRefSource { country_idx },
                    base_value,
                    world_value,
                    good_count: made.len() as u32,
                    top_goods: made
                        .iter()
                        .take(3)
                        .map(|&(idx, _)| table.good_ref(idx))
                        .collect(),
                    highlighted: highlight.contains(&country_idx),
                })
            })
            .collect();
        countries.sort_by(|a, b| {
            b.base_value.total_cmp(&a.base_value).then(
                a.country
                    .country_idx
                    .value()
                    .cmp(&b.country.country_idx.value()),
            )
        });

        let world_base_value = table
            .world
            .iter()
            .map(|world| world.units * world.base_price)
            .sum();
        let world_value = table.world.iter().map(|world| world.market_value).sum();
        let unattributed_base_value = table
            .world
            .iter()
            .map(|world| world.unattributed * world.base_price)
            .sum();
        let unattributed_world_value = table
            .world
            .iter()
            .map(|world| world.unattributed * world.world_price())
            .sum();

        let selection = self.production_selection(
            table,
            &highlight,
            |cells| {
                let (base_value, world_value) = table.values(cells);
                let units = cells.iter().map(ProductionCell::units).sum();
                (units, base_value, world_value)
            },
            |good, units| {
                let world = &table.world[good];
                (units, units * world.base_price, units * world.world_price())
            },
        );

        ProductionOverviewData {
            records: table.records.clone(),
            world_base_value,
            world_value,
            unattributed_base_value,
            unattributed_world_value,
            goods,
            countries,
            selection,
        }
    }

    /// One country's production in the world last month, with its rank
    /// among the producers. None when the index is out of range.
    pub(crate) fn calculate_country_production(
        &self,
        country_idx: CountryIdx,
    ) -> Option<CountryProductionData<'_>> {
        if country_idx.value() as usize >= self.gamestate.countries.len() {
            return None;
        }
        let table = self.production_table();
        let empty = vec![ProductionCell::default(); table.goods.len()];
        let cells = table.countries.get(&country_idx).unwrap_or(&empty);
        let (base_value, _) = table.values(cells);
        let base_values: Vec<f64> = table
            .countries
            .values()
            .map(|cells| table.values(cells).0)
            .filter(|&value| value > 0.0)
            .collect();
        let rank = if base_value > 0.0 {
            1 + base_values
                .iter()
                .filter(|&&value| value > base_value)
                .count() as u32
        } else {
            0
        };

        let mut goods: Vec<CountryGoodProductionRow<'_>> = cells
            .iter()
            .enumerate()
            .filter(|(_, cell)| cell.units() > 0.0)
            .map(|(idx, cell)| {
                let units = cell.units();
                let mut rank = 1;
                let mut producer_count = 0;
                for other in table.countries.values() {
                    let other_units = other[idx].units();
                    if other_units > 0.0 {
                        producer_count += 1;
                        if other_units > units {
                            rank += 1;
                        }
                    }
                }
                CountryGoodProductionRow {
                    good: table.good_ref(idx),
                    units,
                    world_units: table.world[idx].units,
                    base_value: units * table.world[idx].base_price,
                    rank,
                    producer_count,
                }
            })
            .collect();
        goods.sort_by(|a, b| {
            b.base_value
                .total_cmp(&a.base_value)
                .then(a.good.0.to_str().cmp(b.good.0.to_str()))
        });

        Some(CountryProductionData {
            records: table.records.clone(),
            base_value,
            world_base_value: table
                .world
                .iter()
                .map(|world| world.units * world.base_price)
                .sum(),
            rank,
            producer_count: base_values.len() as u32,
            goods,
        })
    }
}
