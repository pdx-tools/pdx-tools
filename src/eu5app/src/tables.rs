//! The save as a few columnar tables, for a browser that scopes, sums and
//! sorts by itself.
//!
//! A column has one value per row of its table, unless its doc says what else
//! it is by. A *row* in a column of another table is an index into this one,
//! and it stays the same for as long as the save is open. [`NONE`], or
//! [`u16::MAX`] and [`u8::MAX`] in the narrow columns, is a row that is not
//! there.
//!
//! All figures are of the save date, whatever date the map shows.
//!
//! A *day* is the number of days since 1 January of year 0 in years of 365 days,
//! as `dayNumber` in `date.ts` counts them.

use eu5save::models::EstateKind;
use serde::{Deserialize, Serialize};

use crate::color::Srgb;
use crate::entity_profile::{CountryRef, DiplomacySubjectType, MarketRef};
use crate::presentation::GoodRef;

/// The row of something that is not there, such as the owner of unowned land.
pub const NONE: u32 = u32::MAX;

/// A former owner that the save has no record of, as for most of those that are
/// gone in a save before 1.4. `tables/types.ts` has the same value.
pub const UNKNOWN: u32 = NONE - 1;

/// The estates that pay taxes, in the order of [`CountryTable::estate_tax`]. The
/// crown pays none. `tables/types.ts` has their names in the same order.
pub const ESTATES: [EstateKind; 7] = [
    EstateKind::Nobles,
    EstateKind::Clergy,
    EstateKind::Burghers,
    EstateKind::Peasants,
    EstateKind::Dhimmi,
    EstateKind::Tribes,
    EstateKind::Cossacks,
];

/// Every country that another table refers to. Many own no land.
///
/// The save keeps the last figures of a country that is gone. Here they are 0
/// for one that is not [`alive`](Self::alive), so that a sum or a rank over all
/// rows is right.
#[derive(Debug, Clone, Default)]
pub struct CountryTable {
    pub refs: Vec<CountryRef>,
    /// Former owners of land that are gone, and of which the save has no more than
    /// this. Their rows go on after those of `refs`, and no other column has them.
    pub former: Vec<FormerCountry>,
    /// The country's id in the save. It is the same in every save of a campaign,
    /// but for a country whose rebels win a civil war: the game then swaps the ids
    /// of the two sides.
    pub id: Vec<u32>,
    /// Ducats of last month.
    pub income: Vec<f64>,
    pub expense: Vec<f64>,
    pub tax_income: Vec<f64>,
    /// The part of `tax_income` that each estate paid: a value for each of
    /// [`ESTATES`], country by country. Empty for a save of 1.0, which does not
    /// record it.
    pub estate_tax: Vec<f32>,
    /// Recorded from 1.4, 0 before.
    pub tariff_income: Vec<f64>,
    /// Negative where trade costs more than it brings in. `income` has it only
    /// where it is positive.
    pub trade_balance: Vec<f64>,
    /// False for a save with no trade balance at all, as some of 1.3 are. The
    /// income from trade is then a part of `income` that has no name.
    pub trade_recorded: bool,
    /// Ducats in the treasury.
    pub gold: Vec<f64>,
    /// 0 for every country when they are not recorded.
    pub great_power_points: Vec<f64>,
    /// False for a save of 1.2, which has the ranks alone.
    pub great_power_points_recorded: bool,
    /// 1 is the first. 0 for a country without points, which the save numbers
    /// after all others. When no points are recorded, every country has its rank.
    pub great_power_rank: Vec<u32>,
    /// The person who plays the country, "" for none. When several people did,
    /// the one with the most entries in the save.
    pub player: Vec<String>,
    /// The most men that the manpower pool can hold.
    pub max_manpower: Vec<f64>,
    /// Men now in the standing regiments: no levies and no hired companies. A
    /// regiment on loan counts for its owner.
    pub regulars: Vec<f64>,
    /// Row of [`PopTable::religions`].
    pub state_religion: Vec<u32>,
    /// Location row.
    pub capital: Vec<u32>,
    /// Country row of the direct overlord.
    pub overlord: Vec<u32>,
    /// 1 for the rebels of a civil war. The game gives them a flag of their own.
    pub rebel: Vec<u8>,
    /// 1 for a country that is not gone: it owns a location or a building, or it is
    /// a tribe whose people live on land without an owner.
    pub alive: Vec<u8>,
}

/// A country that is gone, as it was at its end.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct FormerCountry {
    pub name: String,
    /// As [`CountryRef::flag`].
    pub flag: String,
    pub color_hex: Srgb,
}

/// Every location with an owner or people, in the order of the save.
#[derive(Debug, Clone, Default)]
pub struct LocationTable {
    /// The index that the map and the selection know the location by.
    pub location: Vec<u32>,
    pub names: Vec<String>,
    /// Country row.
    pub owner: Vec<u32>,
    /// Market row.
    pub market: Vec<u32>,
    /// Row of `provinces`. Land of several owners can be in one province.
    pub province: Vec<u32>,
    /// The names of the provinces, by province.
    pub provinces: Vec<String>,
    /// 0 rural settlement, 1 town, 2 city, 3 megalopolis. `tables/types.ts` has
    /// their names in the same order.
    pub rank: Vec<u8>,
    /// Good row of the raw material.
    pub raw_material: Vec<u32>,
    pub people: Vec<u32>,
    /// People with work, on the raw material or in buildings. NaN where the save
    /// leaves out who works, and so is the next column.
    pub working: Vec<f32>,
    /// Peasants without work, whom new jobs in the location can employ.
    pub free_peasants: Vec<f32>,
    /// 0 to 1.
    pub control: Vec<f32>,
    pub development: Vec<f32>,
    /// The tax base in ducats, after control.
    pub tax: Vec<f32>,
    /// The tax base in ducats at full control.
    pub possible_tax: Vec<f32>,
    /// 0 to 1.
    pub market_access: Vec<f32>,
    /// 0 to 100.
    pub proximity: Vec<f32>,
    pub rgo_level: Vec<f32>,
    /// People gained in a year by births less deaths, at last month's rate.
    pub natural: Vec<f32>,
    /// Country row of the owner before this one, which can be in
    /// [`CountryTable::former`] or [`UNKNOWN`]. [`NONE`] is land that had no other
    /// owner.
    pub previous_owner: Vec<u32>,
    /// The day on which the owner took the land. [`NONE`] where it is not recorded.
    pub owner_since: Vec<u32>,
}

/// Why the number of people changed last month, by location row. Below 0 for a
/// loss. The natural change is a twelfth of [`LocationTable::natural`].
#[derive(Debug, Clone, Default)]
pub struct PopulationChangeTable {
    /// People who came less those who left.
    pub migration: Vec<f32>,
    /// Those who died as soldiers.
    pub casualties: Vec<f32>,
    /// Men who came back from levy duty less those who left for it.
    pub levies: Vec<f32>,
    pub disease: Vec<f32>,
    /// Slaves brought in less those taken away.
    pub slavery: Vec<f32>,
    /// All other causes, such as men who left to be mercenaries. Most are people who change their type, culture or
    /// religion, which leaves the number of people as it is.
    pub other: Vec<f32>,
}

/// A religion as a panel names it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ReligionRef {
    pub key: String,
    pub name: String,
    pub color_hex: Srgb,
}

/// Every pop with people on the land of [`LocationTable`]. Those of a location
/// add up to [`LocationTable::people`].
#[derive(Debug, Clone, Default)]
pub struct PopTable {
    /// Location row.
    pub location: Vec<u32>,
    /// Index into [`crate::population::POP_TYPES`].
    pub kind: Vec<u8>,
    /// Row of `religions`.
    pub religion: Vec<u16>,
    /// Row of `cultures`.
    pub culture: Vec<u16>,
    pub people: Vec<u32>,
    /// Percent.
    pub literacy: Vec<f32>,
    /// By religion: the state religions first, then the others that people follow.
    pub religions: Vec<ReligionRef>,
    /// The names of the cultures, by culture.
    pub cultures: Vec<String>,
}

/// Every building on owned land. Its owner is not always the land's.
#[derive(Debug, Clone, Default)]
pub struct BuildingTable {
    /// Row of `kinds`.
    pub kind: Vec<u16>,
    /// Location row.
    pub location: Vec<u32>,
    /// Country row of the building's owner. [`NONE`] for the rare building
    /// whose owner is not in the save.
    pub owner: Vec<u32>,
    /// 0 while its first level is under construction.
    pub levels: Vec<f32>,
    /// People who work there.
    pub workers: Vec<f32>,
    /// The raw keys of the kinds, by kind.
    pub kind_keys: Vec<String>,
    /// The names of the kinds, by kind.
    pub kinds: Vec<String>,
}

/// The goods, the markets, and what each market has of each good. Amounts are
/// units a month.
#[derive(Debug, Clone, Default)]
pub struct TradeTable {
    /// The good rows of every table.
    pub goods: Vec<GoodRef>,
    /// The price in ducats that the game files give each good, by good.
    pub base_price: Vec<f64>,
    /// What the world's buyers paid for a unit last month on average, in ducats, by
    /// good. 0 where nobody bought it.
    pub average_paid: Vec<f64>,
    /// The market rows of every table.
    pub markets: Vec<MarketRef>,
    /// The save's id of each market's center, by market. It is the same in every
    /// save of a campaign, unlike the market's.
    pub center_id: Vec<u32>,
    /// Location row of each market's center, by market.
    pub center: Vec<u32>,

    /// Market row. This column and the next name the cell that the columns
    /// down to `surplus` are of.
    pub market: Vec<u32>,
    /// Good row.
    pub good: Vec<u32>,
    /// Ducats a unit. 0 where the save has no price.
    pub price: Vec<f32>,
    /// The color of the price on the map of the good's prices, as 0xRRGGBB. 0 where the
    /// good has no average.
    pub price_color: Vec<u32>,
    pub supply: Vec<f32>,
    /// 0 for the few cells that the save has below it.
    pub demand: Vec<f32>,
    /// The part of the demand that was met.
    pub taken: Vec<f32>,
    pub stockpile: Vec<f32>,
    /// What locations and buildings in the market made.
    pub made: Vec<f32>,
    /// `made` by source: raw materials, buildings, and the base production of
    /// unemployed peasants. All 0 unless `sources_recorded`.
    pub made_rgo: Vec<f32>,
    pub made_buildings: Vec<f32>,
    pub made_base: Vec<f32>,
    /// Units that traders took to other markets.
    pub exported: Vec<f32>,
    /// Units that traders brought from other markets.
    pub imported: Vec<f32>,
    /// Units asked for and not taken, by all but traders and construction:
    /// those two ask for more than they need.
    pub short: Vec<f32>,
    /// Units asked for by the same.
    pub asked: Vec<f32>,
    /// `asked` beyond `made`, and the other way around: before trade, so a market that
    /// sold its surplus can still be short.
    pub deficit: Vec<f32>,
    pub surplus: Vec<f32>,
    /// The save has production by source. Patches from 1.3 do.
    pub sources_recorded: bool,

    /// Market row. This column and the next three have one value per country
    /// that trades in a market.
    pub merchant_market: Vec<u32>,
    /// Country row.
    pub merchant_country: Vec<u32>,
    pub merchant_power: Vec<f32>,
    pub merchant_capacity: Vec<f32>,
}

/// Every trade of a country that moved goods last month. A country can have
/// several of one good between the same two markets.
///
/// The goods that burghers move on their own are not here, for the save has no
/// partner for them, so the flows of a market are less than
/// [`TradeTable::exported`] and [`TradeTable::imported`].
#[derive(Debug, Clone, Default)]
pub struct FlowTable {
    /// Market row. The goods are bought at its price.
    pub from: Vec<u32>,
    /// Market row.
    pub to: Vec<u32>,
    /// Good row.
    pub good: Vec<u32>,
    /// Country row of the trader. [`NONE`] where the save does not have it.
    pub country: Vec<u32>,
    pub units: Vec<f32>,
}

/// The goods that each country made last month, wherever its buildings stand,
/// by country row. Empty unless `recorded`.
#[derive(Debug, Clone, Default)]
pub struct CountryGoodsTable {
    /// Country row.
    pub country: Vec<u32>,
    /// Good row.
    pub good: Vec<u32>,
    /// Units from the raw materials of its land.
    pub rgo: Vec<f32>,
    /// Units from its buildings.
    pub buildings: Vec<f32>,
    /// Units from its unemployed peasants. An estimate: the save has this only
    /// by market, and each owner gets the share of its peasants.
    pub base: Vec<f32>,
    /// The save has goods by country. Patches from 1.3 do.
    pub recorded: bool,
}

/// The yearly record that the save keeps of each country and of the world.
#[derive(Debug, Clone, Default)]
pub struct RecordTable {
    /// The samples of country row `i` are `offsets[i]..offsets[i + 1]`, one a
    /// year, oldest first. A country that is gone has none where the save does not
    /// date them.
    pub offsets: Vec<u32>,
    /// The year of the last sample of each country row. An older save does not
    /// write it, and it is then the year of the save.
    pub last_year: Vec<i16>,
    pub people: Vec<f32>,
    /// Ducats.
    pub tax_base: Vec<f32>,
    /// The year of the last sample of `world_people`.
    pub world_last_year: i16,
    /// One sample a year, oldest first. Empty in a save without this record.
    pub world_people: Vec<f64>,
}

/// Who took which land when, by location, oldest first. Land whose first entry is
/// after the start of the timeline had no owner until then. Empty for a save that
/// does not date its owners, as before 1.4.
#[derive(Debug, Clone, Default)]
pub struct OwnershipTable {
    /// Location row.
    pub location: Vec<u32>,
    /// The day on which the owner took the land. For who had it at the start of the
    /// timeline, it is that start: of the campaign, or of its update when it began
    /// before 1.4. [`NONE`] in the last entry of a location that has another owner
    /// today than its history ends with, where the save does not date that change.
    pub day: Vec<u32>,
    /// 0 for an owner that the history lacks. It took the land at an unknown time up
    /// to `day`, which is when the next owner took it.
    pub day_known: Vec<u8>,
    /// Country row of the owner from that day on, which can be in
    /// [`CountryTable::former`] or [`UNKNOWN`]. A country that came back under a
    /// new id, or got one in a civil war, has the row that it has today. [`NONE`]
    /// is land without an owner.
    pub owner: Vec<u32>,
}

/// How the land of a country came and went, as [`OwnershipTable`] has it. Land of a
/// present subject that the country once had is still the country's: the save has no
/// subjects of the past. Whoever had land for a day at most never did.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandTable {
    /// [`Paint::Land`](crate::view::Paint::Land) can show this country: it had land,
    /// and every change has a day.
    pub can_show: bool,
    /// Every day on which land changed hands, oldest first, then the day [`NONE`]
    pub days: Vec<LandDay>,
    /// How many locations the country had itself, each year from the start of the record
    /// and on the last day. `None` where a location came or went at an unknown time.
    pub counts: Option<Vec<LandCount>>,
    /// The locations that it has today and did not have [`RECENT_YEARS`] ago, by row.
    /// `None` where the save leaves a day out.
    pub recent: Option<Vec<u32>>,
}

/// `country/LocationsTab.tsx` has the same number for its words.
pub const RECENT_YEARS: i32 = 10;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandDay {
    pub day: u32,
    /// Location rows
    pub locations: Vec<u32>,
    pub gained: u32,
    pub lost: u32,
    /// How many locations changed hands with each other country, the most first: by
    /// country row, which can be as in [`OwnershipTable::owner`]
    pub others: Vec<(u32, u32)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandCount {
    pub day: u32,
    pub locations: u32,
}

/// What the selection covers.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum ScopeKind {
    /// Nothing is selected.
    #[default]
    World,
    /// The players and nothing else
    Players,
    /// Whole countries only
    Countries,
    /// Whole markets only
    Markets,
    /// Any other land.
    Locations,
}

/// The values of [`Scope::part_kind`]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum PartKind {
    World,
    Players,
    Country,
    Market,
    Location,
}

/// The selection as rows.
#[derive(Debug, Clone, Default)]
pub struct Scope {
    pub kind: ScopeKind,
    /// Country rows. Only countries that are in the scope as a whole, so that
    /// the figures of a country fit the land. Empty for the world.
    pub countries: Vec<u32>,
    /// 1 for each location row in the scope, otherwise 0. It is the land that the
    /// selection has in the save, whatever date the map shows.
    pub mask: Vec<u8>,
    /// The parts of the filter in the order they were asked for, each a
    /// [`PartKind`]
    pub part_kind: Vec<u8>,
    /// The country id, the market id or the location index of each part.
    /// [`NONE`] for the world and the players.
    pub part_id: Vec<u32>,
    /// The row of each part in the table of its kind, for a country as in
    /// [`OwnershipTable::owner`]. [`NONE`] for land without a row, and for the
    /// world and the players.
    pub part_row: Vec<u32>,
    /// 1 for each part that the filter leaves out
    pub part_excluded: Vec<u8>,
}

/// What only the page of one country shows.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryDetail {
    pub stability: f64,
    pub prestige: f64,
    /// Of the army: regular ones, levies and the mercenaries that it hired. A
    /// regiment or ship on loan counts for its owner.
    pub regiments: u32,
    /// Men in the regiments.
    pub men: f64,
    pub ships: u32,
    /// `None` in a regency, but for one that governs while the ruler is away. A
    /// country that is gone has none of the three.
    pub ruler: Option<Person>,
    pub heir: Option<Person>,
    /// Who governs in a regency.
    pub regent: Option<Person>,
    /// What the country paid last month by kind, the most first. `None` for a
    /// save before 1.4, for a country that is gone, and for the few without a
    /// record.
    ///
    /// They do not add up to [`CountryTable::expense`]: that has costs without a
    /// kind, such as interest, and it is less than the kinds in some countries.
    pub expenses: Option<Vec<Expense>>,
    /// Ducats that other countries owe.
    pub lent: f64,
    /// Ducats that the country owes, also to its estates and to banks.
    pub borrowed: f64,
    /// Income in ducats of each of the last months, ten years at most, oldest
    /// first. The save calls it `monthly_gold`. Empty for a country that is gone.
    pub monthly_income: Vec<f64>,
    /// Income less expenses in ducats of each month. It ends with the same month
    /// as `monthly_income`, and can start a month or two before it. Empty for a
    /// country that is gone.
    pub monthly_balance: Vec<f64>,
    pub subjects: Vec<Subject>,
    /// With countries that are not gone. Who is a subject or the
    /// overlord is in `subjects` and [`CountryTable::overlord`] alone.
    pub relations: Vec<Relation>,
    /// Country rows of those that this one chose as its rivals.
    pub rivals: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub name: String,
    /// In whole years.
    pub age: i32,
    /// The day on which the reign or the regency began. `None` for an heir.
    pub since: Option<u32>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum ExpenseKind {
    Court,
    /// Regiments, without mercenaries.
    Army,
    Navy,
    Forts,
    Culture,
    Diplomacy,
    Food,
    Colonies,
    Exploration,
    Buildings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Expense {
    pub kind: ExpenseKind,
    pub ducats: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum RelationKind {
    /// The other country leads the union that both are in.
    UnionLeader,
    /// The other country is in the same union, and does not lead it.
    Union,
    Alliance,
    /// One of the two guarantees the other. The save does not say which.
    Guarantee,
    RoyalMarriage,
}

/// Two countries can have several relations, but one of each kind.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    /// Country row.
    pub country: u32,
    pub kind: RelationKind,
    /// The day on which it began: the first of several marriages, and the day
    /// from which both were in the union.
    pub since: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    /// Country row.
    pub country: u32,
    pub subject_type: DiplomacySubjectType,
    /// Percent. `None` where the save has none.
    pub liberty_desire: Option<f64>,
    /// A day.
    pub since: Option<u32>,
    /// The day on which the overlord began to annex it. `None` while it does not.
    pub annexing_since: Option<u32>,
}

/// A war that goes on, or one that ended within the last year.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct War {
    pub name: String,
    /// A day.
    pub start: u32,
    /// A day. `None` while the war goes on.
    pub end: Option<u32>,
    /// The score at the end of the last quarter, -100 to 100. Above 0 the
    /// attackers are ahead. `None` for a score of 0, and for a war without a full
    /// quarter: the save does not tell them apart.
    pub score: Option<f64>,
    pub attacker: WarSide,
    pub defender: WarSide,
    pub battles: u32,
    /// The battle with the most men lost. A battle at sea only in a war without
    /// one on land, and none for a save of 1.0.
    pub largest_battle: Option<BattleRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WarSide {
    /// Country row of the country that started the war, or that was attacked.
    pub leader: Option<u32>,
    /// `None` for a save of 1.0. The men of the countries can add up to less: some
    /// no longer exist.
    pub losses: Option<Losses>,
    /// Without those that declined the call. The most men lost first.
    pub countries: Vec<WarCountry>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Losses {
    /// Men, by cause.
    pub battle: u32,
    pub attrition: u32,
    pub capture: u32,
    /// Lost by any cause.
    pub ships: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct WarCountry {
    /// Country row.
    pub country: u32,
    /// Men lost. `None` for a save of 1.0.
    pub men: Option<u32>,
    /// It left before the war ended.
    pub left: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct BattleRef {
    /// The name of the location or the sea zone.
    pub place: String,
    /// Its last day.
    pub day: u32,
    /// What each side lost, killed or sunk: ships at sea, otherwise men.
    pub at_sea: bool,
    pub attackers_lost: u32,
    pub defenders_lost: u32,
    /// The attackers of the war won it, who can have been attacked in the battle.
    pub attackers_won: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum HegemonKind {
    Economic,
    Naval,
    Military,
    Diplomatic,
    Cultural,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Hegemon {
    pub kind: HegemonKind,
    /// Country row.
    pub country: u32,
    /// A day. `None` for a save of 1.0.
    pub since: Option<u32>,
}

/// What only the page of one good in one market shows: units a month by who
/// brought, asked for or took them, the most first.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MarketGoodDetail {
    pub supplied: Vec<GoodBreakdownEntry>,
    pub demanded: Vec<GoodBreakdownEntry>,
    pub taken: Vec<GoodBreakdownEntry>,
    /// The price in ducats of each of the last months, ten years at most,
    /// oldest first.
    pub history: Vec<f64>,
}

/// What the buyers of some markets paid for a good on average, month by month.
///
/// The units bought last month weigh the prices of every month, so that only prices move
/// the average, and not where people buy. A market that opened within these years has no
/// earlier prices. Each month is therefore compared with the one before it over the markets
/// that have both, back from the last month. A new market so changes the average with its
/// prices from then on, and does not make it jump when it opens.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct PriceHistory {
    /// Good row.
    pub good: u32,
    /// Units bought last month.
    pub units: f64,
    /// Ducats a unit, ten years at most, oldest first. The last is that of the save, and
    /// the first that of the oldest market.
    pub price: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct GoodBreakdownEntry {
    /// The save's key, such as `Pops`.
    pub category: String,
    pub amount: f64,
}
