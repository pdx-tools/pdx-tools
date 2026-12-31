//! Builds the tables of [`crate::tables`] from the save.

use super::*;
use crate::filter::{FilterPart, FilterSubject};
use crate::map_measurements::{great_power_points_recorded, great_power_rank};
use crate::population::{POP_SIZE_SCALE, location_natural_change, pop_people, pop_type_index};
use crate::presentation::{
    GoodRefSource, LocalizationContext, OwnedCountryName, Present, interpolate_name,
};
use crate::tables::{
    BuildingTable, CountryGoodsTable, CountryTable, ESTATES, FlowTable, FormerCountry,
    GoodBreakdownEntry, Hegemon, HegemonKind, LocationTable, MarketGoodDetail, NONE,
    OwnershipTable, PartKind, PopTable, PopulationChangeTable, PriceHistory, RecordTable,
    ReligionRef, Scope, ScopeKind, TradeTable, UNKNOWN,
};
use eu5save::Eu5Date;
use eu5save::models::{
    BStr, EstateKind, Location, MarketGood, PopulationChangeCause, RealCountryId, ReligionId,
};
use jomini::common::PdsDate;
use std::collections::BTreeMap;
use std::hash::Hash;

/// The year in which every campaign begins, and the yearly records with it.
const CAMPAIGN_START: i16 = 1337;

/// The order of the rows that several tables refer to. The goods are in the
/// order of the production table.
#[derive(Debug)]
pub(super) struct TableRows {
    countries: Vec<CountryIdx>,
    /// Past owners that have no live record. Their rows go on after `countries`.
    former: Interner<CountryId>,
    country: CountryIndexedVecOwned<u32>,
    /// As [`CountryTable::alive`].
    pub(super) alive: CountryIndexedVecOwned<bool>,
    locations: Vec<LocationIdx>,
    location: LocationIndexedVec<u32>,
    markets: Vec<MarketId>,
    market: FxHashMap<MarketId, u32>,
    state_religions: Interner<ReligionId>,
}

/// Gives each value the next row when it is first seen.
#[derive(Debug, Clone)]
struct Interner<T> {
    values: Vec<T>,
    rows: FxHashMap<T, u32>,
}

impl<T: Copy + Eq + Hash> Interner<T> {
    fn new() -> Self {
        Self {
            values: Vec::new(),
            rows: FxHashMap::default(),
        }
    }

    fn row(&mut self, value: T) -> u32 {
        *self.rows.entry(value).or_insert_with(|| {
            self.values.push(value);
            self.values.len() as u32 - 1
        })
    }
}

impl Eu5Workspace<'_> {
    pub(super) fn table_rows(&self) -> &TableRows {
        self.table_rows.get_or_init(|| self.compute_table_rows())
    }

    /// The dummy id of unowned land has an entry in the save, but no country.
    pub(super) fn real_country(&self, id: CountryId) -> Option<CountryIdx> {
        self.gamestate.countries.get(id.real_id()?)
    }

    fn compute_table_rows(&self) -> TableRows {
        let game = &self.gamestate;
        let mut alive = game.countries.create_index(false);
        let mut location = game.locations.create_index(NONE);
        let mut locations = Vec::new();
        for entry in game.locations.iter() {
            let owner = self.real_country(entry.location().owner);
            if let Some(owner) = owner {
                alive[owner] = true;
            }
            if owner.is_some() || game.location_population(entry.location()) > 0.0 {
                location[entry.idx()] = locations.len() as u32;
                locations.push(entry.idx());
            }
        }
        for building in game.building_manager.database.iter() {
            if let Some(owner) = self.real_country(building.owner) {
                alive[owner] = true;
            }
        }
        // A tribe can live on land that nobody owns. A few countries keep a ruler or a
        // regency after their end, but not their yearly record of people. An older save
        // does not write the year in which that record ends.
        let year = game.metadata().date.year();
        for entry in game.countries.iter() {
            let Some(country) = entry.data() else {
                continue;
            };
            let samples = country.historical_population.len() as i16;
            let is_recorded = country
                .last_stat_year
                .map_or(samples > year - CAMPAIGN_START, |last| last == year);
            let government = &country.government;
            let is_ruled = government.ruler.is_some() || government.regency.is_some();
            alive[entry.idx()] |= is_ruled && is_recorded;
        }

        let dependencies = game.diplomacy_manager.dependencies();
        let merchants = game
            .market_manager
            .database
            .values()
            .flat_map(|market| market.merchants);
        let mut past_owners = Vec::new();
        let mut former = Interner::new();
        for &idx in &locations {
            let land = game.locations.index(idx).location();
            let history = land.ownership_history.iter();
            let owners = history.map(|owned| self.id_now(owned.owner, owned.date));
            for owner in owners.chain(self.previous_owner(land)) {
                if owner.is_dummy() {
                    continue;
                }
                if let Some(live) = self.live_country_of(owner) {
                    past_owners.push(live);
                } else if self.timeline.identities.dead(owner).is_some() {
                    former.row(owner);
                }
            }
        }
        let wars = game.war_manager.database.iter().map(|(_, war)| war);
        let at_war = wars.flat_map(|war| {
            let countries = war
                .participants
                .iter()
                .map(|participant| participant.country);
            countries
                .chain(war.original_attacker)
                .chain(war.original_attacker_target)
                .chain(war.original_defenders.first().copied())
        });
        let paths = &game.trade_path_manager;
        let traders = game.trade_manager.database.values();
        let hegemons = hegemons(game).map(|(_, hegemon)| hegemon.country);
        let mut referred = game.countries.create_index(false);
        for country in dependencies
            .flat_map(|tie| [tie.first, tie.second])
            .chain(merchants.map(|merchant| merchant.country))
            .chain(at_war)
            .chain(traders.filter_map(|trade| paths.trader(trade)))
            .chain(hegemons)
            .chain(game.played_countries.iter().map(|played| played.country))
            .filter_map(|id| self.real_country(id))
            .chain(past_owners)
        {
            referred[country] = true;
        }

        let mut countries = Vec::new();
        let mut country = game.countries.create_index(NONE);
        let mut state_religions = Interner::new();
        for entry in game.countries.iter() {
            let Some(data) = entry
                .data()
                .filter(|_| alive[entry.idx()] || referred[entry.idx()])
            else {
                continue;
            };
            country[entry.idx()] = countries.len() as u32;
            countries.push(entry.idx());
            if let Some(religion) = data.primary_religion {
                state_religions.row(religion);
            }
        }

        let markets: Vec<_> = game
            .market_manager
            .database
            .iter()
            .map(|(id, _)| id)
            .collect();
        TableRows {
            countries,
            former,
            country,
            alive,
            locations,
            location,
            market: markets.iter().copied().zip(0..).collect(),
            markets,
            state_religions,
        }
    }

    /// The row of the country with this id in the save.
    pub(super) fn country_row(&self, id: CountryId) -> Option<u32> {
        let row = self.table_rows().country[self.real_country(id)?];
        (row != NONE).then_some(row)
    }

    /// The id today of a country that took land on a date. Rebels rarely win without
    /// a swap of ids. The country then stands twice under its name, as the save has it.
    fn id_now(&self, id: CountryId, date: Option<Eu5Date>) -> CountryId {
        self.timeline.id_swaps.id_now(id, date)
    }

    /// The id today of the country that had the land before its last change.
    fn previous_owner(&self, land: &Location<'_>) -> Option<CountryId> {
        let last_day = land.last_owner_change.map(|date| date.add_days(-1));
        Some(self.id_now(land.previous_owner?, last_day))
    }

    /// The row of a present or past owner, by its id today. [`NONE`] for land
    /// without an owner.
    fn owner_row(&self, id: CountryId) -> u32 {
        if id.is_dummy() {
            return NONE;
        }
        let rows = self.table_rows();
        let live = self.live_country_of(id).map(|idx| rows.country[idx]);
        let former = || Some(rows.countries.len() as u32 + rows.former.rows.get(&id)?);
        live.filter(|&row| row != NONE)
            .or_else(former)
            .unwrap_or(UNKNOWN)
    }

    fn location_row(&self, id: LocationId) -> Option<u32> {
        let row = self.table_rows().location[self.gamestate.locations.get(id)?];
        (row != NONE).then_some(row)
    }

    /// The country in a row of the country table.
    pub fn country_at_row(&self, row: u32) -> Option<CountryIdx> {
        self.table_rows().countries.get(row as usize).copied()
    }

    /// The market in a row of the trade table.
    pub fn market_at_row(&self, row: u32) -> Option<MarketId> {
        self.table_rows().markets.get(row as usize).copied()
    }

    pub fn country_goods_table(&self) -> CountryGoodsTable {
        let production = self.production_table();
        let mut table = CountryGoodsTable {
            recorded: production.recorded,
            ..Default::default()
        };
        for (row, idx) in self.table_rows().countries.iter().enumerate() {
            let Some(cells) = production.countries.get(idx) else {
                continue;
            };
            for (good, cell) in cells.iter().enumerate() {
                if cell.rgo + cell.buildings + cell.base <= 0.0 {
                    continue;
                }
                table.country.push(row as u32);
                table.good.push(good as u32);
                table.rgo.push(cell.rgo as f32);
                table.buildings.push(cell.buildings as f32);
                table.base.push(cell.base as f32);
            }
        }
        table
    }

    pub fn record_table(&self) -> RecordTable {
        let save_year = self.save_date().year();
        let mut table = RecordTable {
            offsets: vec![0],
            world_last_year: save_year,
            world_people: self
                .gamestate
                .countries
                .historical_world_population()
                .iter()
                .map(|people| people * POP_SIZE_SCALE)
                .collect(),
            ..Default::default()
        };
        let rows = self.table_rows();
        for &idx in &rows.countries {
            let country = self.gamestate.countries.index(idx).data();
            let country = country.expect("only a country with a record has a row");
            // An older save does not say when the record of a country that is gone
            // ends.
            if rows.alive[idx] || country.last_stat_year.is_some() {
                // Both have a sample for each year of the country.
                let people = country.historical_population.iter();
                for (people, tax_base) in people.zip(country.historical_tax_base) {
                    table.people.push((people * POP_SIZE_SCALE) as f32);
                    table.tax_base.push(*tax_base as f32);
                }
            }
            table
                .last_year
                .push(country.last_stat_year.unwrap_or(save_year));
            table.offsets.push(table.people.len() as u32);
        }
        table
    }

    pub fn ownership_table(&self) -> OwnershipTable {
        let index = &self.timeline.index;
        // Without a history, the index has only today's owners.
        let Some(start) = index.first_date().filter(|&date| date < self.save_date()) else {
            return OwnershipTable::default();
        };
        let mut table = OwnershipTable::default();
        for (location, &idx) in self.table_rows().locations.iter().enumerate() {
            let land = self.gamestate.locations.index(idx).location();
            let owner = self.owner_row(land.owner);
            let previous = self
                .previous_owner(land)
                .map_or(NONE, |id| self.owner_row(id));
            let taker = |id, date| self.owner_row(self.id_now(id, date));
            for held in owners_since(land, day(start), owner, previous, taker) {
                table.location.push(location as u32);
                table.day.push(held.day);
                table.day_known.push(u8::from(held.day_known));
                table.owner.push(held.owner);
            }
        }
        table
    }

    /// What the panels can say of the filter as a whole. A country that is gone
    /// has no figures, so with one the filter is only land.
    pub(super) fn scope_kind(&self) -> ScopeKind {
        use FilterSubject::{Country, Market, Players, World};
        let filter = self.selection_state.filter();
        let mut subjects = filter.parts().iter().map(FilterPart::subject);
        if filter.is_empty() {
            ScopeKind::World
        } else if filter.is_players() {
            ScopeKind::Players
        } else if subjects.clone().all(|subject| match subject {
            World | Players => true,
            Country(id) => self.country_row(id.country_id()).is_some(),
            _ => false,
        }) {
            ScopeKind::Countries
        } else if subjects.all(|subject| matches!(subject, World | Market(_))) {
            ScopeKind::Markets
        } else {
            ScopeKind::Locations
        }
    }

    /// The selection as rows of the tables.
    pub fn scope(&self) -> Scope {
        let rows = self.table_rows();
        let game = &self.gamestate;
        let filter = self.selection_state.filter();
        let kind = self.scope_kind();
        let mut scope = Scope {
            kind,
            ..Default::default()
        };
        if kind == ScopeKind::World {
            scope.mask = vec![1; rows.locations.len()];
            return scope;
        }

        let resolved = self.selection_state.resolved();
        let is_live = self.is_timeline_live();
        let is_gone = |country: RealCountryId| game.countries.get(country).is_none();
        let mut is_whole: Vec<Option<bool>> = vec![None; rows.countries.len()];
        for &idx in &rows.locations {
            let owner = game.locations.index(idx).location().owner;
            let shown = &self.places.locations[idx];
            // Every figure is of the save date, so the land is too. A country
            // that is gone has none then, and shows the land it had on the map.
            let is_inside = if is_live {
                resolved.includes(shown)
            } else if shown.country.is_some_and(is_gone) {
                resolved.includes_either(&self.place(idx, owner), shown)
            } else {
                resolved.includes(&self.place(idx, owner))
            };
            scope.mask.push(is_inside.into());
            // The world has no lakes, and a country is whole without them.
            if shown.is_land
                && let Some(owner) = self.country_row(owner)
            {
                let whole = &mut is_whole[owner as usize];
                *whole = Some(whole.unwrap_or(true) && is_inside);
            }
        }
        for country in self.filter_countries() {
            if let Some(row) = self.country_row(country.country_id()) {
                is_whole[row as usize].get_or_insert(true);
            }
        }
        let whole = (0..).zip(&is_whole);
        scope.countries = whole
            .filter_map(|(row, &is_whole)| (is_whole == Some(true)).then_some(row))
            .collect();

        for part in filter.parts() {
            let (kind, id, row) = match *part.subject() {
                FilterSubject::World => (PartKind::World, NONE, NONE),
                FilterSubject::Players => (PartKind::Players, NONE, NONE),
                FilterSubject::Country(id) => {
                    let id = id.country_id();
                    (PartKind::Country, id.value(), self.owner_row(id))
                }
                FilterSubject::Market(id) => {
                    let row = rows.market.get(&id).copied();
                    (PartKind::Market, id.value(), row.unwrap_or(NONE))
                }
                FilterSubject::Location(idx) => {
                    (PartKind::Location, idx.value(), rows.location[idx])
                }
            };
            scope.part_kind.push(kind as u8);
            scope.part_id.push(id);
            scope.part_row.push(row);
            scope.part_excluded.push((!part.is_include()).into());
        }
        scope
    }

    pub fn population_change_table(&self) -> PopulationChangeTable {
        use PopulationChangeCause as Cause;

        let mut table = PopulationChangeTable::default();
        for &idx in &self.table_rows().locations {
            let location = self.gamestate.locations.index(idx).location();
            let (mut migration, mut casualties, mut levies) = (0.0, 0.0, 0.0);
            let (mut disease, mut slavery, mut other) = (0.0, 0.0, 0.0);
            let stats = location.population.pop_stats.iter();
            for change in stats.flat_map(|stats| stats.changes) {
                *match change.cause {
                    Cause::Reproduction | Cause::Starvation => continue,
                    Cause::MigrationIn
                    | Cause::MigrationOut
                    | Cause::MigrationOutDiscrimination => &mut migration,
                    Cause::Military => &mut casualties,
                    Cause::LeviesIn | Cause::LeviesOut => &mut levies,
                    Cause::Disease => &mut disease,
                    Cause::SlaveTrade | Cause::InternalSlaveTrade | Cause::Enslaved => &mut slavery,
                    _ => &mut other,
                } += change.change * POP_SIZE_SCALE;
            }
            table.migration.push(migration as f32);
            table.casualties.push(casualties as f32);
            table.levies.push(levies as f32);
            table.disease.push(disease as f32);
            table.slavery.push(slavery as f32);
            table.other.push(other as f32);
        }
        table
    }

    pub fn flow_table(&self) -> FlowTable {
        let rows = self.table_rows();
        let good_rows = self.production_table().good_rows();
        let paths = &self.gamestate.trade_path_manager;
        let mut table = FlowTable::default();
        for trade in self.gamestate.trade_manager.database.values() {
            let market = |id| rows.market.get(&id).copied();
            if trade.effect > 0.0
                && let Some(path) = trade.path.and_then(|path| paths.database.get(path))
                && let (Some(from), Some(to)) = (market(path.from), market(path.to))
                && let Some(&good) = good_rows.get(trade.which.to_str())
            {
                let trader = paths.trader(trade).and_then(|id| self.country_row(id));
                table.from.push(from);
                table.to.push(to);
                table.good.push(good);
                table.country.push(trader.unwrap_or(NONE));
                table.units.push(trade.effect as f32);
            }
        }
        table
    }

    /// Empty while no country is a hegemon, as in every save seen from before 1437.
    pub fn hegemons(&self) -> Vec<Hegemon> {
        hegemons(&self.gamestate)
            .filter_map(|(kind, hegemon)| {
                Some(Hegemon {
                    kind,
                    country: self.country_row(hegemon.country)?,
                    since: hegemon.start_date.map(day),
                })
            })
            .collect()
    }

    /// `None` when the market does not have the good in this row.
    pub fn market_good_detail(&self, market: MarketId, good_row: u32) -> Option<MarketGoodDetail> {
        let good = self.production_table().goods.get(good_row as usize)?;
        let market = self.gamestate.market_manager.get(market)?;
        let good = market.goods.iter().find(|x| x.good.to_str() == good)?;
        Some(MarketGoodDetail {
            supplied: largest_first(good.supplied),
            demanded: largest_first(good.demanded),
            taken: largest_first(good.taken),
            history: good.history.to_vec(),
        })
    }

    /// The goods that were bought in these markets last month.
    pub fn price_histories(&self, markets: &[MarketId]) -> Vec<PriceHistory> {
        let good_rows = self.production_table().good_rows();
        let mut bought: BTreeMap<u32, Vec<&MarketGood<'_>>> = BTreeMap::new();
        let markets = markets
            .iter()
            .filter_map(|&id| self.gamestate.market_manager.get(id));
        for good in markets.flat_map(|market| market.goods) {
            if good.total_taken > 0.0 && good.price > 0.0 {
                let row = good_rows[good.good.to_str()];
                bought.entry(row).or_default().push(good);
            }
        }
        let histories = bought.into_iter().map(|(good, cells)| PriceHistory {
            good,
            units: cells.iter().map(|cell| cell.total_taken).sum(),
            price: average_history(cells.iter().map(|cell| (cell.total_taken, cell.history))),
        });
        histories.collect()
    }
}

/// See [`PriceHistory`]. Each market has its units and its prices, oldest first.
fn average_history<'a>(markets: impl Iterator<Item = (f64, &'a [f64])> + Clone) -> Vec<f64> {
    let months = markets.clone().map(|(_, prices)| prices.len()).max();
    // The ducats paid `back` months before the last, in the markets with a price `with` months before it
    let paid = |back: usize, with: usize| -> f64 {
        let open = markets.clone().filter(|(_, prices)| prices.len() > with);
        open.map(|(units, prices)| units * prices[prices.len() - 1 - back])
            .sum()
    };
    let units: f64 = markets.clone().map(|(units, _)| units).sum();
    let mut average = paid(0, 0) / units;
    let mut history = Vec::new();
    for back in 0..months.unwrap_or(0) {
        if back > 0 {
            average *= paid(back, back) / paid(back - 1, back);
        }
        history.push(average);
    }
    history.reverse();
    history
}

/// A date as [`crate::tables`] counts days.
pub(super) fn day(date: Eu5Date) -> u32 {
    let year_1 = Eu5Date::from_ymd_opt(1, 1, 1).expect("a date of the calendar");
    (year_1.days_until(&date.start_of_day()) + 365) as u32
}

fn hegemons(
    game: &Gamestate<'_>,
) -> impl Iterator<Item = (HegemonKind, eu5save::models::Hegemon)> + use<> {
    let hegemons = &game.great_power_manager.hegemons;
    [
        (HegemonKind::Economic, hegemons.economic),
        (HegemonKind::Naval, hegemons.naval),
        (HegemonKind::Military, hegemons.military),
        (HegemonKind::Diplomatic, hegemons.diplomatic),
        (HegemonKind::Cultural, hegemons.cultural),
    ]
    .into_iter()
    .filter_map(|(kind, hegemon)| Some((kind, hegemon?)))
}

/// An owner of a location, as [`OwnershipTable`] has it.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Held {
    day: u32,
    day_known: bool,
    owner: u32,
}

/// The owners of a location by [`OwnershipTable::day`], oldest first, from the day
/// `start`. `owner` and `previous` are the rows of the present one and of the one
/// before it, and `row` is that of a country that took the land on a date.
fn owners_since(
    land: &Location<'_>,
    start: u32,
    owner: u32,
    previous: u32,
    row: impl Fn(CountryId, Option<Eu5Date>) -> u32,
) -> Vec<Held> {
    let known = |day, owner| Held {
        day,
        day_known: true,
        owner,
    };
    let day = |date| day(date).max(start);
    let history = land.ownership_history;
    // An entry without a date is who had the land when the campaign was updated.
    let mut owners: Vec<_> = history
        .iter()
        .map(|owned| known(owned.date.map_or(start, day), row(owned.owner, owned.date)))
        .collect();
    let changed = land.last_owner_change.map_or(start, day);

    // The history lacks some changes, such as those to rebels, or has them late. The
    // land has the date of its last one, and who had it before.
    let is_known = owners
        .last()
        .is_none_or(|last| last.day <= changed || last.owner == owner);
    if owner != NONE && changed > start && is_known {
        // Land can pass through several hands on one day.
        let passed_on = owners.contains(&known(changed, previous));
        owners.retain(|held| held.day < changed);
        let before = owners.last().map_or(NONE, |held| held.owner);
        if previous != NONE && previous != owner && previous != before {
            owners.push(if history.is_empty() {
                // Who had it at the start
                known(start, previous)
            } else {
                Held {
                    day_known: passed_on,
                    ..known(changed, previous)
                }
            });
        }
    }
    if owners.last().map_or(NONE, |last| last.owner) != owner {
        // The campaign can be older than its history, and so is the last change.
        let is_dated = is_known && (changed > start || history.is_empty());
        owners.push(known(if is_dated { changed } else { NONE }, owner));
    }
    owners
}

/// Units by who brought, asked for or took them, the most first.
fn largest_first<T: std::fmt::Display>(entries: &[(T, f64)]) -> Vec<GoodBreakdownEntry> {
    let mut result: Vec<GoodBreakdownEntry> = entries
        .iter()
        .map(|(category, amount)| GoodBreakdownEntry {
            category: category.to_string(),
            amount: *amount,
        })
        .collect();
    result.sort_by(|a, b| {
        b.amount
            .total_cmp(&a.amount)
            .then_with(|| a.category.cmp(&b.category))
    });
    result
}

/// The text of a province or a building. It can name others: `$sevilla$`.
fn text(ctx: &LocalizationContext<'_, '_>, key: &str) -> String {
    let text = ctx.localization.get(key).unwrap_or(key);
    interpolate_name(text, None, &[], ctx.localization)
}

impl Eu5Presenter<'_, '_> {
    pub fn country_table(&self) -> CountryTable {
        let workspace = self.workspace;
        let game = &workspace.gamestate;
        let rows = workspace.table_rows();

        let mut entries: FxHashMap<(CountryIdx, &str), u32> = FxHashMap::default();
        let mut person: FxHashMap<CountryIdx, (u32, &str)> = FxHashMap::default();
        for player in workspace.players() {
            let count = entries.entry((player.country, player.name)).or_default();
            *count += 1;
            let most = person.entry(player.country).or_default();
            if *count > most.0 {
                *most = (*count, player.name);
            }
        }

        let points_recorded = great_power_points_recorded(game);
        let taxes: FxHashMap<(CountryId, EstateKind), f64> = game
            .estate_manager
            .database
            .iter()
            .filter_map(|estate| Some(((estate.country, estate.kind), estate.paid_taxes?)))
            .collect();
        // Hired companies belong to a country of the game's own.
        let mut regulars: FxHashMap<CountryId, f64> = FxHashMap::default();
        for unit in game.subunit_manager.database.values() {
            let is_army = |kind: BStr| kind.to_str().starts_with("a_");
            if unit.levies.is_empty() && unit.unit_type.is_some_and(is_army) {
                *regulars.entry(unit.owner).or_default() += unit.strength * POP_SIZE_SCALE;
            }
        }
        let mut table = CountryTable {
            great_power_points_recorded: points_recorded,
            ..Default::default()
        };
        for &id in &rows.former.values {
            let dead = workspace.timeline.identities.dead(id);
            let dead = dead.expect("a former country is in the archive");
            let name = OwnedCountryName::new(dead.name, dead.tag, dead.flag);
            table.former.push(FormerCountry {
                name: name.present(&self.ctx),
                flag: dead.flag.unwrap_or(dead.tag).to_string(),
                color_hex: dead.color.into(),
            });
        }
        for &idx in &rows.countries {
            let entry = game.countries.index(idx);
            let country = entry
                .data()
                .expect("only a country with a record has a row");
            let living = |amount: f64| if rows.alive[idx] { amount } else { 0.0 };
            table
                .refs
                .push(CountryRefSource { country_idx: idx }.present(&self.ctx));
            table.id.push(entry.id().value());
            table.income.push(living(country.economy.income));
            table.expense.push(living(country.economy.expense));
            table
                .tax_income
                .push(living(country.last_months_tax_income));
            table
                .tariff_income
                .push(living(country.last_months_tariff_income));
            let trade_balance = living(country.monthly_trade_balance);
            table.trade_balance.push(trade_balance);
            table.trade_recorded |= trade_balance != 0.0;
            table.gold.push(living(country.currency_data.gold));
            for kind in ESTATES.iter().filter(|_| !taxes.is_empty()) {
                let tax = taxes.get(&(entry.id(), *kind)).copied().unwrap_or(0.0);
                table.estate_tax.push(living(tax) as f32);
            }
            table
                .great_power_points
                .push(living(country.great_power_points));
            let rank = great_power_rank(country, points_recorded).filter(|_| rows.alive[idx]);
            table
                .great_power_rank
                .push(rank.map_or(0, |rank| rank as u32));
            let player = person.get(&idx).map_or("", |(_, name)| name);
            table.player.push(player.to_string());
            table
                .max_manpower
                .push(living(country.max_manpower * POP_SIZE_SCALE));
            let men = regulars.get(&entry.id()).copied().unwrap_or(0.0);
            table.regulars.push(living(men));
            let religion = country.primary_religion;
            table
                .state_religion
                .push(religion.map_or(NONE, |id| rows.state_religions.rows[&id]));
            let capital = country.capital.and_then(|id| workspace.location_row(id));
            table.capital.push(capital.unwrap_or(NONE));
            let is_rebel = |flag: BStr| flag.to_str().contains("_REVOLT");
            table.rebel.push(country.flag.is_some_and(is_rebel).into());
            table.alive.push(rows.alive[idx].into());
            let overlord = workspace.overlord_of[idx];
            table
                .overlord
                .push(overlord.map_or(NONE, |idx| rows.country[idx]));
        }
        table
    }

    pub fn location_table(&self) -> LocationTable {
        let workspace = self.workspace;
        let game = &workspace.gamestate;
        let rows = workspace.table_rows();
        let good_rows = workspace.production_table().good_rows();
        let definitions: FxHashMap<u32, &str> = game
            .provinces
            .database
            .iter()
            .filter_map(|(id, province)| {
                Some((*id, province.as_ref()?.province_definition.to_str()))
            })
            .collect();

        let mut in_buildings = game.locations.create_index(0.0);
        for building in workspace.gamestate.building_manager.database.iter() {
            let location = game.locations.get(building.location);
            if let Some(location) = location {
                in_buildings[location] += building.employed;
            }
        }

        let mut table = LocationTable::default();
        let mut provinces = Interner::new();
        for &idx in &rows.locations {
            let location = game.locations.index(idx).location();
            table.location.push(idx.value());
            table.names.push(idx.present(&self.ctx).name);
            let owner = workspace.country_row(location.owner);
            table.owner.push(owner.unwrap_or(NONE));
            let market = location.market.and_then(|id| rows.market.get(&id));
            table.market.push(market.copied().unwrap_or(NONE));
            let province = location.province.and_then(|id| definitions.get(&id));
            table
                .province
                .push(province.map_or(NONE, |definition| provinces.row(*definition)));
            table.rank.push(match location.rank {
                LocationRank::RuralSettlement => 0,
                LocationRank::Town => 1,
                LocationRank::City => 2,
                LocationRank::Megalopolis => 3,
                LocationRank::Other => u8::MAX,
            });
            let good = location.raw_material.as_ref();
            table
                .raw_material
                .push(good.map_or(NONE, |good| good_rows[good.to_str()]));
            table.people.push(game.location_population(location) as u32);
            let work = location.population.pop_stats.as_ref().map(|stats| {
                let on_raw_material = [&stats.peasants, &stats.laborers, &stats.slaves]
                    .map(|kind| kind.employed_in_rgo)
                    .iter()
                    .sum::<f64>();
                (
                    on_raw_material + in_buildings[idx],
                    stats.peasants.unemployed,
                )
            });
            let is_empty = table.people.last() == Some(&0);
            let unknown = if is_empty { 0.0 } else { f64::NAN };
            let (working, free_peasants) = work.unwrap_or((unknown, unknown));
            table.working.push((working * POP_SIZE_SCALE) as f32);
            table
                .free_peasants
                .push((free_peasants * POP_SIZE_SCALE) as f32);
            table.control.push(location.control as f32);
            table.development.push(location.development as f32);
            table.tax.push(location.tax as f32);
            table.possible_tax.push(location.possible_tax as f32);
            table.market_access.push(location.market_access as f32);
            table.proximity.push(location.proximity as f32);
            table.rgo_level.push(location.rgo_level as f32);
            table.natural.push(location_natural_change(location) as f32);
            let owner = workspace.owner_row(location.owner);
            let previous = workspace.previous_owner(location);
            let previous = previous.map(|id| workspace.owner_row(id));
            // A country that took the land from itself is the first owner, or a
            // civil war gave it another id.
            let previous = previous.filter(|&previous| previous != owner);
            table.previous_owner.push(previous.unwrap_or(NONE));
            let since = location.last_owner_change.filter(|_| owner != NONE);
            table.owner_since.push(since.map_or(NONE, day));
        }
        table.provinces = provinces
            .values
            .iter()
            .map(|key| text(&self.ctx, key))
            .collect();
        table
    }

    pub fn pop_table(&self) -> PopTable {
        let workspace = self.workspace;
        let game = &workspace.gamestate;
        let rows = workspace.table_rows();
        let mut religions = rows.state_religions.clone();
        let mut cultures = Interner::new();
        let mut table = PopTable::default();
        for (row, &idx) in rows.locations.iter().enumerate() {
            for &pop in game.locations.index(idx).location().population.pops {
                let Some(pop) = game.population.database.get(pop) else {
                    continue;
                };
                let people = pop_people(pop.size);
                if people == 0 {
                    continue;
                }
                table.location.push(row as u32);
                let kind = pop_type_index(pop.kind);
                table.kind.push(kind.map_or(u8::MAX, |kind| kind as u8));
                table.religion.push(religions.row(pop.religion) as u16);
                let culture = pop.culture.map(|id| cultures.row(id) as u16);
                table.culture.push(culture.unwrap_or(u16::MAX));
                table.people.push(people);
                table.literacy.push(pop.literacy as f32);
            }
        }
        table.religions = religions
            .values
            .iter()
            .map(|&id| {
                let religion = game.religion_manager.get(id);
                ReligionRef {
                    key: religion
                        .map(|religion| religion.key.to_str().to_owned())
                        .unwrap_or_default(),
                    name: id.present(&self.ctx).name,
                    color_hex: religion
                        .map(|religion| religion.color.into())
                        .unwrap_or_default(),
                }
            })
            .collect();
        let cultures = cultures.values.iter();
        table.cultures = cultures.map(|id| id.present(&self.ctx).name).collect();
        table
    }

    pub fn building_table(&self) -> BuildingTable {
        let workspace = self.workspace;
        let game = &workspace.gamestate;
        let mut kinds = Interner::new();
        let mut table = BuildingTable::default();
        for building in game.building_manager.database.iter() {
            let Some(location) = game.locations.get(building.location) else {
                continue;
            };
            let land_owner = game.locations.index(location).location().owner;
            if workspace.real_country(land_owner).is_none() {
                continue;
            }
            table.kind.push(kinds.row(building.kind) as u16);
            table
                .location
                .push(workspace.table_rows().location[location]);
            let owner = workspace.country_row(building.owner);
            table.owner.push(owner.unwrap_or(NONE));
            table.levels.push(building.level as f32);
            table
                .workers
                .push((building.employed * POP_SIZE_SCALE) as f32);
        }
        table.kind_keys = kinds
            .values
            .iter()
            .map(|kind| kind.to_str().to_owned())
            .collect();
        table.kinds = kinds
            .values
            .iter()
            .map(|kind| text(&self.ctx, kind.to_str()))
            .collect();
        table
    }

    pub fn trade_table(&self) -> TradeTable {
        const TRADERS: [&str; 2] = ["Trade", "BurgherTrades"];

        let workspace = self.workspace;
        let production = workspace.production_table();
        let good_rows = production.good_rows();
        let mut table = TradeTable {
            goods: production
                .goods
                .iter()
                .map(|key| GoodRefSource(GoodName::new(BStr::new(key.as_bytes()))))
                .map(|good| good.present(&self.ctx))
                .collect(),
            base_price: production.base_prices.clone(),
            ..Default::default()
        };
        let markets = workspace.gamestate.market_manager.database.iter();
        for (row, (market_id, market)) in (0..).zip(markets) {
            table
                .markets
                .push(MarketRefSource { market_id }.present(&self.ctx));
            table.center_id.push(market.center.value());
            let center = workspace.location_row(market.center);
            table.center.push(center.unwrap_or(NONE));

            for good in market.goods {
                let sum = |entries: &[(BStr, f64)], counts: &dyn Fn(&str) -> bool| -> f64 {
                    let counted = entries
                        .iter()
                        .filter(|(category, _)| counts(category.to_str()));
                    counted.map(|(_, amount)| amount).sum()
                };
                let traders = |category: &str| TRADERS.contains(&category);
                let users = |category: &str| !traders(category) && category != "Construction";
                let made_by = |source: &str| {
                    sum(good.production_supplied, &|category| category == source) as f32
                };
                table.sources_recorded |= !good.production_supplied.is_empty();
                table.market.push(row);
                table.good.push(good_rows[good.good.to_str()]);
                table.price.push(good.price as f32);
                table.supply.push(good.supply as f32);
                // The save has a few demands below 0.
                table.demand.push(good.demand.max(0.0) as f32);
                table.taken.push(good.total_taken as f32);
                table.stockpile.push(good.stockpile as f32);
                let made = sum(good.supplied, &|category| category == "Production");
                table.made.push(made as f32);
                table.made_rgo.push(made_by("RawMaterials"));
                table.made_buildings.push(made_by("Buildings"));
                table.made_base.push(made_by("Base"));
                table.exported.push(sum(good.taken, &traders) as f32);
                table.imported.push(sum(good.supplied, &traders) as f32);
                let asked = sum(good.demanded, &users).max(0.0);
                let short = asked - sum(good.taken, &users);
                table.short.push(short.max(0.0) as f32);
                table.asked.push(asked as f32);
            }
            for merchant in market.merchants {
                if let Some(country) = workspace.country_row(merchant.country) {
                    table.merchant_market.push(row);
                    table.merchant_country.push(country);
                    table.merchant_power.push(merchant.power as f32);
                    table.merchant_capacity.push(merchant.capacity as f32);
                }
            }
        }
        table
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arena_serde::{Arena, ArenaDeserialize};
    use eu5save::models::Locations;
    use jomini::{TextDeserializer, Utf8Encoding};

    #[test]
    fn a_new_market_does_not_bend_the_prices_before_it() {
        let markets: [(f64, &[f64]); 2] = [(1.0, &[1.0, 2.0, 2.0]), (3.0, &[6.0])];
        assert_eq!(average_history(markets.into_iter()), [2.5, 5.0, 5.0]);
    }

    #[test]
    fn the_last_change_of_owner_completes_the_history() {
        let arena = Arena::new();
        // The update was in 1491.
        let mut deserializer = TextDeserializer::from_slice(
            br#"locations={
                1={ owner=5 previous_owner=4 last_owner_change=1491.1.11
                    ownership_history={ { owner=4 tag=A } { date=1491.1.11 owner=5 tag=A } } }
                2={ owner=5 previous_owner=4 last_owner_change=1491.1.11 }
                3={ owner=5 previous_owner=6 last_owner_change=1491.1.21
                    ownership_history={ { owner=4 tag=A } { date=1491.1.11 owner=5 tag=A } } }
                4={ owner=5 previous_owner=4 last_owner_change=1491.1.11
                    ownership_history={ { owner=4 tag=A } { date=1491.1.21 owner=5 tag=A } } }
                5={ owner=5 previous_owner=6 last_owner_change=1491.1.21
                    ownership_history={ { owner=4 tag=A } { date=1491.1.21 owner=6 tag=A }
                                        { date=1491.1.21 owner=5 tag=A } } }
            }"#,
            Utf8Encoding::new(),
        );
        let locations = Locations::deserialize_in_arena(&mut deserializer, &arena).unwrap();
        const START: u32 = 1491 * 365;
        let row = |id: CountryId| id.real_id().map_or(NONE, |id| id.country_id().value());
        let owners: Vec<_> = locations
            .iter()
            .map(|entry| {
                let land = entry.location();
                let previous = land.previous_owner.map_or(NONE, row);
                owners_since(land, START, row(land.owner), previous, |id, _| row(id))
                    .into_iter()
                    .map(|held| (held.day - START, held.day_known, held.owner))
                    .collect::<Vec<_>>()
            })
            .collect();
        let expected: [&[(u32, bool, u32)]; 5] = [
            // Taken, with an entry in the history and without one
            &[(0, true, 4), (10, true, 5)],
            &[(0, true, 4), (10, true, 5)],
            // Lost and won back, of which the history says nothing
            &[(0, true, 4), (10, true, 5), (20, false, 6), (20, true, 5)],
            // With an entry that is late
            &[(0, true, 4), (10, true, 5)],
            // Passed on by 6 on the day that it came
            &[(0, true, 4), (20, true, 6), (20, true, 5)],
        ];
        assert_eq!(owners, expected);
    }
}
