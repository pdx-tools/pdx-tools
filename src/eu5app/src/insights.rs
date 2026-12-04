use crate::entity_profile::{CountryRef, MarketRef};
use crate::presentation::{Localized, UiLocationIdx, present_dto};
use serde::{Deserialize, Serialize};

/// The whole map, as the scope every insight falls back to when nothing is
/// selected. Computed once per save.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, bitcode::Encode, bitcode::Decode)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WorldSummary {
    /// Owned locations.
    pub location_count: u32,
    /// Countries that own at least one location.
    pub country_count: u32,
    pub total_population: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DevelopmentScopeSummary {
    pub location_count: u32,
    pub country_count: u32,
    pub total_development: f64,
    pub avg_development: f64,
    pub total_population: u32,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct StateEfficacyScopeSummary {
    pub location_count: u32,
    pub country_count: u32,
    pub total_efficacy: f64,
    pub total_development: f64,
    /// Effective development as a fraction of all development in scope: a
    /// development-weighted mean control.
    pub realization_ratio: f64,
    pub median_efficacy: f64,
    pub total_population: u32,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WealthScope {
    pub location_count: u32,
    pub total_wealth: f64,
    pub median_wealth: f64,
    /// Share of the scoped wealth held by the wealthiest tenth of locations.
    pub top_decile_share: f64,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct UnrealizedTaxBaseScope {
    pub location_count: u32,
    pub total_wealth: f64,
    pub unrealized_tax_base: f64,
    /// The gap as a fraction of the scoped wealth.
    pub unrealized_ratio: f64,
    /// Share of the scoped gap held by the tenth of locations with the
    /// largest gaps.
    pub top_decile_share: f64,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MarketScopeSummary {
    pub location_count: u32,
    pub market_count: u32,
    pub good_count: u32,
    /// Price times goods taken, summed over the scoped markets.
    pub market_value: f64,
    /// Price times demand, summed over the scoped markets.
    pub demand_value: f64,
    pub shortage_value: f64,
    pub surplus_value: f64,
    /// Shortage as a fraction of the demand value: what was wanted but did
    /// not arrive.
    pub unmet_demand_share: f64,
    pub avg_market_access: f64,
    /// People of the scoped markets.
    pub population: u32,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct GoodBreakdownEntry {
    pub category: String,
    pub amount: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct PopulationScopeSummary {
    pub location_count: u32,
    pub country_count: u32,
    pub total_population: u32,
    pub median_location_population: u32,
    /// Share of the scoped population that lives in a town, city, or
    /// megalopolis: every ranked settlement above rural.
    pub urbanization: f64,
    /// People in peasant pops.
    pub peasant_population: u32,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct PopulationGrowthScopeSummary {
    pub location_count: u32,
    pub country_count: u32,
    pub total_population: u32,
    /// People born in a year at the recorded rate.
    pub births_per_year: f64,
    /// Yearly births as a fraction of the scoped population.
    pub growth_rate: f64,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct PopulationRankSegment {
    pub rank: u8,
    pub population: u32,
    pub location_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
/// One step of a concentration curve: the locations ranked high to low by
/// a metric, and the share of the scope's total the top `location_rank`
/// of them hold.
pub struct ConcentrationPoint {
    pub location_rank: u32,
    pub location_count: u32,
    pub value: f64,
    pub cumulative_value: f64,
    pub share: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct PopulationTypeProfileRow {
    pub population_type: u8,
    /// People of this type in scope.
    pub population: f64,
    pub share: f64,
    /// People of this type in the whole world.
    pub baseline_population: f64,
    pub baseline_share: f64,
    pub share_delta: f64,
    /// Size-weighted mean satisfaction as a fraction of 1.
    pub avg_satisfaction: f64,
    /// Size-weighted mean literacy as a fraction of 1.
    pub avg_literacy: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct BuildingLevelsScopeSummary {
    /// Owned locations in scope, built or not.
    pub location_count: u32,
    pub total_levels: f64,
    /// Levels in the middle owned location, counting locations with no
    /// buildings as zero.
    pub median_levels: f64,
    pub foreign_levels: f64,
    /// Foreign-owned levels as a fraction of all levels.
    pub foreign_share: f64,
    pub foreign_location_count: u32,
    pub foreign_owner_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ControlScopeSummary {
    pub location_count: u32,
    pub country_count: u32,
    pub total_development: f64,
    pub effective_development: f64,
    pub lost_development: f64,
    pub weighted_avg_control: f64,
    /// Share of the scoped development in locations under 50% control: the
    /// superficial and functional bands.
    pub weak_control_development_share: f64,
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ControlBandSegment {
    pub band: String,
    pub lost_development: f64,
    pub development: f64,
    pub location_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct DistributionBucket {
    pub lo: f64,
    pub hi: f64,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct RgoScopeSummary {
    pub location_count: u32,
    pub total_rgo_level: f64,
    pub median_rgo_level: f64,
    pub is_empty: bool,
}

pub mod distribution {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub RankedLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            value: f64,
        }

        pub LocationDistribution {
            metric_label: String,
            buckets: Vec<DistributionBucket>,
            median: f64,
            p90: f64,
            top_locations: Vec<workspace::RankedLocation> => Vec<presentation::RankedLocation>,
        }
    }
}

pub mod development {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub CountryDevSummary {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_development: f64,
            avg_development: f64,
            location_count: u32,
            total_population: u32,
        }

        pub DevTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            development: f64,
            population: u32,
            control: f64,
            owner: crate::presentation::CountryRefSource => CountryRef,
        }

        pub DevelopmentInsightData {
            scope: DevelopmentScopeSummary,
            countries: Vec<workspace::CountryDevSummary> => Vec<presentation::CountryDevSummary>,
            top_locations: Vec<workspace::DevTopLocation> => Vec<presentation::DevTopLocation>,
            distribution: distribution::workspace::LocationDistribution => distribution::presentation::LocationDistribution,
        }
    }
}

pub mod state_efficacy {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub CountryStateEfficacy {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_efficacy: f64,
            location_count: u32,
            avg_efficacy: f64,
            total_population: u32,
        }

        pub StateEfficacyTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            state_efficacy: f64,
            development: f64,
            control: f64,
            population: u32,
            owner: crate::presentation::CountryRefSource => CountryRef,
        }

        pub StateEfficacyInsightData {
            scope: StateEfficacyScopeSummary,
            countries: Vec<workspace::CountryStateEfficacy> => Vec<presentation::CountryStateEfficacy>,
            top_locations: Vec<workspace::StateEfficacyTopLocation> => Vec<presentation::StateEfficacyTopLocation>,
            distribution: distribution::workspace::LocationDistribution => distribution::presentation::LocationDistribution,
        }
    }
}

pub mod tax {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub CountryWealth {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_wealth: f64,
            avg_wealth: f64,
            location_count: u32,
            total_population: u32,
        }

        pub WealthTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            wealth: f64,
            development: f64,
            control: f64,
            population: u32,
            owner: crate::presentation::CountryRefSource => CountryRef,
        }

        pub WealthInsightData {
            countries: Vec<workspace::CountryWealth> => Vec<presentation::CountryWealth>,
            concentration: Vec<ConcentrationPoint>,
            top_locations: Vec<workspace::WealthTopLocation> => Vec<presentation::WealthTopLocation>,
            distribution: distribution::workspace::LocationDistribution => distribution::presentation::LocationDistribution,
        }

        pub CountryUnrealizedTaxBase {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_tax_base: f64,
            total_wealth: f64,
            unrealized_tax_base: f64,
            realization_ratio: f64,
            location_count: u32,
            total_population: u32,
        }

        pub UnrealizedTaxBaseTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            tax_base: f64,
            wealth: f64,
            unrealized_tax_base: f64,
            development: f64,
            control: f64,
            population: u32,
            owner: crate::presentation::CountryRefSource => CountryRef,
        }

        pub UnrealizedTaxBaseInsightData {
            countries: Vec<workspace::CountryUnrealizedTaxBase> => Vec<presentation::CountryUnrealizedTaxBase>,
            top_locations: Vec<workspace::UnrealizedTaxBaseTopLocation> => Vec<presentation::UnrealizedTaxBaseTopLocation>,
            distribution: distribution::workspace::LocationDistribution => distribution::presentation::LocationDistribution,
        }
    }
}

pub mod markets {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub ScopedGoodSummary<'a> {
            good: crate::presentation::GoodRefSource<'a> => crate::presentation::GoodRef,
            supply: f64,
            demand: f64,
            total_taken: f64,
            weighted_price: f64,
            shortage: f64,
            surplus: f64,
            shortage_value: f64,
            surplus_value: f64,
            balance_ratio: f64,
            impact: f64,
            stockpile: f64,
            possible: f64,
            allowed_export_amount: f64,
            priority: f64,
            history: Vec<f64>,
            supplied_breakdown: Vec<GoodBreakdownEntry>,
            demanded_breakdown: Vec<GoodBreakdownEntry>,
            taken_breakdown: Vec<GoodBreakdownEntry>,
            market_count: u32,
            producing_location_count: u32,
            default_market_price: Option<f64>,
        }

        pub ScopedMarketSummary {
            market: crate::presentation::MarketRefSource => MarketRef,
            market_value: f64,
            shortage_pressure: f64,
            surplus_pressure: f64,
            total_taken: f64,
            scoped_location_count: u32,
            member_country_count: u32,
            avg_market_access: f64,
            good_count: u32,
        }

        pub ProductionLocationSummary<'a> {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            market: Option<crate::presentation::MarketRefSource> => Option<MarketRef>,
            raw_material: Option<eu5save::models::GoodName<'a>> => Option<Localized<String>>,
            rgo_level: f64,
            market_access: f64,
            development: f64,
            population: u32,
            good_price: f64,
            good_shortage_value: f64,
            production_opportunity: f64,
        }

        pub MarketProductionLocationSummary<'a> {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            raw_material: Option<eu5save::models::GoodName<'a>> => Option<Localized<String>>,
            rgo_level: f64,
            market_access: f64,
            development: f64,
            population: u32,
        }

        pub GoodMarketBalanceCell<'a> {
            market: crate::presentation::MarketRefSource => MarketRef,
            good: eu5save::models::GoodName<'a> => Localized<String>,
            supply: f64,
            demand: f64,
            price: f64,
            total_taken: f64,
            balance_ratio: f64,
            imbalance_value: f64,
        }

        /// A market's people. The owner is the owner of the market's center.
        pub MarketPeopleRow {
            market: crate::presentation::MarketRefSource => MarketRef,
            owner: Option<crate::presentation::CountryRefSource> => Option<CountryRef>,
            market_value: f64,
            value_per_million: f64,
            people: crate::entity_profile::MarketPeople,
            ranks: crate::entity_profile::MarketRanks,
            in_scope: bool,
        }

        /// `people` has every market, in scope or not, so a scope reads against all of them.
        pub MarketInsightData<'a> {
            scope: MarketScopeSummary,
            goods: Vec<workspace::ScopedGoodSummary<'a>> => Vec<presentation::ScopedGoodSummary>,
            markets: Vec<workspace::ScopedMarketSummary> => Vec<presentation::ScopedMarketSummary>,
            good_market_cells: Vec<workspace::GoodMarketBalanceCell<'a>> => Vec<presentation::GoodMarketBalanceCell>,
            top_production_locations: Vec<workspace::ProductionLocationSummary<'a>> => Vec<presentation::ProductionLocationSummary>,
            people: Vec<workspace::MarketPeopleRow> => Vec<presentation::MarketPeopleRow>,
        }
    }
}

pub mod population {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub ScopedCountryPopulation {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_population: u32,
            location_count: u32,
            ranks: Vec<PopulationRankSegment>,
            growth_rate: f64,
            births_per_year: f64,
            historical_population: crate::population::PopulationHistory,
            great_power_rank: i32,
        }

        pub PopulationTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            population: u32,
            rank: u8,
        }

        pub PopulationInsightData {
            scope: PopulationScopeSummary,
            rank_totals: Vec<PopulationRankSegment>,
            countries: Vec<workspace::ScopedCountryPopulation> => Vec<presentation::ScopedCountryPopulation>,
            concentration: Vec<ConcentrationPoint>,
            top_locations: Vec<workspace::PopulationTopLocation> => Vec<presentation::PopulationTopLocation>,
            type_profile: Vec<PopulationTypeProfileRow>,
        }
    }
}

pub mod population_growth {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub CountryPopulationGrowth {
            country: crate::presentation::CountryRefSource => CountryRef,
            growth_rate: f64,
            births_per_year: f64,
            total_population: u32,
            location_count: u32,
            historical_population: crate::population::PopulationHistory,
            great_power_rank: i32,
        }

        pub PopulationGrowthTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            growth_rate: f64,
            births_per_year: f64,
            population: u32,
        }

        pub PopulationGrowthInsightData {
            scope: PopulationGrowthScopeSummary,
            countries: Vec<workspace::CountryPopulationGrowth> => Vec<presentation::CountryPopulationGrowth>,
            top_locations: Vec<workspace::PopulationGrowthTopLocation> => Vec<presentation::PopulationGrowthTopLocation>,
            distribution: distribution::workspace::LocationDistribution => distribution::presentation::LocationDistribution,
        }
    }
}

pub mod buildings {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub BuildingTypeSummary<'a> {
            building: crate::presentation::BuildingKeyRef<'a> => Localized<String>,
            levels: f64,
            foreign_levels: f64,
            employed: f64,
            building_count: u32,
            location_count: u32,
            foreign_owner_count: u32,
        }

        pub BuildingTypeForeignOwnerCell<'a> {
            building: crate::presentation::BuildingKeyRef<'a> => Localized<String>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            levels: f64,
            employed: f64,
            building_count: u32,
        }

        pub BuildingLevelsTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            levels: f64,
        }

        pub ForeignBuildingLocationRow<'a> {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            location_owner: crate::presentation::CountryRefSource => CountryRef,
            foreign_owner: crate::presentation::CountryRefSource => CountryRef,
            building: crate::presentation::BuildingKeyRef<'a> => Localized<String>,
            foreign_levels: f64,
            location_total_levels: f64,
        }

        pub BuildingLevelsInsightData<'a> {
            scope: BuildingLevelsScopeSummary,
            types: Vec<workspace::BuildingTypeSummary<'a>> => Vec<presentation::BuildingTypeSummary>,
            foreign_owner_cells: Vec<workspace::BuildingTypeForeignOwnerCell<'a>> => Vec<presentation::BuildingTypeForeignOwnerCell>,
            foreign_location_rows: Vec<workspace::ForeignBuildingLocationRow<'a>> => Vec<presentation::ForeignBuildingLocationRow>,
            top_locations: Vec<workspace::BuildingLevelsTopLocation> => Vec<presentation::BuildingLevelsTopLocation>,
        }
    }
}

pub mod religion {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub PopulationReligionShare {
            religion: eu5save::models::ReligionId => Localized<String>,
            color_hex: String,
            population: u32,
        }

        pub StateReligionRow {
            religion: eu5save::models::ReligionId => Localized<String>,
            color_hex: String,
            country_count: u32,
            total_ruled_population: u32,
            state_religion_population: u32,
            other_faith_population: u32,
            state_religion_coverage: f64,
            top_population_religions: Vec<workspace::PopulationReligionShare> => Vec<presentation::PopulationReligionShare>,
        }

        pub ReligionRow {
            religion: eu5save::models::ReligionId => Localized<String>,
            color_hex: String,
            state_country_count: u32,
            total_ruled_population: u32,
            state_religion_population: u32,
            other_faith_population: u32,
            state_religion_coverage: f64,
            follower_population: u32,
            followers_outside_same_faith_states: u32,
        }

        pub ReligionInsightData {
            state_religions: Vec<workspace::StateReligionRow> => Vec<presentation::StateReligionRow>,
            religions: Vec<workspace::ReligionRow> => Vec<presentation::ReligionRow>,
        }
    }
}

pub mod control {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub CountryControlBarSummary {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_development: f64,
            effective_development: f64,
            lost_development: f64,
            weighted_avg_control: f64,
            location_count: u32,
            bands: Vec<ControlBandSegment>,
        }

        pub CountryControlPoint {
            country: crate::presentation::CountryRefSource => CountryRef,
            total_development: f64,
            lost_development: f64,
            weighted_avg_control: f64,
            location_count: u32,
        }

        pub ControlTopLocation {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            control: f64,
            development: f64,
            lost_development: f64,
            population: u32,
        }

        pub ControlInsightData {
            scope: ControlScopeSummary,
            bar_countries: Vec<workspace::CountryControlBarSummary> => Vec<presentation::CountryControlBarSummary>,
            scatter_countries: Vec<workspace::CountryControlPoint> => Vec<presentation::CountryControlPoint>,
            top_locations: Vec<workspace::ControlTopLocation> => Vec<presentation::ControlTopLocation>,
        }

        pub PoliticalWorldRow {
            ordinal_rank: u32,
            country: crate::presentation::CountryRefSource => CountryRef,
            total_state_efficacy: f64,
            active_state_capacity: f64,
            total_population: u32,
            tax_trade_income: f64,
        }

        pub PoliticalWorldScoreboard {
            rows: Vec<workspace::PoliticalWorldRow> => Vec<presentation::PoliticalWorldRow>,
        }
    }
}

pub mod rgo {
    use super::*;

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        pub RgoMaterialSummary<'a> {
            raw_material: crate::presentation::GoodRefSource<'a> => crate::presentation::GoodRef,
            total_rgo_level: f64,
            avg_rgo_level: f64,
            median_rgo_level: f64,
            location_count: u32,
            scoped_share: f64,
            global_share: f64,
        }

        pub RgoMaterialProfileDelta<'a> {
            raw_material: eu5save::models::GoodName<'a> => Localized<String>,
            scoped_share: f64,
            global_share: f64,
            share_delta: f64,
            total_rgo_level: f64,
            location_count: u32,
        }

        pub RgoTopLocation<'a> {
            location: eu5save::models::LocationIdx => Localized<UiLocationIdx>,
            owner: crate::presentation::CountryRefSource => CountryRef,
            raw_material: eu5save::models::GoodName<'a> => Localized<String>,
            rgo_level: f64,
        }

        pub RgoInsightData<'a> {
            scope: RgoScopeSummary,
            materials: Vec<workspace::RgoMaterialSummary<'a>> => Vec<presentation::RgoMaterialSummary>,
            profile_deltas: Vec<workspace::RgoMaterialProfileDelta<'a>> => Vec<presentation::RgoMaterialProfileDelta>,
            top_locations: Vec<workspace::RgoTopLocation<'a>> => Vec<presentation::RgoTopLocation>,
        }
    }
}

/// Who made which goods last month. The save records the goods that each
/// country made and what each market made by source, so the units are exact,
/// except a country's share of base production, which is estimated. A
/// country's buildings can stand in any market and do not record their output,
/// so a country's figure cannot be split between markets: a scope of markets
/// lists markets and goods, never countries. A country's value at market
/// prices is an estimate too: each good at its average price across the
/// markets that made it.
pub mod production {
    use super::*;

    /// What the save records about production. Saves of patches before 1.3
    /// do not split the production of a market by source, and their country
    /// records do not add up to the production of the markets, so they do
    /// not count as recorded.
    #[derive(Debug, Clone, Serialize, Deserialize)]
    #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
    #[serde(rename_all = "camelCase")]
    pub struct ProductionRecords {
        /// The save records the goods that each country made, and the
        /// production of each market by source.
        pub recorded: bool,
    }

    /// A good that the save's markets made, resolved from its name once.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct ProductionGood(pub(crate) usize);

    /// What Markets › Production covers: every market, the markets whose
    /// center is selected, or the selected countries.
    #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
    #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
    #[serde(rename_all = "camelCase")]
    pub enum ProductionScope {
        World,
        Markets,
        Countries,
    }

    /// What the selection made of one good: the selected markets, or the
    /// selected countries, as the good's rows mark them.
    #[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
    #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
    #[serde(rename_all = "camelCase")]
    pub struct GoodSelection {
        /// Markets or countries
        pub scope: ProductionScope,
        /// The selected rows that made the good
        pub count: u32,
        pub units: f64,
        pub rgo: f64,
        pub buildings: f64,
        pub base: f64,
        /// The selected markets' price, weighted by their units; none for
        /// countries, whose goods cross markets.
        pub market_price: Option<f64>,
    }

    present_dto! {
        pub(crate) mod workspace;
        pub mod presentation;

        /// What a scope (a country, a market, or the markets of a selection)
        /// made of one good last month.
        pub ProductionGoodRow<'a> {
            good: crate::presentation::GoodRefSource<'a> => crate::presentation::GoodRef,
            units: f64,
            // Raw materials of the land (RGOs).
            rgo: f64,
            buildings: f64,
            // Base production of unemployed peasants.
            base: f64,
            // The units at the good's base price.
            base_value: f64,
            // The units at market prices: the price of the market that made
            // them, or for a country, the average price of the markets that
            // made the good.
            market_value: f64,
            // The supply and demand of the good in the markets of the scope, a
            // month. Zero for a scope of countries, whose goods cross markets.
            supply: f64,
            demand: f64,
            world_units: f64,
            // The scope's rank among the countries, or the markets, that made
            // the good, and the others with its units. Zero for a scope of
            // several markets.
            rank: u32,
            tied: u32,
            producer_count: u32,
        }

        /// What a scope made last month, good by good.
        pub ProductionGoodsData<'a> {
            records: ProductionRecords,
            base_value: f64,
            market_value: f64,
            world_base_value: f64,
            world_market_value: f64,
            // The goods the world made.
            world_good_count: u32,
            // The scope's rank by base value among the countries, or the
            // markets, that made something, and the others with its value.
            // Zero for a scope of several markets.
            rank: u32,
            tied: u32,
            producer_count: u32,
            // The countries that made something but own no land, only
            // buildings in others' land.
            landless_producer_count: u32,
            // The goods with the most base value first.
            goods: Vec<ProductionGoodRow<'a>> => Vec<presentation::ProductionGoodRow>,
        }

        /// One market's production of all goods last month.
        pub ProductionMarketRow<'a> {
            market: crate::presentation::MarketRefSource => MarketRef,
            base_value: f64,
            market_value: f64,
            good_count: u32,
            // The goods with the most base value, at most three.
            top_goods: Vec<crate::presentation::GoodRefSource<'a>> => Vec<crate::presentation::GoodRef>,
        }

        /// One country's production of all goods last month.
        pub ProductionCountryRow<'a> {
            country: crate::presentation::CountryRefSource => CountryRef,
            base_value: f64,
            market_value: f64,
            good_count: u32,
            // The goods with the most base value, at most three.
            top_goods: Vec<crate::presentation::GoodRefSource<'a>> => Vec<crate::presentation::GoodRef>,
        }

        /// Markets › Production: what the scope made, and the markets or
        /// countries in it.
        pub ProductionInsightData<'a> {
            scope: ProductionScope,
            goods: ProductionGoodsData<'a> => presentation::ProductionGoodsData,
            // The markets in scope; none for a scope of countries.
            markets: Vec<ProductionMarketRow<'a>> => Vec<presentation::ProductionMarketRow>,
            // The countries in scope: every country that made something for
            // the world; none for a scope of markets.
            countries: Vec<ProductionCountryRow<'a>> => Vec<presentation::ProductionCountryRow>,
        }

        /// One market's production of one good last month.
        pub GoodMarketRow {
            market: crate::presentation::MarketRefSource => MarketRef,
            units: f64,
            rgo: f64,
            buildings: f64,
            base: f64,
            price: f64,
            // What the market had of the good, and what it wanted, a month.
            supply: f64,
            demand: f64,
            // The market's center is in the selection.
            selected: bool,
        }

        /// One country's production of one good last month.
        pub GoodProducerRow {
            country: crate::presentation::CountryRefSource => CountryRef,
            // All its sources: rgo, buildings and base.
            units: f64,
            rgo: f64,
            // The buildings that the country owns, wherever they stand.
            buildings: f64,
            base: f64,
            // The workers of the country's raw material of this good, in
            // thousands. Zero when the good is not its raw material.
            rgo_workers: f64,
            // The country is selected whole.
            selected: bool,
        }

        /// Who made one good in the world last month: the markets, and the
        /// countries.
        pub GoodProductionData<'a> {
            records: ProductionRecords,
            good: crate::presentation::GoodRefSource<'a> => crate::presentation::GoodRef,
            // The production that the markets record, from all sources.
            world_units: f64,
            rgo_units: f64,
            building_units: f64,
            base_units: f64,
            base_price: f64,
            // The average market price, weighted by each market's production.
            market_price: f64,
            // The production that no country has: the base production of
            // unowned land, and the records of land that changed hands.
            unattributed_units: f64,
            markets: Vec<GoodMarketRow> => Vec<presentation::GoodMarketRow>,
            producers: Vec<GoodProducerRow> => Vec<presentation::GoodProducerRow>,
            // What the selection made, when its rows made any.
            selection: Option<GoodSelection>,
        }
    }
}
