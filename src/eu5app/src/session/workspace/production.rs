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
use crate::insights::production::{GoodSelection, ProductionGood, ProductionScope};
use crate::presentation::{CountryRefSource, GoodRefSource, MarketRefSource};
use crate::selection::{SelectionSet, SelectionTarget};
use eu5save::hash::{FxHashMap, FxHashSet};
use eu5save::models::{BStr, CountryIdx, GoodName, LocationIdx, MarketId};

/// What a country, a market, or a scope of them made of one good.
#[derive(Debug, Default, Clone, Copy)]
struct GoodCell {
    units: f64,
    rgo: f64,
    buildings: f64,
    base: f64,
    base_value: f64,
    /// At the prices of the markets that made the units. A country's units
    /// are at the average price of the world's markets.
    market_value: f64,
    /// What the markets had of the good, and what they wanted, a month. Zero
    /// for countries, whose goods cross markets.
    supply: f64,
    demand: f64,
}

impl GoodCell {
    /// The average market price, weighted by the units that each market made.
    fn market_price(&self) -> f64 {
        if self.units > 0.0 {
            self.market_value / self.units
        } else {
            0.0
        }
    }
}

impl std::ops::AddAssign for GoodCell {
    fn add_assign(&mut self, rhs: Self) {
        self.units += rhs.units;
        self.rgo += rhs.rgo;
        self.buildings += rhs.buildings;
        self.base += rhs.base;
        self.base_value += rhs.base_value;
        self.market_value += rhs.market_value;
        self.supply += rhs.supply;
        self.demand += rhs.demand;
    }
}

/// The cell of a good, in cells that grow as goods are found.
fn cell_mut(cells: &mut Vec<GoodCell>, good: usize) -> &mut GoodCell {
    if cells.len() <= good {
        cells.resize(good + 1, GoodCell::default());
    }
    &mut cells[good]
}

fn add_cells(total: &mut [GoodCell], cells: &[GoodCell]) {
    for (total, cell) in total.iter_mut().zip(cells) {
        *total += *cell;
    }
}

fn base_value(cells: &[GoodCell]) -> f64 {
    cells.iter().map(|cell| cell.base_value).sum()
}

fn market_value(cells: &[GoodCell]) -> f64 {
    cells.iter().map(|cell| cell.market_value).sum()
}

#[derive(Debug)]
struct MarketProduction {
    id: MarketId,
    center: Option<LocationIdx>,
    cells: Vec<GoodCell>,
}

/// Production by good. Each list of cells is in the order of `goods`.
#[derive(Debug)]
pub(super) struct ProductionTable {
    recorded: bool,
    goods: Vec<String>,
    base_prices: Vec<f64>,
    /// The sum of the markets, which can be more than that of the countries:
    /// no country has the base production of unowned land.
    world: Vec<GoodCell>,
    markets: Vec<MarketProduction>,
    /// The countries with a record that still own a location or a building.
    countries: FxHashMap<CountryIdx, Vec<GoodCell>>,
    /// The workers of the raw material of each country's locations, in
    /// thousands.
    rgo_workers: FxHashMap<(CountryIdx, usize), f64>,
    /// The countries that made something and own no land, only buildings.
    landless: usize,
}

impl ProductionTable {
    fn good_ref(&self, idx: usize) -> GoodRefSource<'_> {
        GoodRefSource(GoodName::new(BStr::new(self.goods[idx].as_bytes())))
    }

    /// The number of goods made, and the three with the most base value.
    fn top_goods(&self, cells: &[GoodCell]) -> (u32, Vec<GoodRefSource<'_>>) {
        let mut made: Vec<(usize, f64)> = cells
            .iter()
            .map(|cell| cell.base_value)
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

    fn goods_data(
        &self,
        cells: &[GoodCell],
        placing: Placing,
        good_placing: impl Fn(usize) -> Placing,
    ) -> ProductionGoodsData<'_> {
        let mut made: Vec<(usize, &GoodCell)> = cells
            .iter()
            .enumerate()
            .filter(|(_, cell)| cell.units > 0.0)
            .collect();
        made.sort_by(|(a_idx, a), (b_idx, b)| {
            b.base_value
                .total_cmp(&a.base_value)
                .then(self.goods[*a_idx].cmp(&self.goods[*b_idx]))
        });
        let goods = made
            .into_iter()
            .map(|(idx, cell)| {
                let placing = good_placing(idx);
                ProductionGoodRow {
                    good: self.good_ref(idx),
                    units: cell.units,
                    base_value: cell.base_value,
                    market_value: cell.market_value,
                    supply: cell.supply,
                    demand: cell.demand,
                    world_units: self.world[idx].units,
                    rank: placing.rank,
                    tied: placing.tied,
                    producer_count: placing.count,
                }
            })
            .collect();
        ProductionGoodsData {
            recorded: self.recorded,
            base_value: base_value(cells),
            market_value: market_value(cells),
            world_base_value: base_value(&self.world),
            world_market_value: market_value(&self.world),
            rank: placing.rank,
            tied: placing.tied,
            producer_count: placing.count,
            landless_producer_count: self.landless as u32,
            goods,
        }
    }

    /// The goods data of one country or market, ranked among its `peers`,
    /// itself included.
    fn ranked_goods_data<'a>(
        &self,
        cells: &[GoodCell],
        peers: impl Iterator<Item = &'a [GoodCell]> + Clone,
    ) -> ProductionGoodsData<'_> {
        let placing = Placing::among(base_value(cells), peers.clone().map(base_value));
        self.goods_data(cells, placing, |idx| {
            Placing::among(cells[idx].units, peers.clone().map(|peer| peer[idx].units))
        })
    }
}

/// A rank among the countries, or the markets, that made something, and how
/// many there are. A rank of zero is no rank.
#[derive(Debug, Clone, Copy, Default)]
struct Placing {
    rank: u32,
    tied: u32,
    count: u32,
}

impl Placing {
    fn among(value: f64, values: impl Iterator<Item = f64>) -> Self {
        let mut rank = RankCount::default();
        let mut count = 0;
        for other in values.filter(|&v| v > 0.0) {
            count += 1;
            rank.see(other, value);
        }
        Placing {
            rank: if value > 0.0 { rank.rank() } else { 0 },
            tied: rank.tied,
            count,
        }
    }
}

impl<'bump> Eu5Workspace<'bump> {
    fn production_table(&self) -> &ProductionTable {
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

        let mut markets: Vec<MarketProduction> = Vec::new();
        for (market_id, market) in gamestate.market_manager.database.iter_with_id() {
            let mut cells: Vec<GoodCell> = Vec::new();
            for market_good in market.goods {
                let units = market_good
                    .supplied
                    .iter()
                    .find(|(category, _)| category.to_str() == "Production")
                    .map_or(0.0, |(_, amount)| *amount);
                let cell = cell_mut(&mut cells, intern(market_good.good));
                cell.units = units;
                cell.market_value = units * market_good.price;
                cell.supply = market_good.supply;
                cell.demand = market_good.demand;
                for (source, amount) in market_good.production_supplied {
                    match source.to_str() {
                        "RawMaterials" => cell.rgo += amount,
                        "Buildings" => cell.buildings += amount,
                        "Base" => cell.base += amount,
                        _ => {}
                    }
                }
            }
            markets.push(MarketProduction {
                id: market_id,
                center: gamestate.locations.get(market.center),
                cells,
            });
        }

        let mut countries: FxHashMap<CountryIdx, Vec<GoodCell>> = FxHashMap::default();
        let mut rgo_workers: FxHashMap<(CountryIdx, usize), f64> = FxHashMap::default();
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
                if let Some(owner) = building.owner.real_id()
                    && let Some(idx) = gamestate.countries.get(owner.country_id())
                {
                    live.insert(idx);
                }
            }

            // A country's record is its raw materials and the output of its
            // buildings, so the buildings are what its provinces leave of it.
            for entry in gamestate.countries.iter() {
                let (Some(country), true) = (entry.data(), live.contains(&entry.idx())) else {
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
                let Some(idx) = gamestate.countries.get(province.owner) else {
                    continue;
                };
                if !live.contains(&idx) {
                    continue;
                }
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
                let owner = location
                    .owner
                    .real_id()
                    .and_then(|owner| gamestate.countries.get(owner.country_id()));
                if let (Some(owner), Some(good)) = (owner, location.raw_material) {
                    let workers = stats.laborers.employed_in_rgo
                        + stats.slaves.employed_in_rgo
                        + stats.peasants.employed_in_rgo;
                    *rgo_workers.entry((owner, intern(good))).or_default() += workers;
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
            for market in &markets {
                let Some(peasants) = market_peasants.get(&market.id) else {
                    continue;
                };
                let total: f64 = peasants.iter().map(|(_, unemployed)| unemployed).sum();
                for (good, made) in market.cells.iter().enumerate() {
                    if made.base <= 0.0 {
                        continue;
                    }
                    for &(owner, unemployed) in peasants {
                        if let Some(owner) = owner {
                            let cells = countries.entry(owner).or_default();
                            cell_mut(cells, good).base += made.base * unemployed / total;
                        }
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
        let mut world = vec![GoodCell::default(); goods.len()];
        for market in &mut markets {
            market.cells.resize(goods.len(), GoodCell::default());
            for (cell, base_price) in market.cells.iter_mut().zip(&base_prices) {
                cell.base_value = cell.units * base_price;
            }
            add_cells(&mut world, &market.cells);
        }
        for cells in countries.values_mut() {
            cells.resize(goods.len(), GoodCell::default());
            for ((cell, base_price), world) in cells.iter_mut().zip(&base_prices).zip(&world) {
                cell.units = cell.rgo + cell.buildings + cell.base;
                cell.base_value = cell.units * base_price;
                cell.market_value = cell.units * world.market_price();
            }
        }

        let landless = countries
            .iter()
            .filter(|(idx, cells)| !landed.contains(idx) && base_value(cells) > 0.0)
            .count();
        ProductionTable {
            recorded,
            goods,
            base_prices,
            world,
            markets,
            countries,
            rgo_workers,
            landless,
        }
    }

    /// What the selection covers: a selection of countries, or the players,
    /// is the countries' own production, wherever it was made; any other
    /// selection is the markets whose center is in it, as in the Markets
    /// insight. The countries are empty unless the scope is countries.
    fn production_selection(&self) -> (ProductionScope, FxHashSet<CountryIdx>) {
        match self.selection_target() {
            None => (ProductionScope::World, FxHashSet::default()),
            Some(SelectionTarget::Players) => (
                ProductionScope::Countries,
                self.players().map(|p| p.country).collect(),
            ),
            Some(SelectionTarget::Set(SelectionSet::Countries(countries))) => {
                (ProductionScope::Countries, countries.into_iter().collect())
            }
            Some(_) => (ProductionScope::Markets, FxHashSet::default()),
        }
    }

    /// The market's center is in the selection, or without a selection, the
    /// market has a center, as in the Markets insight.
    fn production_market_in_scope(&self, market: &MarketProduction) -> bool {
        market.center.is_some_and(|center| {
            self.selection_state.is_empty() || self.selection_state.contains(center)
        })
    }

    /// Markets › Production: what the scope made last month.
    pub(crate) fn calculate_production_insight(&self) -> ProductionInsightData<'_> {
        let table = self.production_table();
        let (scope, selected) = self.production_selection();

        let mut total = vec![GoodCell::default(); table.goods.len()];
        let mut markets: Vec<ProductionMarketRow<'_>> = Vec::new();
        if scope != ProductionScope::Countries {
            for market in &table.markets {
                if !self.production_market_in_scope(market) {
                    continue;
                }
                add_cells(&mut total, &market.cells);
                let (good_count, top_goods) = table.top_goods(&market.cells);
                if good_count == 0 {
                    continue;
                }
                markets.push(ProductionMarketRow {
                    market: MarketRefSource {
                        market_id: market.id,
                    },
                    base_value: base_value(&market.cells),
                    market_value: market_value(&market.cells),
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
            for (&country_idx, cells) in &table.countries {
                if scope == ProductionScope::Countries {
                    if !selected.contains(&country_idx) {
                        continue;
                    }
                    add_cells(&mut total, cells);
                }
                let (good_count, top_goods) = table.top_goods(cells);
                if good_count == 0 {
                    continue;
                }
                countries.push(ProductionCountryRow {
                    country: CountryRefSource { country_idx },
                    base_value: base_value(cells),
                    market_value: market_value(cells),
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
            goods: table.goods_data(&total, Placing::default(), |_| Placing::default()),
            markets,
            countries,
        }
    }

    /// The good of a name, if the save's markets have it.
    pub(crate) fn production_good(&self, name: &str) -> Option<ProductionGood> {
        self.production_table()
            .goods
            .iter()
            .position(|good| good == name)
            .map(ProductionGood)
    }

    /// Who made one good in the world last month. The rows of the
    /// production scope are selected: countries or markets, as in Markets ›
    /// Production.
    pub(crate) fn calculate_good_production(&self, good: ProductionGood) -> GoodProductionData<'_> {
        let table = self.production_table();
        let ProductionGood(idx) = good;
        let world = table.world[idx];
        let (scope, selected_countries) = self.production_selection();
        let mut selection = GoodCell::default();

        let mut markets: Vec<GoodMarketRow> = Vec::new();
        for market in &table.markets {
            let cell = market.cells[idx];
            if cell.units <= 0.0 {
                continue;
            }
            let selected =
                scope == ProductionScope::Markets && self.production_market_in_scope(market);
            if selected {
                selection += cell;
            }
            markets.push(GoodMarketRow {
                market: MarketRefSource {
                    market_id: market.id,
                },
                units: cell.units,
                price: cell.market_price(),
                supply: cell.supply,
                demand: cell.demand,
                selected,
            });
        }
        markets.sort_by(|a, b| {
            b.units
                .total_cmp(&a.units)
                .then(a.market.market_id.value().cmp(&b.market.market_id.value()))
        });

        let mut producers: Vec<GoodProducerRow> = Vec::new();
        for (&country_idx, cells) in &table.countries {
            let cell = cells[idx];
            if cell.units <= 0.0 {
                continue;
            }
            let selected = selected_countries.contains(&country_idx);
            if selected {
                selection += cell;
            }
            producers.push(GoodProducerRow {
                country: CountryRefSource { country_idx },
                units: cell.units,
                rgo: cell.rgo,
                buildings: cell.buildings,
                base: cell.base,
                rgo_workers: table
                    .rgo_workers
                    .get(&(country_idx, idx))
                    .copied()
                    // Without output, the workers have no yield to show.
                    .filter(|_| cell.rgo > 0.0)
                    .unwrap_or_default(),
                selected,
            });
        }
        producers.sort_by(|a, b| {
            b.units.total_cmp(&a.units).then(
                a.country
                    .country_idx
                    .value()
                    .cmp(&b.country.country_idx.value()),
            )
        });

        GoodProductionData {
            recorded: table.recorded,
            good: table.good_ref(idx),
            world_units: world.units,
            rgo_units: world.rgo,
            building_units: world.buildings,
            base_units: world.base,
            base_price: table.base_prices[idx],
            market_price: world.market_price(),
            markets,
            producers,
            selection: (selection.units > 0.0).then(|| GoodSelection {
                scope,
                units: selection.units,
                rgo: selection.rgo,
                buildings: selection.buildings,
                base: selection.base,
                market_price: (scope == ProductionScope::Markets).then(|| selection.market_price()),
            }),
        }
    }

    /// One country's production last month, good by good, with its ranks
    /// among the countries that made each good.
    pub(crate) fn calculate_country_production(
        &self,
        country_idx: CountryIdx,
    ) -> ProductionGoodsData<'_> {
        let table = self.production_table();
        let cells = table
            .countries
            .get(&country_idx)
            .map_or(&[][..], Vec::as_slice);
        table.ranked_goods_data(cells, table.countries.values().map(Vec::as_slice))
    }

    /// One market's production last month, good by good, with its ranks
    /// among the markets that made each good. None for an unknown market.
    pub(crate) fn calculate_market_production(
        &self,
        market_id: MarketId,
    ) -> Option<ProductionGoodsData<'_>> {
        let table = self.production_table();
        let market = table.markets.iter().find(|market| market.id == market_id)?;
        // Ranked among the markets that Markets › Production lists: those
        // with a known center.
        let listed = table
            .markets
            .iter()
            .filter(|other| other.center.is_some())
            .map(|other| other.cells.as_slice());
        Some(table.ranked_goods_data(&market.cells, listed))
    }
}
