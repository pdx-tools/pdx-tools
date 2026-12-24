use crate::tag_filter::TagFilter;
use eu4save::{
    CountryTag, Eu4Date, ProvinceId,
    models::{
        ActiveWar, CountryTechnology, GameplayOptions, Leader, LeaderKind, NationalFocus,
        PreviousWar, Province, WarHistory,
    },
    query::{CountryExpenseLedger, CountryIncomeLedger, CountryManaUsage, Inheritance},
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LocalizedObj {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LocalizedTag {
    pub tag: CountryTag,
    pub name: String,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct GfxObj {
    pub id: String,
    pub name: String,
    pub gfx: String,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryInfo {
    pub tag: String,
    pub name: String,
    pub is_human: bool,
    pub is_alive: bool,
    pub existed: bool,
    pub color: String,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceDetails {
    pub id: ProvinceId,
    pub name: String,
    pub owner: Option<LocalizedTag>,
    pub controller: Option<LocalizedTag>,
    pub cores: Vec<LocalizedTag>,
    pub claims: Vec<LocalizedTag>,
    pub religion: Option<String>,
    pub culture: Option<String>,
    pub base_tax: f32,
    pub base_production: f32,
    pub base_manpower: f32,
    pub devastation: f32,
    pub trade_goods: Option<String>,
    pub latent_trade_goods: Vec<String>,
    pub buildings: Vec<GfxObj>,
    pub map_area: Option<MapAreaDetails>,
    pub is_in_trade_company: bool,
    pub improvements: Vec<ProvinceCountryImprovement>,
    pub history: Vec<ProvinceHistoryEvent>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ProvinceItem {
    pub id: ProvinceId,
    pub name: String,
    pub owner: LocalizedTag,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub development: f32,
    pub expand_infrastructure: i32,
    pub num_centralized_state: i32,
    pub religion: Option<String>,
    pub culture: Option<String>,
    pub trade_goods: Option<String>,
    pub terrain: String,
    pub region: Option<String>,
    pub autonomy: f32,
    pub devastation: f32,
    pub exploit_date: Option<Eu4Date>,
    pub in_hre: bool,
}

/// Where a province lies: its name in the save, and its area and region.
#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ProvincePlace {
    pub id: ProvinceId,
    pub name: String,
    pub area: Option<ProvinceGroup>,
    pub region: Option<ProvinceGroup>,
}

/// An area or region of the game data, and how many land provinces it has.
#[derive(Serialize, Debug, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ProvinceGroup {
    pub key: String,
    pub name: String,
    pub provinces: usize,
}

#[derive(Serialize, Debug, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ProvinceDevDensityPoint {
    pub x: f32,
    pub y: f32,
}

#[derive(Serialize, Debug, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ProvinceDevDensity {
    pub bandwidth: f32,
    pub min: f32,
    pub max: f32,
    pub total_provinces: usize,
    pub points: Vec<ProvinceDevDensityPoint>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct MapAreaDetails {
    pub area_id: String,
    pub area_name: String,
    pub states: Vec<CountryState>,
    pub investments: Vec<TradeCompanyInvestments>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryState {
    pub country: LocalizedTag,
    pub prosperity: f32,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceCountryImprovement {
    pub country: LocalizedTag,
    pub improvements: i32,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct TradeCompanyInvestments {
    pub country: LocalizedTag,
    pub investments: Vec<LocalizedObj>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceHistoryEvent {
    pub date: String,
    pub data: ProvinceHistoryEventKind,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind")]
pub enum ProvinceHistoryEventKind {
    Owner(LocalizedTag),
    Constructed(GfxObj),
    Demolished(GfxObj),
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct GameVersion {
    pub first: u16,
    pub second: u16,
    pub third: u16,
    pub fourth: u16,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum AchievementCompatibility {
    Compatible,
    Incompatible,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CompletedAchievement {
    pub id: i32,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct AchievementsScore {
    pub kind: AchievementCompatibility,
    pub patch: GameVersion,
    pub score: i32,
    pub achievements: Vec<CompletedAchievement>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct War {
    pub name: String,
    pub start_date: Eu4Date,
    pub end_date: Option<Eu4Date>,
    pub days: i32,
    pub attackers: WarInfoSide,
    pub defenders: WarInfoSide,
    pub battles: usize,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WarInfo {
    pub name: String,
    pub start_date: Eu4Date,
    pub end_date: Option<Eu4Date>,
    pub days: i32,
    pub battles: Vec<BattleInfo>,
    pub attackers: WarInfoSide,
    pub defenders: WarInfoSide,
    /// Provinces that changed hands between the sides as members made peace
    pub province_changes: Vec<ProvinceConquer>,
    pub fort_falls: Vec<FortFall>,
    /// How the war leaders' final peace went; none while the war goes on
    pub outcome: Option<WarOutcome>,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum WarOutcome {
    WhitePeace,
    AttackerWon,
    DefenderWon,
}

/// A fort or capital that one side took from the other, recaptures included
#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct FortFall {
    pub date: Eu4Date,
    pub province_id: ProvinceId,
    pub name: String,
    pub taken_by: LocalizedTag,
    pub taken_from: LocalizedTag,
    /// The taker's camp owns the province, so the fall undoes an earlier one
    pub retaken: bool,
}

#[derive(Debug)]
pub(crate) struct RawWarInfo {
    pub name: String,
    pub start_date: Eu4Date,
    pub end_date: Option<Eu4Date>,
    pub days: i32,
    pub attackers: WarInfoSide,
    pub defenders: WarInfoSide,
    pub outcome: Option<WarOutcome>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WarInfoSide {
    pub original: LocalizedTag,
    pub members: Vec<WarParticipant>,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct BattleInfo {
    pub name: String,
    pub date: Eu4Date,
    pub location: u16,
    pub attacker_won: bool,
    pub attacker: BattleSide,
    pub defender: BattleSide,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct BattleSide {
    pub cavalry: u32,
    pub infantry: u32,
    pub artillery: u32,
    pub heavy_ship: u32,
    pub light_ship: u32,
    pub galley: u32,
    pub transport: u32,
    pub losses: i32,
    pub country: LocalizedTag,
    pub commander: Option<String>,
    /// None when unknown, as for a dead mercenary commander
    pub commander_stats: Option<LeaderStats>,
}

/// A battle commander's stats; siege plays no part in a battle
#[derive(Serialize, Clone, Copy, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LeaderStats {
    pub fire: u16,
    pub shock: u16,
    pub maneuver: u16,
}

impl BattleSide {
    pub fn new(
        raw: &eu4save::models::BattleSide,
        country: LocalizedTag,
        commander_stats: Option<LeaderStats>,
    ) -> Self {
        BattleSide {
            infantry: raw.infantry,
            cavalry: raw.cavalry,
            artillery: raw.artillery,
            heavy_ship: raw.heavy_ship,
            light_ship: raw.light_ship,
            galley: raw.galley,
            transport: raw.transport,
            losses: raw.losses,
            country,
            commander: raw.commander.clone(),
            commander_stats,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WarParticipant {
    pub country: LocalizedTag,
    pub losses: [u32; 21],
    pub participation: f32,
    pub participation_percent: f64,
    pub joined: Eu4Date,
    pub exited: Option<Eu4Date>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryActiveWar {
    pub name: String,
    pub start_date: Eu4Date,
    pub days: i32,
    pub attackers: Vec<ActiveWarParticipant>,
    pub defenders: Vec<ActiveWarParticipant>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ActiveWarParticipant {
    pub participant: WarParticipant,
    pub war_exhaustion: f32,
    pub professionalism: f32,
    pub army_tradition: f32,
    pub navy_tradition: f32,
    pub mil_tech: u8,
    pub manpower: f32,
    pub armed_forces: CountryArmedForces,
    pub treasury: f32,
    pub debt: i32,
    pub income: CountryIncomeLedger,
    pub expenses: CountryExpenseLedger,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryArmedForces {
    pub best_general: Option<Leader>,
    pub best_admiral: Option<Leader>,
    pub infantry_units: LandUnitStrength,
    pub cavalry_units: LandUnitStrength,
    pub artillery_units: LandUnitStrength,
    pub mercenary_units: LandUnitStrength,
    /// Every land regiment, in thousands of men. The split by unit type
    /// leaves out a type that the game data does not have.
    pub army_size: f32,
    pub heavy_ship_units: usize,
    pub light_ship_units: usize,
    pub galley_units: usize,
    pub transport_units: usize,
    pub max_manpower: f32,
    pub net_manpower: f32,
    pub naval_morale: Option<f32>,
}

/// A war of one country, with the country's own join and exit.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryWar {
    pub name: String,
    /// The tag that the country held when it joined.
    pub tag: CountryTag,
    pub joined: Eu4Date,
    /// None while the country is still at war in the save.
    pub exited: Option<Eu4Date>,
    pub defender: bool,
    /// The men it lost in the war's land battles and to attrition.
    pub men_lost: u32,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct SingleCountryWarCasualties {
    pub war: String,
    pub losses: [u32; 21],
    pub start: Eu4Date,
    pub end: Option<Eu4Date>,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct PlayerHistory {
    pub name: String,
    pub latest: CountryTag,
    pub annexed: Option<Eu4Date>,
    pub is_human: bool,
    pub transitions: Vec<TagTransition>,
    pub player_names: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct TagTransition {
    pub name: String,
    pub tag: CountryTag,
    pub date: Eu4Date,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LocalizedCountryIncome {
    pub income: CountryIncomeLedger,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LocalizedCountryExpense {
    pub expenses: CountryExpenseLedger,
    pub name: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryCasualties {
    pub tag: CountryTag,
    pub name: String,
    pub losses: [u32; 21],
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum SaveMode {
    Normal,
    Multiplayer,
    IronmanOk,
    IronmanNo,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub struct SaveInfo {
    pub mode: SaveMode,
    pub encoding: eu4save::Encoding,
    pub gameplay_options: GameplayOptions,
    pub dlc: Vec<String>,
    pub playthrough_id: String,
    pub random_world: Option<i32>,
    pub colonial_subjects: HashMap<CountryTag, (CountryTag, [u8; 3])>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct OptionalLedgerPoint {
    pub tag: CountryTag,
    pub year: u16,
    pub value: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LocalizedLedger {
    pub points: Vec<OptionalLedgerPoint>,
    pub localization: Vec<LocalizedTag>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Reparse {
    Updated,
    /// The file now holds another campaign, so the save was kept.
    OtherCampaign,
}

/// The regiments behind a country's army, mercenaries apart
#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HealthRegiments {
    pub infantry: usize,
    pub cavalry: usize,
    pub artillery: usize,
    pub mercenary: usize,
}

/// A country's ships by kind
#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HealthShips {
    pub heavy: usize,
    pub light: usize,
    pub galley: usize,
    pub transport: usize,
}

/// A leader's pips, for the overview. An admiral has no siege.
#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HealthLeader {
    pub name: String,
    pub fire: u16,
    pub shock: u16,
    pub maneuver: u16,
    pub siege: u16,
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HealthTechnology {
    pub adm: u8,
    pub dip: u8,
    pub mil: u8,
}

/// A country's health in the overview, as raw values. None is a value
/// that the country lacks or that the save can't tell.
#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryHealth {
    pub tag: CountryTag,
    pub name: String,

    /// The score that the game ranks the great powers by
    pub great_power_score: f32,

    // economy
    /// Last month's taxation, production, trade and gold
    pub income: f32,
    pub treasury: f32,
    pub loans: f32,
    /// Last month's recurring income: core income with subjects, tariffs,
    /// subsidies and the like
    pub monthly_income: f32,
    /// Last month's recurring income less its recurring expenses: one-time
    /// items, like loans, buildings and raising armies, are left out
    pub monthly_balance: f32,
    pub development: f32,
    pub inflation: f32,
    pub corruption: f32,

    // army
    /// The men in every land regiment, mercenaries included, in thousands
    pub army: f32,
    /// The manpower pool, in thousands
    pub manpower: f32,
    /// The manpower pool once the regiments are reinforced, in thousands. A
    /// deficit is negative.
    pub net_manpower: f32,
    pub max_manpower: f32,
    pub land_morale: Option<StatSummary>,
    pub discipline: Option<StatSummary>,
    pub infantry_combat_ability: Option<StatSummary>,
    pub cavalry_combat_ability: Option<StatSummary>,
    pub artillery_combat_ability: Option<StatSummary>,
    /// In regiments, which every regiment counts against, mercenaries too
    pub land_force_limit: Option<StatSummary>,
    pub professionalism: f32,
    pub army_tradition: f32,
    pub best_general: Option<HealthLeader>,
    pub regiments: HealthRegiments,

    // navy
    pub ships: HealthShips,
    pub naval_morale: Option<f32>,
    pub navy_tradition: f32,
    pub best_admiral: Option<HealthLeader>,

    // state
    pub technology: HealthTechnology,
    /// Every idea unlocked across the idea groups, national ideas included
    pub ideas_unlocked: u32,
    pub stability: f32,
    pub war_exhaustion: f32,
    /// A fraction: 1.0 is 100% overextension
    pub overextension: f32,
    /// The wars the country is in
    pub wars: Vec<String>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct HealthData {
    pub data: Vec<CountryHealth>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceDevelopment {
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
}

impl ProvinceDevelopment {
    fn total(&self) -> f32 {
        self.tax + self.production + self.manpower
    }
}

impl std::ops::AddAssign<&Province> for ProvinceDevelopment {
    fn add_assign(&mut self, rhs: &Province) {
        self.tax += rhs.base_tax;
        self.production += rhs.base_production;
        self.manpower += rhs.base_manpower;
    }
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct OwnedDevelopmentStates {
    pub country: LocalizedTag,
    pub full_cores: ProvinceDevelopment,
    pub half_states: ProvinceDevelopment,
    pub territories: ProvinceDevelopment,
    pub no_core: ProvinceDevelopment,
    pub tc: ProvinceDevelopment,
}

impl OwnedDevelopmentStates {
    pub fn total(&self) -> f32 {
        self.full_cores.total()
            + self.half_states.total()
            + self.territories.total()
            + self.no_core.total()
            + self.tc.total()
    }
}

#[derive(Serialize, Clone, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct IdeaGroup {
    pub group_rank: usize,
    pub group_name: String,
    pub completed_ideas: u8,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceIdDevelopment {
    pub name: String,
    pub id: ProvinceId,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub value: f32,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct AreaDevelopmentValue {
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<ProvinceIdDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct AreaDevelopment {
    pub name: String,
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<ProvinceIdDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct RegionDevelopmentValue {
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<AreaDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct RegionDevelopment {
    pub name: String,
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<AreaDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct SuperRegionDevelopmentValue {
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<RegionDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct SuperRegionDevelopment {
    pub name: String,
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<RegionDevelopment>,
}

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ContinentDevelopment {
    pub name: String,
    pub value: f32,
    pub tax: f32,
    pub production: f32,
    pub manpower: f32,
    pub children: Vec<SuperRegionDevelopment>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct RootTree {
    pub name: &'static str,
    pub children: Vec<ContinentDevelopment>,
    pub world_tax: f32,
    pub world_production: f32,
    pub world_manpower: f32,
    pub filtered_tax: f32,
    pub filtered_production: f32,
    pub filtered_manpower: f32,
    pub uncolonized_tax: f32,
    pub uncolonized_production: f32,
    pub uncolonized_manpower: f32,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryDevEffiency {
    pub country: LocalizedTag,
    pub mana: CountryManaUsage,
    pub dev_breakdown: Vec<CountryDevMana>,
    pub provinces_improved: usize,
    pub dev_clicks: usize,
    pub dev_mana: i32,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryManaExpenditure {
    pub country: LocalizedTag,
    pub color: String,
    pub mana: CountryManaUsage,
}

// start of country details model

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryDetails {
    pub id: usize,
    pub tag: CountryTag,
    pub name: String,
    pub base_tax: f32,
    pub development: f32,
    pub raw_development: f32,
    pub prestige: f32,
    pub stability: f32,
    pub treasury: f32,
    pub inflation: f32,
    pub corruption: f32,
    /// A fraction, as the save stores it: 1.0 is 100% overextension.
    pub overextension: f32,
    pub innovativeness: f32,
    pub religion: String,
    pub primary_culture: String,
    pub adm_mana: i32,
    pub dip_mana: i32,
    pub mil_mana: i32,
    pub technology: CountryTechnology,
    pub ruler: CountryMonarch,
    pub loans: usize,
    pub debt: i32,
    pub income: CountryIncomeLedger,
    pub expenses: CountryExpenseLedger,
    pub ytd_income: CountryIncomeLedger,
    pub ytd_expenses: CountryExpenseLedger,
    pub last_year_income: CountryIncomeLedger,
    pub last_year_expenses: CountryExpenseLedger,
    pub total_expenses: CountryExpenseLedger,
    pub building_count: HashMap<String, i32>,
    pub ideas: Vec<(String, i32)>,
    pub num_cities: i32,
    pub inheritance: Inheritance,
    pub diplomacy: Vec<DiplomacyEntry>,
    pub armed_forces: CountryArmedForces,
    pub land_morale: StatSummary,
    pub discipline: StatSummary,
    pub military_tactics: StatSummary,
    pub infantry_combat_ability: StatSummary,
    pub cavalry_combat_ability: StatSummary,
    pub artillery_combat_ability: StatSummary,
    pub land_force_limit: StatSummary,
    pub manpower: f32,
    pub max_manpower: f32,
    pub professionalism: f32,
    pub army_tradition: f32,
    pub navy_tradition: f32,
    pub power_projection: f32,
    pub religious_unity: f32,
    pub mercantilism: f32,
    pub absolutism: f32,
    pub splendor: f32,
    pub merchants: usize,
    pub diplomats: usize,
    pub colonists: usize,
    pub missionaries: usize,
    pub government_strength: GovernmentStrength,
    pub national_focus: NationalFocus,
    pub active_wars: Vec<CountryActiveWar>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryMana {
    pub mana_usage: CountryManaUsage,
    pub development: Vec<CountryDevMana>,
    pub provinces_developed: usize,
    pub generals: usize,
    pub conquistadors: usize,
    pub admirals: usize,
    pub explorers: usize,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryDevMana {
    pub country: LocalizedTag,
    pub sum: usize,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind")]
pub enum GovernmentStrength {
    Legitimacy { value: f32 },
    Republic { value: f32 },
    Meritocracy { value: f32 },
    Devotion { value: f32 },
    Horde { value: f32 },
    Native,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryMonarch {
    pub name: String,
    pub ascended: Eu4Date,
    pub age: i32,
    pub culture: String,
    pub religion: String,
    pub personalities: Vec<LocalizedObj>,
    pub adm: u16,
    pub dip: u16,
    pub mil: u16,
    pub regency: Option<RulerRegency>,
}

/// How a ruler rules in the place of a monarch
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RulerRegency {
    /// A regency council or a regent. A council is named "(Regency Council)",
    /// or has no name when it comes from the history files of 1.31 and later.
    /// An estate's regent names the estate, like `nobles`.
    Regent { estate: Option<String> },

    /// The consort of the late monarch
    Consort,
}

#[derive(Debug, Serialize, Default)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LandUnitStrength {
    pub count: usize,
    pub strength: f32,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct RunningMonarch {
    pub name: String,
    pub country: LocalizedTag,
    pub start: String,
    pub end: Option<String>,
    pub personalities: Vec<LocalizedObj>,
    pub failed_heirs: Vec<FailedHeir>,
    pub reign: i32,
    pub adm: u16,
    pub dip: u16,
    pub mil: u16,
    pub avg_adm: f64,
    pub avg_dip: f64,
    pub avg_mil: f64,
    pub avg_dur_adm: f64,
    pub avg_dur_dip: f64,
    pub avg_dur_mil: f64,
    pub regency: Option<RulerRegency>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct FailedHeir {
    pub name: String,
    pub country: LocalizedTag,
    pub birth: String,
    pub personalities: Vec<LocalizedObj>,
    pub adm: u16,
    pub dip: u16,
    pub mil: u16,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryAdvisors {
    pub radical_reforms: Option<Eu4Date>,
    pub great_advisors: Vec<GreatAdvisor>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct GreatAdvisor {
    pub occupation: LocalizedObj,
    pub trigger_date: Option<Eu4Date>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryReligions {
    pub allowed_conversions: Vec<LocalizedObj>,
    pub religions: Vec<CountryReligion>,
    pub rebel: Option<RebelReligion>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct RebelReligion {
    pub religion: CountryReligion,
    pub until_plurality: f32,
    pub more_popular: Vec<CountryReligion>,
}

#[derive(Debug, Serialize, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryReligion {
    pub index: Option<usize>,
    pub id: String,
    pub name: String,
    pub color: String,
    pub provinces: usize,
    pub exploitable: usize,
    pub provinces_percent: f64,
    pub development: f32,
    pub development_percent: f64,
    pub negotiate_convert_on_dominant_religion: Option<bool>,
    pub force_convert_on_break: Option<bool>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum CultureTolerance {
    Primary,
    Accepted,
    None,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryCulture {
    pub id: String,
    pub name: String,
    pub group: Option<String>,
    pub tolerance: CultureTolerance,

    pub provinces: usize,
    pub provinces_percent: f64,
    pub development: f32,
    pub development_percent: f64,

    pub stated_provs: usize,
    pub stated_provs_percent: f64,
    pub stated_provs_development: f32,
    pub stated_provs_development_percent: f64,

    pub conversions: usize,
    pub conversions_development: f32,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct MonarchStats {
    pub adm: u16,
    pub dip: u16,
    pub mil: u16,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryLeader {
    pub id: u32,
    pub name: String,
    pub fire: u16,
    pub shock: u16,
    pub maneuver: u16,
    pub siege: u16,
    pub kind: LeaderKind,
    pub active: bool,
    pub activation: Option<Eu4Date>,
    pub personality: Option<LocalizedObj>,
    pub monarch_stats: Option<MonarchStats>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct DiplomacyEntry {
    pub first: LocalizedTag,
    pub second: LocalizedTag,
    pub start_date: Option<Eu4Date>,
    pub data: DiplomacyKind,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind")]
pub enum DiplomacyKind {
    Dependency {
        subject_type: String,
    },
    JuniorPartner {
        pu_inheritance_value: u8,
    },
    Alliance,
    RoyalMarriage,
    Warning,
    TransferTrade,
    SteerTrade,
    Reparations {
        end_date: Option<Eu4Date>,
    },
    Subsidy {
        amount: f32,
        duration: u16,
        total: Option<f32>,
    },
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProgressDate {
    pub progress: f32,
    pub date: Eu4Date,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryStateDetails {
    pub state: LocalizedObj,
    pub capital_state: bool,
    pub provinces: Vec<ProvinceGc>,
    pub total_dev: f32,
    pub total_gc: f32,
    pub total_gc_if_centralized: f32,
    pub centralizing: Option<ProgressDate>,
    pub centralized: i32,
    pub prosperity: f32,
    pub prosperity_mode: Option<bool>,
    pub state_house: bool,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceGc {
    pub name: String,
    pub gc: f32,
    pub gc_if_centralized: f32,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Estate<'a> {
    pub kind: &'a str,
    pub loyalty: f32,
    pub territory: f32,
    pub completed_agendas: i32,
    pub privileges: Vec<(String, Eu4Date)>,
    pub influence_modifiers: Vec<InfluenceModifier>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct InfluenceModifier {
    pub value: f32,
    pub desc: String,
    pub date: Eu4Date,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum MapPayloadKind {
    Political,
    Religion,
    Development,
    Battles,
    Technology,
    Terrain,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MapPayload {
    pub kind: MapPayloadKind,
    pub tag_filter: TagFilter,
    pub paint_subject_in_overlord_hue: bool,
    pub date: Option<i32>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum TimelineKind {
    Political,
    Religion,
    Battles,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MapQuickTipPayload {
    #[serde(rename_all = "camelCase")]
    Political {
        owner: LocalizedTag,
        controller: LocalizedTag,
        province_id: ProvinceId,
        province_name: String,
    },

    #[serde(rename_all = "camelCase")]
    Religion {
        owner: LocalizedTag,
        controller: LocalizedTag,
        province_id: ProvinceId,
        province_name: String,
        religion_in_province: LocalizedObj,
        state_religion: LocalizedObj,
    },

    #[serde(rename_all = "camelCase")]
    Development {
        owner: LocalizedTag,
        controller: LocalizedTag,
        province_id: ProvinceId,
        province_name: String,
        base_tax: f32,
        base_production: f32,
        base_manpower: f32,
    },

    #[serde(rename_all = "camelCase")]
    Battles {
        province_id: ProvinceId,
        province_name: String,
        battles: usize,
        losses: i32,
    },

    #[serde(rename_all = "camelCase")]
    Technology {
        owner: LocalizedTag,
        controller: LocalizedTag,
        province_id: ProvinceId,
        province_name: String,
        adm_tech: u8,
        dip_tech: u8,
        mil_tech: u8,
    },
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryHistory {
    pub data: Vec<CountryHistoryYear>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryHistoryYear {
    pub year: i16,
    pub events: Vec<CountryHistoryEvent>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryHistoryEvent {
    pub date: Eu4Date,
    pub event: CountryHistoryEventKind,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CountryHistoryEventKind {
    Annexed,
    Appeared,
    Initial(LocalizedTag),
    TagSwitch(LocalizedTag),
    Capital { id: ProvinceId, name: String },
    AddAcceptedCulture(LocalizedObj),
    RemoveAcceptedCulture(LocalizedObj),
    PrimaryCulture(LocalizedObj),
    ChangeStateReligion(LocalizedObj),
    Flag { name: String },
    GreatAdvisor { occupation: LocalizedObj },
    Decision { decisions: Vec<DecisionCount> },
    Leader { leaders: Vec<CountryHistoryLeader> },
    Monarch(CountryHistoryMonarch),
    WarStart(WarStart),
    WarEnd(WarEnd),
    EnactedPolicy { name: String },
    Focus { focus: NationalFocus },
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryHistoryLeader {
    pub name: String,
    pub fire: u16,
    pub shock: u16,
    pub maneuver: u16,
    pub siege: u16,
    pub activation: Option<Eu4Date>,
    pub kind: LeaderKind,
    pub personality: Option<LocalizedObj>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct DecisionCount {
    pub decision: String,
    pub count: usize,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryHistoryMonarch {
    pub name: String,
    #[serde(rename = "type")]
    pub kind: MonarchKind,
    pub age: i32,
    pub culture: Option<LocalizedObj>,
    pub religion: Option<LocalizedObj>,
    pub personalities: Vec<LocalizedObj>,
    pub adm: u16,
    pub dip: u16,
    pub mil: u16,
    pub leader: Option<CountryHistoryLeader>,
    pub dynasty: Option<String>,
    pub regency: Option<RulerRegency>,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum MonarchKind {
    Monarch,
    Heir,
    Queen,
    Consort,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct WarStart {
    pub war: String,
    pub war_start: Eu4Date,
    /// Each side's leader, then its other members by participation
    pub attackers: Vec<LocalizedTag>,
    pub defenders: Vec<LocalizedTag>,
    pub is_war_leader: bool,
    pub is_attacking: bool,
    pub is_active: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct WarEnd {
    pub war: String,
    /// None while the war goes on
    pub war_end: Option<Eu4Date>,
    pub is_attacking: bool,
    /// How the war leaders' final peace went, as `WarInfo::outcome`
    pub outcome: Option<WarOutcome>,
    pub our_losses: [u32; 21],
    pub our_participation_percent: f64,
    pub province_gains: Vec<ProvinceConquer>,
    pub province_losses: Vec<ProvinceConquer>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct GreatPower {
    pub country: LocalizedTag,
    pub score: f32,
}

pub(crate) struct WarOverview<'a> {
    pub(crate) history: &'a WarHistory,
    pub(crate) name: &'a str,
    pub(crate) participants: &'a [eu4save::models::WarParticipant],
    pub(crate) original_attacker: CountryTag,
    pub(crate) original_defender: CountryTag,
    pub(crate) is_active: bool,
    pub(crate) outcome: Option<eu4save::models::WarOutcome>,
}

impl<'a> From<&'a PreviousWar> for WarOverview<'a> {
    fn from(value: &'a PreviousWar) -> Self {
        Self {
            history: &value.history,
            name: value.name.as_str(),
            participants: value.participants.as_slice(),
            original_attacker: value.original_attacker,
            original_defender: value.original_defender,
            is_active: false,
            outcome: value.outcome,
        }
    }
}

impl<'a> From<&'a ActiveWar> for WarOverview<'a> {
    fn from(value: &'a ActiveWar) -> Self {
        Self {
            history: &value.history,
            name: value.name.as_str(),
            participants: value.participants.as_slice(),
            original_attacker: value.original_attacker,
            original_defender: value.original_defender,
            is_active: true,
            outcome: value.outcome,
        }
    }
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct ProvinceConquer {
    pub province_id: ProvinceId,
    pub name: String,
    pub from: LocalizedTag,
    pub to: LocalizedTag,
    pub development: f32,
}

/// The land that a country held since the start
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryLand {
    pub start: Eu4Date,
    pub held_at_start: Vec<ProvinceId>,
    /// In order, so that land taken and passed on in a day is gained first
    pub changes: Vec<LandChange>,
    /// Every province that the country ever held
    pub provinces: Vec<LandProvince>,
}

/// Provinces that a country gained from, or lost to, another on one day
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandChange {
    pub date: Eu4Date,
    pub how: LandHow,
    /// The former owner of a gain or the taker of a loss, by its present
    /// tag, or none for land that nobody owned
    pub other: Option<LocalizedTag>,
    /// The war whose peace moved the land. For a loss to a country that was
    /// no enemy, it is a war that the country ended that day.
    pub war: Option<String>,
    pub provinces: Vec<ProvinceId>,
}

/// How a country gained land, then how it lost land
#[derive(Debug, Serialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub enum LandHow {
    /// The two were enemies in a war that ended between them that day
    TakenInWar,
    /// The former owner's last land, outside a war between the two, as when a
    /// subject is integrated or a country inherited
    Integrated,
    /// Land that the country had handed over, from the integrated country
    Returned,
    /// Nobody owned it
    Settled,
    /// The former owner kept other land
    Received,
    /// The country itself appeared that day
    Founding,

    /// The two were enemies in a war that ended between them that day
    LostInWar,
    /// A subject has it now, or it returned with the taker's integration
    HandedOver,
    /// The taker appeared that day, as a released or a rebel country does
    NewCountry,
    /// To a country that existed
    GivenAway,
    /// The country itself ended that day, outside a war with the taker
    Annexed,
    /// To nobody, as when a colony fails
    Abandoned,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandProvince {
    pub id: ProvinceId,
    pub name: String,
    pub area: Option<ProvinceGroup>,
    pub start_development: f32,
    /// In the save, whoever owns it
    pub development: f32,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct InstitutionCost {
    pub province_id: ProvinceId,
    pub name: String,
    pub mana_cost: i32,
    pub current_expand_infrastructure: i32,
    pub additional_expand_infrastructure: i32,
    pub exploit_at: Option<i32>,
    pub current_dev: i32,
    pub final_dev: i32,
    pub current_institution_progress: f32,
    /// How to get the Encourage Development edict, when the mana cost counts
    /// on it
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub edict: Option<EdictChange>,
    /// The cost to develop the province by one, the total of its breakdown
    pub total: i32,
    /// The least and greatest cost, when uncertain modifiers change it
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub range: Option<(i32, i32)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum EdictChange {
    Enact,
    Swap,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct CountryInstitution {
    pub institutions_available: i32,
    pub institutions_embraced: i32,
    /// Whether states can have the Encourage Development edict
    pub edict_available: bool,
    /// What makes up the cost to expand infrastructure, unless the game data
    /// has no modifiers: without, there are no costs
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub expand_infrastructure_cost: Option<StatBreakdown>,
    pub dev_push: Vec<InstitutionCost>,
}

/// A stat of a country that has a breakdown
#[derive(Debug, Clone, Copy, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum CountryStat {
    LandMorale,
    Discipline,
    MilitaryTactics,
    InfantryCombatAbility,
    CavalryCombatAbility,
    ArtilleryCombatAbility,
    LandForceLimit,
}

/// What a stat adds up to, without its breakdown
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatSummary {
    /// The value without the uncertain lines
    pub total: f64,
    /// The least and greatest value, when uncertain lines change the value
    /// as displayed
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub range: Option<(f64, f64)>,
}

/// A stat with the lines that make it up, like the tooltip of the game
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatBreakdown {
    pub stat: String,
    pub subject: String,
    pub better: StatBetter,
    pub digits: u8,
    /// Whether the total, base, range, and cap are percentages, like
    /// discipline. Lines and sums stay fractions.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub percent: bool,
    /// The value without the uncertain lines
    pub total: f64,
    /// The least and greatest value, when uncertain lines change the value
    /// as displayed
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub range: Option<(f64, f64)>,
    /// The cap of the total, when it binds
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cap: Option<StatCap>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub base: Option<StatBaseValue>,
    pub groups: Vec<StatGroup>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum StatBetter {
    Lower,
    Higher,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatBaseValue {
    pub label: String,
    pub value: f64,
}

/// What a group does to the running value with its sum
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum StatOp {
    /// Multiply by `1 + sum`
    Mul,
    /// Add to the value, like envoys or military tactics
    Count,
}

/// Lines that add up to one term of a stat
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatGroup {
    pub label: String,
    pub op: StatOp,
    /// The sum of the certain lines, capped
    pub sum: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub factor: Option<f64>,
    /// The cap of the sum, when it binds
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub cap: Option<StatCap>,
    /// The sums that uncertain lines allow
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub bounds: Option<StatBounds>,
    /// The certain lines from the greatest, then the uncertain ones
    pub lines: Vec<StatLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatCap {
    pub limit: f64,
    pub uncapped: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatBounds {
    /// With every uncertain line that decreases the sum
    pub lo: StatBound,
    /// With every uncertain line that increases the sum
    pub hi: StatBound,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatBound {
    pub sum: f64,
    pub uncapped: f64,
    pub capped: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct StatLine {
    pub name: String,
    pub value: f64,
    /// Whether the line depends on what the save does not tell
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub uncertain: bool,
    /// What gives the line, when its name does not say so
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub kind: Option<StatLineKind>,
    /// The type of the subject that gives the line, like "vassal"
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub subject_type: Option<String>,
    /// When the line ends
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub until: Option<Eu4Date>,
    /// Set when the user added the line
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "tsify", tsify(optional))]
    pub user: Option<StatAdjustment>,
}

/// What gives a modifier
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "kebab-case")]
pub enum StatLineKind {
    Advisor,
    AgeAbility,
    Building,
    CenterOfTrade,
    Decree,
    Disaster,
    Edict,
    GoldenBull,
    GovernmentPower,
    HolyOrder,
    Idea,
    ImperialReform,
    Institution,
    Isolationism,
    Monument,
    Policy,
    Privilege,
    Reform,
    Religion,
    School,
    TradeCompany,
    TradeGood,
}

/// What a user's correction applies to
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "lowercase")]
pub enum StatAdjustment {
    Country,
    Province,
}
