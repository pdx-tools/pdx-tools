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
//! no longer owns a location or a building keeps its last record in the save,
//! so only the countries that own one count.

use super::Eu5Workspace;
use super::rank::RankCount;
use crate::insights::production::workspace::{
    GoodMarketRow, GoodProducerRow, GoodProductionData, ProductionCountryRow, ProductionGoodRow,
    ProductionGoodsData, ProductionInsightData, ProductionMarketRow,
};
use crate::insights::production::{
    GoodSelection, ProductionGood, ProductionRecords, ProductionScope,
};
use crate::presentation::{CountryRefSource, GoodRefSource, MarketRefSource};
use crate::selection::{SelectionSet, SelectionTarget};
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{BStr, CountryIdx, GoodName, LocationIdx, MarketGood, MarketId};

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

/// One market's production of one good.
#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct MarketCell {
    /// The production that the market records, from all sources.
    pub units: f64,
    pub rgo: f64,
    pub buildings: f64,
    pub base: f64,
    pub price: f64,
    /// What the market had of the good, and what it wanted, a month.
    pub supply: f64,
    pub demand: f64,
}

/// What one market made, in the order of the table's goods.
#[derive(Debug)]
pub(crate) struct MarketProduction {
    pub id: MarketId,
    pub center: Option<LocationIdx>,
    pub cells: Vec<MarketCell>,
}

/// Units by source and value, summed over a scope.
#[derive(Debug, Default, Clone, Copy)]
struct GoodTotals {
    units: f64,
    rgo: f64,
    buildings: f64,
    base: f64,
    base_value: f64,
    market_value: f64,
    /// The supply and demand of the markets in scope; zero for countries.
    supply: f64,
    demand: f64,
}

#[derive(Debug)]
pub(crate) struct ProductionTable {
    pub records: ProductionRecords,
    pub goods: Vec<String>,
    pub world: Vec<WorldGood>,
    pub markets: Vec<MarketProduction>,
    /// The production of each country, in the order of `goods`. Only the
    /// countries that made something are here.
    pub countries: FxHashMap<CountryIdx, Vec<ProductionCell>>,
    /// The countries in `countries` that own no land, only buildings.
    pub landless: usize,
}

impl ProductionTable {
    pub fn good_index(&self, good: &str) -> Option<usize> {
        self.goods.iter().position(|name| name == good)
    }

    /// The good of an index, as a borrowed name.
    fn good_ref(&self, idx: usize) -> GoodRefSource<'_> {
        GoodRefSource(GoodName::new(BStr::new(self.goods[idx].as_bytes())))
    }

    /// The value of a country's production at base prices and at market
    /// prices, each good at the average price of the markets that made it.
    fn values(&self, cells: &[ProductionCell]) -> (f64, f64) {
        cells
            .iter()
            .zip(&self.world)
            .fold((0.0, 0.0), |(base, market), (cell, good)| {
                let units = cell.units();
                (
                    base + units * good.base_price,
                    market + units * good.world_price(),
                )
            })
    }

    /// The value of a market's production at base prices and at its prices.
    fn market_values(&self, cells: &[MarketCell]) -> (f64, f64) {
        cells
            .iter()
            .zip(&self.world)
            .fold((0.0, 0.0), |(base, market), (cell, good)| {
                (
                    base + cell.units * good.base_price,
                    market + cell.units * cell.price,
                )
            })
    }

    fn world_base_value(&self) -> f64 {
        self.world.iter().map(|w| w.units * w.base_price).sum()
    }

    fn world_market_value(&self) -> f64 {
        self.world.iter().map(|w| w.market_value).sum()
    }

    fn world_good_count(&self) -> u32 {
        self.world.iter().filter(|w| w.units > 0.0).count() as u32
    }

    /// The goods with the most base value, at most three.
    fn top_goods(&self, base_values: impl Iterator<Item = f64>) -> (u32, Vec<GoodRefSource<'_>>) {
        let mut made: Vec<(usize, f64)> = base_values
            .enumerate()
            .filter(|(_, value)| *value > 0.0)
            .collect();
        made.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        let top = made
            .iter()
            .take(3)
            .map(|&(idx, _)| self.good_ref(idx))
            .collect();
        (made.len() as u32, top)
    }

    /// The rows of the goods a scope made, the most base value first.
    fn good_rows(
        &self,
        totals: &[GoodTotals],
        rank: impl Fn(usize) -> Placing,
    ) -> Vec<ProductionGoodRow<'_>> {
        let mut rows: Vec<(usize, ProductionGoodRow<'_>)> = totals
            .iter()
            .enumerate()
            .filter(|(_, total)| total.units > 0.0)
            .map(|(idx, total)| {
                let placing = rank(idx);
                let row = ProductionGoodRow {
                    good: self.good_ref(idx),
                    units: total.units,
                    rgo: total.rgo,
                    buildings: total.buildings,
                    base: total.base,
                    base_value: total.base_value,
                    market_value: total.market_value,
                    supply: total.supply,
                    demand: total.demand,
                    world_units: self.world[idx].units,
                    rank: placing.rank,
                    tied: placing.tied,
                    producer_count: placing.count,
                };
                (idx, row)
            })
            .collect();
        rows.sort_by(|(a_idx, a), (b_idx, b)| {
            b.base_value
                .total_cmp(&a.base_value)
                .then(self.goods[*a_idx].cmp(&self.goods[*b_idx]))
        });
        rows.into_iter().map(|(_, row)| row).collect()
    }

    /// The goods data of a scope with these totals.
    fn goods_data(
        &self,
        totals: &[GoodTotals],
        placing: Placing,
        good_rank: impl Fn(usize) -> Placing,
    ) -> ProductionGoodsData<'_> {
        ProductionGoodsData {
            records: self.records.clone(),
            base_value: totals.iter().map(|t| t.base_value).sum(),
            market_value: totals.iter().map(|t| t.market_value).sum(),
            world_base_value: self.world_base_value(),
            world_market_value: self.world_market_value(),
            world_good_count: self.world_good_count(),
            rank: placing.rank,
            tied: placing.tied,
            producer_count: placing.count,
            landless_producer_count: self.landless as u32,
            goods: self.good_rows(totals, good_rank),
        }
    }

    fn country_totals(&self, cells: &[ProductionCell]) -> Vec<GoodTotals> {
        cells
            .iter()
            .zip(&self.world)
            .map(|(cell, world)| GoodTotals {
                units: cell.units(),
                rgo: cell.rgo,
                buildings: cell.buildings,
                base: cell.base,
                base_value: cell.units() * world.base_price,
                market_value: cell.units() * world.world_price(),
                ..GoodTotals::default()
            })
            .collect()
    }

    fn add_market_totals(&self, totals: &mut [GoodTotals], cells: &[MarketCell]) {
        for ((total, cell), world) in totals.iter_mut().zip(cells).zip(&self.world) {
            total.units += cell.units;
            total.rgo += cell.rgo;
            total.buildings += cell.buildings;
            total.base += cell.base;
            total.base_value += cell.units * world.base_price;
            total.market_value += cell.units * cell.price;
            total.supply += cell.supply;
            total.demand += cell.demand;
        }
    }
}

/// The rank of `value` among the positive `values`, and their count. Zero
/// rank when `value` is not positive.
fn rank_among(value: f64, values: impl Iterator<Item = f64>) -> Placing {
    let mut rank = RankCount::default();
    let mut count = 0;
    for other in values.filter(|&v| v > 0.0) {
        count += 1;
        rank.see(other, value);
    }
    if value > 0.0 {
        Placing {
            rank: rank.rank(),
            tied: rank.tied,
            count,
        }
    } else {
        Placing {
            count,
            ..Placing::default()
        }
    }
}

/// A scope's rank among the countries, or the markets, that made something,
/// and how many there are. A rank of zero is no rank.
#[derive(Debug, Clone, Copy, Default)]
struct Placing {
    rank: u32,
    tied: u32,
    count: u32,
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
        let mut markets: Vec<MarketProduction> = Vec::new();
        for (market_id, market) in gamestate.market_manager.database.iter_with_id() {
            let mut cells: Vec<MarketCell> = Vec::new();
            for market_good in market.goods {
                let units = recorded_production(market_good);
                let idx = intern(market_good.good);
                let mut cell = MarketCell {
                    units,
                    price: market_good.price,
                    supply: market_good.supply,
                    demand: market_good.demand,
                    ..MarketCell::default()
                };
                for (source, amount) in market_good.production_supplied {
                    match source.to_str() {
                        "RawMaterials" => cell.rgo += amount,
                        "Buildings" => cell.buildings += amount,
                        "Base" => cell.base += amount,
                        _ => {}
                    }
                }
                let world = world_by_good.entry(idx).or_default();
                world.units += units;
                world.market_value += units * market_good.price;
                world.rgo += cell.rgo;
                world.buildings += cell.buildings;
                world.base += cell.base;
                if cells.len() <= idx {
                    cells.resize(idx + 1, MarketCell::default());
                }
                cells[idx] = cell;
            }
            markets.push(MarketProduction {
                id: market_id,
                center: gamestate.locations.get(market.center),
                cells,
            });
        }

        let mut countries: FxHashMap<CountryIdx, Vec<ProductionCell>> = FxHashMap::default();
        let mut landed: FxHashSet<CountryIdx> = FxHashSet::default();
        if recorded {
            // A country that owns no location and no building keeps the
            // record of its last month in the save.
            for entry in gamestate.locations.iter() {
                if let Some(owner) = entry.location().owner.real_id()
                    && let Some(idx) = gamestate.countries.get(owner.country_id())
                {
                    landed.insert(idx);
                }
            }
            let mut live = landed.clone();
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
                            *base.entry((owner, good)).or_default() += amount * unemployed / total;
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

        for market in &mut markets {
            market.cells.resize(good_count, MarketCell::default());
        }

        let landless = countries.keys().filter(|idx| !landed.contains(idx)).count();
        ProductionTable {
            records,
            goods,
            world,
            markets,
            countries,
            landless,
        }
    }

    /// The countries selected whole, or the players.
    fn production_selected_countries(&self) -> FxHashSet<CountryIdx> {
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

    /// The market's center is in the selection, or without a selection, the
    /// market has a center, as in the Markets insight.
    fn production_market_in_scope(&self, market: &MarketProduction) -> bool {
        market.center.is_some_and(|center| {
            self.selection_state.is_empty() || self.selection_state.contains(center)
        })
    }

    /// A selection of countries is the countries' own production, wherever it
    /// was made; any other selection is the markets whose center is in it, as
    /// in the Markets insight.
    fn production_scope(&self) -> ProductionScope {
        match self.selection_target() {
            None => ProductionScope::World,
            Some(SelectionTarget::Players | SelectionTarget::Set(SelectionSet::Countries(_))) => {
                ProductionScope::Countries
            }
            Some(_) => ProductionScope::Markets,
        }
    }

    /// Markets › Production: what the scope made last month.
    pub(crate) fn calculate_production_insight(&self) -> ProductionInsightData<'_> {
        let table = self.production_table();
        let scope = self.production_scope();

        let mut totals = vec![GoodTotals::default(); table.goods.len()];
        let mut markets: Vec<ProductionMarketRow<'_>> = Vec::new();
        if scope != ProductionScope::Countries {
            for market in &table.markets {
                if !self.production_market_in_scope(market) {
                    continue;
                }
                table.add_market_totals(&mut totals, &market.cells);
                let (base_value, market_value) = table.market_values(&market.cells);
                if base_value <= 0.0 {
                    continue;
                }
                let (good_count, top_goods) = table.top_goods(
                    market
                        .cells
                        .iter()
                        .zip(&table.world)
                        .map(|(cell, world)| cell.units * world.base_price),
                );
                markets.push(ProductionMarketRow {
                    market: MarketRefSource {
                        market_id: market.id,
                    },
                    base_value,
                    market_value,
                    good_count,
                    top_goods,
                });
            }
            markets.sort_by(|a, b| {
                b.base_value
                    .total_cmp(&a.base_value)
                    .then(a.market.market_id.value().cmp(&b.market.market_id.value()))
            });
        }

        let mut countries: Vec<ProductionCountryRow<'_>> = Vec::new();
        if scope != ProductionScope::Markets {
            let selected = self.production_selected_countries();
            for (&country_idx, cells) in &table.countries {
                if scope == ProductionScope::Countries && !selected.contains(&country_idx) {
                    continue;
                }
                if scope == ProductionScope::Countries {
                    for (total, good) in totals.iter_mut().zip(table.country_totals(cells)) {
                        total.units += good.units;
                        total.rgo += good.rgo;
                        total.buildings += good.buildings;
                        total.base += good.base;
                        total.base_value += good.base_value;
                        total.market_value += good.market_value;
                    }
                }
                let (base_value, market_value) = table.values(cells);
                if base_value <= 0.0 {
                    continue;
                }
                let (good_count, top_goods) = table.top_goods(
                    cells
                        .iter()
                        .zip(&table.world)
                        .map(|(cell, world)| cell.units() * world.base_price),
                );
                countries.push(ProductionCountryRow {
                    country: CountryRefSource { country_idx },
                    base_value,
                    market_value,
                    good_count,
                    top_goods,
                });
            }
            countries.sort_by(|a, b| {
                b.base_value.total_cmp(&a.base_value).then(
                    a.country
                        .country_idx
                        .value()
                        .cmp(&b.country.country_idx.value()),
                )
            });
        }

        ProductionInsightData {
            scope,
            goods: table.goods_data(&totals, Placing::default(), |_| Placing::default()),
            markets,
            countries,
        }
    }

    /// The good of a name, if the save's markets made it.
    pub(crate) fn production_good(&self, name: &str) -> Option<ProductionGood> {
        self.production_table().good_index(name).map(ProductionGood)
    }

    /// Who made one good in the world last month. The rows of the
    /// production scope are selected: countries or markets, as in Markets ›
    /// Production.
    pub(crate) fn calculate_good_production(&self, good: ProductionGood) -> GoodProductionData<'_> {
        let table = self.production_table();
        let ProductionGood(idx) = good;
        let world = table.world[idx];
        let scope = self.production_scope();
        let selected = match scope {
            ProductionScope::Countries => self.production_selected_countries(),
            _ => FxHashSet::default(),
        };

        let mut markets: Vec<GoodMarketRow> = table
            .markets
            .iter()
            .filter(|market| market.cells[idx].units > 0.0)
            .map(|market| {
                let cell = market.cells[idx];
                GoodMarketRow {
                    market: MarketRefSource {
                        market_id: market.id,
                    },
                    units: cell.units,
                    rgo: cell.rgo,
                    buildings: cell.buildings,
                    base: cell.base,
                    price: cell.price,
                    supply: cell.supply,
                    demand: cell.demand,
                    selected: scope == ProductionScope::Markets
                        && self.production_market_in_scope(market),
                }
            })
            .collect();
        markets.sort_by(|a, b| {
            b.units
                .total_cmp(&a.units)
                .then(a.market.market_id.value().cmp(&b.market.market_id.value()))
        });

        let mut producers: Vec<GoodProducerRow> = table
            .countries
            .iter()
            .filter(|(_, cells)| cells[idx].units() > 0.0)
            .map(|(&country_idx, cells)| {
                let cell = cells[idx];
                GoodProducerRow {
                    country: CountryRefSource { country_idx },
                    units: cell.units(),
                    rgo: cell.rgo,
                    buildings: cell.buildings,
                    base: cell.base,
                    rgo_workers: cell.rgo_workers,
                    selected: selected.contains(&country_idx),
                }
            })
            .collect();
        producers.sort_by(|a, b| {
            b.units.total_cmp(&a.units).then(
                a.country
                    .country_idx
                    .value()
                    .cmp(&b.country.country_idx.value()),
            )
        });

        let mut sum = GoodSelection {
            scope,
            count: 0,
            units: 0.0,
            rgo: 0.0,
            buildings: 0.0,
            base: 0.0,
            market_price: None,
        };
        let mut market_value = 0.0;
        for row in markets.iter().filter(|row| row.selected) {
            sum.count += 1;
            sum.units += row.units;
            sum.rgo += row.rgo;
            sum.buildings += row.buildings;
            sum.base += row.base;
            market_value += row.units * row.price;
        }
        for row in producers.iter().filter(|row| row.selected) {
            sum.count += 1;
            sum.units += row.units;
            sum.rgo += row.rgo;
            sum.buildings += row.buildings;
            sum.base += row.base;
        }
        if scope == ProductionScope::Markets && sum.units > 0.0 {
            sum.market_price = Some(market_value / sum.units);
        }
        let selection = (sum.count > 0).then_some(sum);

        GoodProductionData {
            selection,
            records: table.records.clone(),
            good: table.good_ref(idx),
            world_units: world.units,
            rgo_units: world.rgo,
            building_units: world.buildings,
            base_units: world.base,
            base_price: world.base_price,
            market_price: world.world_price(),
            unattributed_units: world.unattributed,
            markets,
            producers,
        }
    }

    /// One country's production last month, good by good, with its ranks
    /// among the countries that made each good.
    pub(crate) fn calculate_country_production(
        &self,
        country_idx: CountryIdx,
    ) -> ProductionGoodsData<'_> {
        let table = self.production_table();
        let empty = vec![ProductionCell::default(); table.goods.len()];
        let cells = table.countries.get(&country_idx).unwrap_or(&empty);
        let totals = table.country_totals(cells);
        let base_value: f64 = totals.iter().map(|t| t.base_value).sum();
        let rank = rank_among(
            base_value,
            table.countries.values().map(|cells| table.values(cells).0),
        );
        table.goods_data(&totals, rank, |idx| {
            rank_among(
                cells[idx].units(),
                table.countries.values().map(|other| other[idx].units()),
            )
        })
    }

    /// One market's production last month, good by good, with its ranks
    /// among the markets that made each good. None for an unknown market.
    pub(crate) fn calculate_market_production(
        &self,
        market_id: MarketId,
    ) -> Option<ProductionGoodsData<'_>> {
        let table = self.production_table();
        let market = table.markets.iter().find(|market| market.id == market_id)?;
        let mut totals = vec![GoodTotals::default(); table.goods.len()];
        table.add_market_totals(&mut totals, &market.cells);
        let base_value: f64 = totals.iter().map(|t| t.base_value).sum();
        // Ranked among the markets that Markets › Production lists: those
        // with a known center.
        let listed = || table.markets.iter().filter(|other| other.center.is_some());
        let rank = rank_among(
            base_value,
            listed().map(|other| table.market_values(&other.cells).0),
        );
        Some(table.goods_data(&totals, rank, |idx| {
            rank_among(
                market.cells[idx].units,
                listed().map(|other| other.cells[idx].units),
            )
        }))
    }
}
