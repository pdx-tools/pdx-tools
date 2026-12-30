//! The tables of [`eu5app::tables`] as classes with one getter per column.
//! JavaScript copies the columns out and frees the class.

use crate::{Eu5App, MapChangeData, into_ts, map_change_ts, vec_into_ts};
use eu5app::entity_profile::{CountryRef, MarketRef};
use eu5app::tables::{
    CountryDetail, FormerCountry, Hegemon, MarketGoodDetail, PriceHistory, ReligionRef, ScopeKind,
    War,
};
use eu5app::{GoodRef, tables};
use eu5save::models::MarketId;
use js_sys::{Float32Array, Float64Array, Int16Array, Uint8Array, Uint16Array, Uint32Array};
use serde::Serialize;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

/// A column as the type that its getter returns.
trait Column<Js> {
    fn to_js(&self) -> Result<Js, JsError>;
}

macro_rules! typed_arrays {
    ($($value:ty => $array:ty),+ $(,)?) => {$(
        impl Column<$array> for Vec<$value> {
            fn to_js(&self) -> Result<$array, JsError> {
                Ok(<$array>::from(self.as_slice()))
            }
        }
    )+};
}

typed_arrays! {
    u8 => Uint8Array,
    u16 => Uint16Array,
    u32 => Uint32Array,
    i16 => Int16Array,
    f32 => Float32Array,
    f64 => Float64Array,
}

impl<T: Clone> Column<T> for T {
    fn to_js(&self) -> Result<T, JsError> {
        Ok(self.clone())
    }
}

impl<T: Serialize + Tsify> Column<Vec<Ts<T>>> for Vec<T> {
    fn to_js(&self) -> Result<Vec<Ts<T>>, JsError> {
        self.iter().map(|value| Ok(value.into_ts()?)).collect()
    }
}

impl Column<Ts<ScopeKind>> for ScopeKind {
    fn to_js(&self) -> Result<Ts<ScopeKind>, JsError> {
        Ok(self.into_ts()?)
    }
}

/// Write the class of a table. Each line is a field, its name in JavaScript if
/// that is another, and its type there.
macro_rules! table {
    ($class:ident($table:ty) {
        $($field:ident $(as $name:ident)?: $js:ty,)+
    }) => {
        #[wasm_bindgen]
        #[derive(Debug)]
        pub struct $class($table);

        #[wasm_bindgen]
        impl $class {
            $(
                #[wasm_bindgen(getter $(, js_name = $name)?)]
                pub fn $field(&self) -> Result<$js, JsError> {
                    self.0.$field.to_js()
                }
            )+
        }
    };
}

table! {
    Eu5CountryTable(tables::CountryTable) {
        refs: Vec<Ts<CountryRef>>,
        former: Vec<Ts<FormerCountry>>,
        id: Uint32Array,
        income: Float64Array,
        expense: Float64Array,
        tax_income as taxIncome: Float64Array,
        estate_tax as estateTax: Float32Array,
        tariff_income as tariffIncome: Float64Array,
        trade_balance as tradeBalance: Float64Array,
        trade_recorded as tradeRecorded: bool,
        gold: Float64Array,
        great_power_points as greatPowerPoints: Float64Array,
        great_power_points_recorded as greatPowerPointsRecorded: bool,
        great_power_rank as greatPowerRank: Uint32Array,
        player: Vec<String>,
        max_manpower as maxManpower: Float64Array,
        regulars: Float64Array,
        state_religion as stateReligion: Uint32Array,
        capital: Uint32Array,
        overlord: Uint32Array,
        rebel: Uint8Array,
        alive: Uint8Array,
    }
}

table! {
    Eu5LocationTable(tables::LocationTable) {
        location: Uint32Array,
        names: Vec<String>,
        owner: Uint32Array,
        market: Uint32Array,
        province: Uint32Array,
        provinces: Vec<String>,
        rank: Uint8Array,
        raw_material as rawMaterial: Uint32Array,
        people: Uint32Array,
        working: Float32Array,
        free_peasants as freePeasants: Float32Array,
        control: Float32Array,
        development: Float32Array,
        tax: Float32Array,
        possible_tax as possibleTax: Float32Array,
        market_access as marketAccess: Float32Array,
        proximity: Float32Array,
        rgo_level as rgoLevel: Float32Array,
        natural: Float32Array,
        previous_owner as previousOwner: Uint32Array,
        owner_since as ownerSince: Uint32Array,
    }
}

table! {
    Eu5PopulationChangeTable(tables::PopulationChangeTable) {
        migration: Float32Array,
        casualties: Float32Array,
        levies: Float32Array,
        disease: Float32Array,
        slavery: Float32Array,
        other: Float32Array,
    }
}

table! {
    Eu5PopTable(tables::PopTable) {
        location: Uint32Array,
        kind: Uint8Array,
        religion: Uint16Array,
        culture: Uint16Array,
        people: Uint32Array,
        literacy: Float32Array,
        religions: Vec<Ts<ReligionRef>>,
        cultures: Vec<String>,
    }
}

table! {
    Eu5BuildingTable(tables::BuildingTable) {
        kind: Uint16Array,
        location: Uint32Array,
        owner: Uint32Array,
        levels: Float32Array,
        workers: Float32Array,
        kind_keys as kindKeys: Vec<String>,
        kinds: Vec<String>,
    }
}

table! {
    Eu5TradeTable(tables::TradeTable) {
        goods: Vec<Ts<GoodRef>>,
        base_price as basePrice: Float64Array,
        markets: Vec<Ts<MarketRef>>,
        center_id as centerId: Uint32Array,
        center: Uint32Array,
        market: Uint32Array,
        good: Uint32Array,
        price: Float32Array,
        supply: Float32Array,
        demand: Float32Array,
        taken: Float32Array,
        stockpile: Float32Array,
        made: Float32Array,
        made_rgo as madeRgo: Float32Array,
        made_buildings as madeBuildings: Float32Array,
        made_base as madeBase: Float32Array,
        exported: Float32Array,
        imported: Float32Array,
        short: Float32Array,
        asked: Float32Array,
        sources_recorded as sourcesRecorded: bool,
        merchant_market as merchantMarket: Uint32Array,
        merchant_country as merchantCountry: Uint32Array,
        merchant_power as merchantPower: Float32Array,
        merchant_capacity as merchantCapacity: Float32Array,
    }
}

table! {
    Eu5FlowTable(tables::FlowTable) {
        from: Uint32Array,
        to: Uint32Array,
        good: Uint32Array,
        country: Uint32Array,
        units: Float32Array,
    }
}

table! {
    Eu5CountryGoodsTable(tables::CountryGoodsTable) {
        country: Uint32Array,
        good: Uint32Array,
        rgo: Float32Array,
        buildings: Float32Array,
        base: Float32Array,
        recorded: bool,
    }
}

table! {
    Eu5RecordTable(tables::RecordTable) {
        offsets: Uint32Array,
        last_year as lastYear: Int16Array,
        people: Float32Array,
        tax_base as taxBase: Float32Array,
        world_last_year as worldLastYear: i16,
        world_people as worldPeople: Float64Array,
    }
}

table! {
    Eu5OwnershipTable(tables::OwnershipTable) {
        location: Uint32Array,
        day: Uint32Array,
        owner: Uint32Array,
    }
}

table! {
    Eu5Scope(tables::Scope) {
        kind: Ts<ScopeKind>,
        countries: Uint32Array,
        mask: Uint8Array,
        part_kind as partKind: Uint8Array,
        part_id as partId: Uint32Array,
        part_row as partRow: Uint32Array,
        part_excluded as partExcluded: Uint8Array,
    }
}

#[wasm_bindgen]
impl Eu5App {
    pub fn country_table(&self) -> Eu5CountryTable {
        Eu5CountryTable(self.presenter().country_table())
    }

    pub fn location_table(&self) -> Eu5LocationTable {
        Eu5LocationTable(self.presenter().location_table())
    }

    pub fn pop_table(&self) -> Eu5PopTable {
        Eu5PopTable(self.presenter().pop_table())
    }

    pub fn building_table(&self) -> Eu5BuildingTable {
        Eu5BuildingTable(self.presenter().building_table())
    }

    pub fn trade_table(&self) -> Eu5TradeTable {
        Eu5TradeTable(self.presenter().trade_table())
    }

    pub fn population_change_table(&self) -> Eu5PopulationChangeTable {
        Eu5PopulationChangeTable(self.app().population_change_table())
    }

    pub fn flow_table(&self) -> Eu5FlowTable {
        Eu5FlowTable(self.app().flow_table())
    }

    pub fn wars(&self) -> Result<Vec<Ts<War>>, JsError> {
        vec_into_ts(self.presenter().wars())
    }

    pub fn hegemons(&self) -> Result<Vec<Ts<Hegemon>>, JsError> {
        vec_into_ts(self.app().hegemons())
    }

    pub fn country_goods_table(&self) -> Eu5CountryGoodsTable {
        Eu5CountryGoodsTable(self.app().country_goods_table())
    }

    pub fn record_table(&self) -> Eu5RecordTable {
        Eu5RecordTable(self.app().record_table())
    }

    pub fn ownership_table(&self) -> Eu5OwnershipTable {
        Eu5OwnershipTable(self.app().ownership_table())
    }

    /// The selection as rows of the tables.
    pub fn scope(&self) -> Eu5Scope {
        Eu5Scope(self.app().scope())
    }

    /// What only the page of the country in this row shows.
    pub fn country_detail(&self, country_row: u32) -> Result<Ts<CountryDetail>, JsError> {
        let detail = self
            .app()
            .country_at_row(country_row)
            .and_then(|country| self.presenter().country_detail(country))
            .ok_or_else(|| JsError::new("no country in this row"))?;
        into_ts(detail)
    }

    /// What only the page of one good in one market shows, or `undefined` when
    /// the market does not have the good.
    pub fn market_good_detail(
        &self,
        market_row: u32,
        good_row: u32,
    ) -> Result<Option<Ts<MarketGoodDetail>>, JsError> {
        let market = self
            .app()
            .market_at_row(market_row)
            .ok_or_else(|| JsError::new("no market in this row"))?;
        let detail = self.app().market_good_detail(market, good_row);
        detail.map(into_ts).transpose()
    }

    /// What the buyers of these markets paid together in the last ten years.
    pub fn price_histories(&self, market_rows: &[u32]) -> Result<Vec<Ts<PriceHistory>>, JsError> {
        let markets: Vec<_> = market_rows
            .iter()
            .filter_map(|&row| self.app().market_at_row(row))
            .collect();
        vec_into_ts(self.app().price_histories(&markets))
    }

    /// Wash out all but these locations, or show the whole map again. The
    /// selection stays as it is, and its next change ends this.
    pub fn narrow_map(
        &mut self,
        location_idxs: Option<Vec<u32>>,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let locations = location_idxs
            .map(|idxs| idxs.into_iter().map(|idx| self.location(idx)).collect())
            .transpose()?;
        map_change_ts(self.app.narrow_map(locations))
    }

    /// Paint the land of these markets in these packed colors, one for each, or
    /// all land in the colors of its markets again. Another map mode ends this.
    pub fn tone_markets(
        &mut self,
        markets: Option<Vec<u32>>,
        colors: Option<Vec<u32>>,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let tones = markets.zip(colors).map(|(markets, colors)| {
            let markets = markets.into_iter().map(MarketId::new);
            markets.zip(colors).collect()
        });
        map_change_ts(self.app.tone_markets(tones))
    }
}
