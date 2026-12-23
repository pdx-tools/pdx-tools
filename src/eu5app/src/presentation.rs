//! Presentation infrastructure for data crossing the WASM boundary.
//!
//! Workspace aggregation should stay close to save/domain data. Presentation
//! converts those workspace results into owned UI-facing DTOs, including
//! localization enrichment. At the boundary, values are resolved via
//! [`LocalizationContext`] into owned [`Localized`] leaves that pair a stable
//! identity key with a display name.

use eu5save::models::{
    CountryId, CountryIdx, CountryName, CountryNameObject, CultureId, GoodName, LocationIdx,
    MarketId, PopulationType, ReligionId, WarName,
};
use serde::{Deserialize, Serialize};

use crate::color::Srgb;
use crate::entity_profile::{
    ActiveProfileIdentity, CountryPopulationProfile, CountryProfile, LocationProfile, MarketProfile,
};
use crate::entity_profile::{
    CountriesData, CountryRef, CountrySearchEntry, EntityKind, LocationSearchEntry, LocationsData,
    MarketRef,
};
use crate::game_data::{GameData, Localization, script_name_key, tag_prefixed_stem};
use crate::hover::presentation::DisplayData as HoverDisplayData;
use crate::insights::buildings::presentation::BuildingLevelsInsightData;
use crate::insights::control::presentation::{ControlInsightData, PoliticalWorldScoreboard};
use crate::insights::development::presentation::DevelopmentInsightData;
use crate::insights::markets::presentation::{
    MarketInsightData, MarketProductionLocationSummary, ScopedGoodSummary,
};
use crate::insights::population::presentation::PopulationInsightData;
use crate::insights::population_growth::presentation::PopulationGrowthInsightData;
use crate::insights::production::ProductionGood;
use crate::insights::production::presentation::{
    GoodProductionData, ProductionGoodsData, ProductionInsightData,
};
use crate::insights::religion::presentation::ReligionInsightData;
use crate::insights::rgo::presentation::RgoInsightData;
use crate::insights::state_efficacy::presentation::StateEfficacyInsightData;
use crate::insights::tax::presentation::{UnrealizedTaxBaseInsightData, WealthInsightData};
use crate::overlay::OverlayBodyConfig;
use crate::selection::SelectionState;
use crate::session::Eu5Workspace;
use crate::session::workspace::MapColors;

mod present_dto;

pub(crate) use present_dto::present_dto;

#[derive(Debug)]
pub struct Eu5Presenter<'a, 'bump> {
    pub(crate) workspace: &'a Eu5Workspace<'bump>,
    pub(crate) ctx: LocalizationContext<'a, 'bump>,
}

impl<'a, 'bump> Eu5Presenter<'a, 'bump> {
    pub(crate) fn new(workspace: &'a Eu5Workspace<'bump>, localization: &'a Localization) -> Self {
        Self {
            workspace,
            ctx: LocalizationContext::new(
                localization,
                workspace.game_data(),
                workspace.gamestate(),
                workspace.map_colors(),
            ),
        }
    }

    pub fn calculate_market_insight(&self) -> MarketInsightData {
        self.workspace.calculate_market_insight().present(&self.ctx)
    }

    /// The good of a name, if the save's markets made it.
    pub fn production_good(&self, name: &str) -> Option<ProductionGood> {
        self.workspace.production_good(name)
    }

    pub fn calculate_good_production(&self, good: ProductionGood) -> GoodProductionData {
        self.workspace
            .calculate_good_production(good)
            .present(&self.ctx)
    }

    pub fn calculate_production_insight(&self) -> ProductionInsightData {
        self.workspace
            .calculate_production_insight()
            .present(&self.ctx)
    }

    pub fn calculate_country_production(&self, country_idx: CountryIdx) -> ProductionGoodsData {
        self.workspace
            .calculate_country_production(country_idx)
            .present(&self.ctx)
    }

    pub fn calculate_market_production(
        &self,
        market_id: eu5save::models::MarketId,
    ) -> Option<ProductionGoodsData> {
        self.workspace
            .calculate_market_production(market_id)
            .map(|data| data.present(&self.ctx))
    }

    pub fn calculate_development_insight(&self) -> DevelopmentInsightData {
        self.workspace
            .calculate_development_insight()
            .present(&self.ctx)
    }

    pub fn calculate_state_efficacy_insight(&self) -> StateEfficacyInsightData {
        self.workspace
            .calculate_state_efficacy_insight()
            .present(&self.ctx)
    }

    pub fn calculate_wealth_insight(&self) -> WealthInsightData {
        self.workspace.calculate_wealth_insight().present(&self.ctx)
    }

    pub fn calculate_unrealized_tax_base_insight(&self) -> UnrealizedTaxBaseInsightData {
        self.workspace
            .calculate_unrealized_tax_base_insight()
            .present(&self.ctx)
    }

    pub fn calculate_population_insight(&self) -> PopulationInsightData {
        self.workspace
            .calculate_population_insight()
            .present(&self.ctx)
    }

    pub fn calculate_population_growth_insight(&self) -> PopulationGrowthInsightData {
        self.workspace
            .calculate_population_growth_insight()
            .present(&self.ctx)
    }

    pub fn calculate_religion_insight(&self) -> ReligionInsightData {
        self.workspace
            .calculate_religion_insight()
            .present(&self.ctx)
    }

    pub fn calculate_building_levels_insight(&self) -> BuildingLevelsInsightData {
        self.workspace
            .calculate_building_levels_insight()
            .present(&self.ctx)
    }

    pub fn calculate_rgo_insight(&self) -> RgoInsightData {
        self.workspace.calculate_rgo_insight().present(&self.ctx)
    }

    pub fn calculate_control_insight(&self) -> ControlInsightData {
        self.workspace
            .calculate_control_insight()
            .present(&self.ctx)
    }

    /// The names to set on the map, those of the filter when there is one. A
    /// pick keeps all names, as the map keeps the colors around it.
    pub fn map_names(&self) -> crate::map_names::MapNames {
        let no_filter = SelectionState::default();
        let filter = self.workspace.selection_state().filter();
        self.workspace
            .map_names(filter.unwrap_or(&no_filter))
            .present(&self.ctx)
    }

    /// The names to set on a map that does not show the filter.
    pub fn unselected_map_names(&self) -> crate::map_names::MapNames {
        self.workspace
            .map_names(&SelectionState::default())
            .present(&self.ctx)
    }

    pub fn political_world_scoreboard(&self) -> PoliticalWorldScoreboard {
        self.workspace
            .calculate_political_world_scoreboard()
            .present(&self.ctx)
    }

    pub fn active_profile_identity(&self) -> Option<ActiveProfileIdentity> {
        self.workspace
            .active_profile_identity()
            .map(|r| r.present(&self.ctx))
    }

    pub fn country_profile(&self, country_idx: CountryIdx) -> Option<CountryProfile> {
        self.workspace
            .country_profile_for(country_idx)
            .map(|r| r.present(&self.ctx))
    }

    pub fn country_population_profile(
        &self,
        country_idx: CountryIdx,
    ) -> Option<CountryPopulationProfile> {
        self.workspace
            .country_population_profile_for(country_idx)
            .map(|r| r.present(&self.ctx))
    }

    pub fn market_profile(&self, market_id: MarketId) -> Option<MarketProfile> {
        self.workspace
            .market_profile_for(market_id)
            .map(|r| r.present(&self.ctx))
    }

    pub fn market_goods_profile(&self, market_id: MarketId) -> Vec<ScopedGoodSummary> {
        self.workspace
            .market_goods_profile(market_id)
            .present(&self.ctx)
    }

    pub fn market_locations_profile(
        &self,
        market_id: MarketId,
    ) -> Vec<MarketProductionLocationSummary> {
        self.workspace
            .market_locations_profile(market_id)
            .present(&self.ctx)
    }

    pub fn location_profile(&self, idx: LocationIdx) -> Option<LocationProfile> {
        self.workspace
            .location_profile_for(idx)
            .map(|r| r.present(&self.ctx))
    }

    pub fn hover_data(&self, location_idx: LocationIdx) -> HoverDisplayData {
        self.workspace.hover_data(location_idx).present(&self.ctx)
    }

    pub fn focused_location_display_name(&self) -> Option<String> {
        self.workspace
            .selection_state()
            .focused_location()
            .map(|idx| self.location_display_name(idx))
    }

    pub fn location_display_name(&self, idx: LocationIdx) -> String {
        idx.present(&self.ctx).name
    }

    /// The country or the market whose whole land is selected, or the followed
    /// country without land.
    pub fn scope_display_name(&self) -> Option<String> {
        let Some(anchor) = self.workspace.derived_entity_anchor() else {
            let country_idx = self.workspace.landless_followed_country()?;
            return Some(country_idx.present(&self.ctx).name);
        };
        match self.workspace.derived_entity_kind()? {
            EntityKind::Market => {
                let loc = self
                    .workspace
                    .gamestate()
                    .locations
                    .index(anchor)
                    .location();
                Some(loc.market?.present(&self.ctx).name)
            }
            EntityKind::Country => {
                let country_idx = self.workspace.scope_country(anchor)?;
                Some(country_idx.present(&self.ctx).name)
            }
        }
    }

    pub fn get_overlay_data(&self) -> OverlayBodyConfig {
        self.workspace.get_overlay_data().present(&self.ctx)
    }

    pub fn country_search_entries(&self) -> CountriesData {
        let gamestate = self.workspace.gamestate();
        let mut landed = gamestate.countries.create_index(false);
        for entry in gamestate.locations.iter() {
            let owner = entry.location().owner.real_id();
            if let Some(idx) = owner.and_then(|id| gamestate.countries.get(id.country_id())) {
                landed[idx] = true;
            }
        }
        let countries = gamestate
            .countries
            .iter()
            .filter_map(|entry| {
                entry.data()?;
                let country = entry.idx().present(&self.ctx);
                let tag = entry.tag().to_str().to_string();
                Some(CountrySearchEntry {
                    country,
                    id: entry.id().into(),
                    tag,
                    landed: landed[entry.idx()],
                })
            })
            .collect();
        CountriesData { countries }
    }

    /// The locations that a country owns on the date of the save.
    pub fn location_search_entries(&self) -> LocationsData {
        let gamestate = self.workspace.gamestate();
        let locations = gamestate
            .locations
            .iter()
            .filter(|entry| entry.location().owner.real_id().is_some())
            .map(|entry| LocationSearchEntry {
                location: entry.idx().present(&self.ctx),
            })
            .collect();
        LocationsData { locations }
    }
}

#[derive(Debug, Clone)]
pub(crate) struct CountryRefSource {
    pub country_idx: CountryIdx,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct MarketRefSource {
    pub market_id: MarketId,
}

impl Present for CountryRefSource {
    type Output = CountryRef;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let idx = self.country_idx;
        let entry = ctx.gamestate.countries.index(idx);
        let data = entry.data();
        let owner = entry.id().real_id();
        let color_hex = ctx.map_colors.country(idx);
        let anchor_location_idx = data
            .and_then(|data| {
                let owner = owner?;
                Some((data, owner))
            })
            .and_then(|(data, owner)| {
                data.capital
                    .and_then(|id| ctx.gamestate.locations.get(id))
                    .or_else(|| {
                        ctx.gamestate
                            .locations
                            .iter()
                            .find(|entry| entry.location().owner.real_id() == Some(owner))
                            .map(|entry| entry.idx())
                    })
            })
            .map(UiLocationIdx::from)
            .unwrap_or(UiLocationIdx(0));
        let is_player = owner
            .map(|owner| owner.country_id())
            .is_some_and(|country_id| {
                ctx.gamestate
                    .played_countries
                    .iter()
                    .any(|p| p.country == country_id)
            });
        CountryRef {
            country: idx.present(ctx),
            anchor_location_idx,
            tag: data
                .map(|_| entry.tag().to_str().to_string())
                .unwrap_or_else(|| "---".to_string()),
            flag: data.map(|data| match data.flag.as_ref() {
                Some(flag) => flag.to_str().to_string(),
                None => entry.tag().to_str().to_string(),
            }),
            color_hex,
            is_player,
        }
    }
}

impl Present for MarketRefSource {
    type Output = MarketRef;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let id = self.market_id;
        let market = ctx
            .gamestate
            .market_manager
            .get(id)
            .expect("market id should resolve to a saved market");
        let center_idx = ctx
            .gamestate
            .locations
            .get(market.center)
            .unwrap_or_default();
        MarketRef {
            market: id.present(ctx),
            anchor_location_idx: UiLocationIdx::from(center_idx),
            color_hex: ctx.map_colors.market(id),
        }
    }
}

/// Generic owned localized leaf. `key` is the stable identity (string key or UI id);
/// `name` is the resolved display name.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct Localized<K> {
    pub key: K,
    pub name: String,
}

impl<K> Localized<K> {
    pub fn new(key: K, name: String) -> Self {
        Self { key, name }
    }
}

macro_rules! ui_id {
    ($name:ident) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        #[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
        #[serde(transparent)]
        #[cfg_attr(feature = "tsify", tsify(type = "number"))]
        pub struct $name(pub u32);

        impl $name {
            pub fn value(self) -> u32 {
                self.0
            }
        }

        impl From<$name> for u32 {
            fn from(id: $name) -> Self {
                id.0
            }
        }
    };
}

ui_id!(UiCountryIdx);

/// The country ID in the save. The `UiCountryIdx` of a country can change
/// between saves, but this ID stays the same, also when the country changes
/// its tag. The game uses the low 24 bits again for new countries, but then it
/// increases the high 8 bits. Thus, an ID does not identify two countries.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(transparent)]
#[cfg_attr(
    feature = "tsify",
    tsify(type = "number & { readonly __brand: \"UiCountryId\" }")
)]
pub struct UiCountryId(pub u32);

impl From<CountryId> for UiCountryId {
    fn from(id: CountryId) -> Self {
        UiCountryId(id.value())
    }
}
ui_id!(UiLocationIdx);
ui_id!(UiMarketId);

impl From<CountryIdx> for UiCountryIdx {
    fn from(idx: CountryIdx) -> Self {
        UiCountryIdx(idx.value())
    }
}

impl From<LocationIdx> for UiLocationIdx {
    fn from(idx: LocationIdx) -> Self {
        UiLocationIdx(idx.value())
    }
}

impl From<MarketId> for UiMarketId {
    fn from(id: MarketId) -> Self {
        UiMarketId(id.value())
    }
}

pub struct LocalizationContext<'a, 'bump> {
    pub localization: &'a Localization,
    pub game_data: &'a GameData,
    pub gamestate: &'a eu5save::models::Gamestate<'bump>,
    /// A swatch shows the color that the map paints.
    pub(crate) map_colors: &'a MapColors,
}

impl std::fmt::Debug for LocalizationContext<'_, '_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LocalizationContext")
            .finish_non_exhaustive()
    }
}

impl<'a, 'bump> LocalizationContext<'a, 'bump> {
    pub(crate) fn new(
        localization: &'a Localization,
        game_data: &'a GameData,
        gamestate: &'a eu5save::models::Gamestate<'bump>,
        map_colors: &'a MapColors,
    ) -> Self {
        Self {
            localization,
            game_data,
            gamestate,
            map_colors,
        }
    }

    fn raw_location_key(&self, idx: LocationIdx) -> &str {
        let index = idx.value() as usize;
        self.gamestate
            .metadata
            .compatibility
            .locations
            .get(index)
            .map(|x| x.to_str())
            .unwrap_or("Unknown")
    }
}

/// Convert workspace output into an owned, UI-facing presentation DTO.
pub trait Present {
    type Output;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output;
}

impl Present for GoodName<'_> {
    type Output = Localized<String>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let key = self.to_str();
        let name = ctx.localization.get(key).unwrap_or(key).to_string();
        Localized::new(key.to_string(), name)
    }
}

impl Present for CountryIdx {
    type Output = Localized<UiCountryIdx>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let entry = ctx.gamestate.countries.index(self);
        let tag = entry.tag();
        let flag = entry.data().and_then(|data| data.flag.as_ref());
        let name = CountryNameParts::new(entry.data().map(|data| &data.country_name), tag.to_str())
            .with_flag(flag.map(|flag| flag.to_str()))
            .present(ctx);
        Localized::new(UiCountryIdx::from(self), name)
    }
}

/// The pieces of a country name, borrowed from the save arena: the template
/// key, the tag that fills `$NAME$` and `$ADJ$`, and the other `$TOKEN$`
/// substitutions, each value a localization key.
struct CountryNameParts<'a> {
    /// The localization key of the name, or the raw name when unlocalized.
    key: &'a str,
    base: Option<&'a str>,
    variables: Vec<(&'a str, &'a str)>,
}

impl<'a> CountryNameParts<'a> {
    /// The parts of a country name from its save name record, or from its
    /// tag when the record is missing.
    fn new(name: Option<&'a CountryName<'a>>, tag: &'a str) -> Self {
        match name {
            Some(CountryName::Object(obj)) => {
                let (key, variables) = match obj.override_name.as_ref() {
                    Some(ov) => (ov.key.to_str(), ov.variables),
                    None => (obj.name.map(|b| b.to_str()).unwrap_or(tag), &[][..]),
                };
                Self {
                    key,
                    base: obj.bases.base.map(|b| b.to_str()),
                    variables: variables
                        .iter()
                        .map(|v| (v.key.to_str(), v.value.to_str()))
                        .collect(),
                }
            }
            Some(CountryName::Tag(t)) => Self {
                key: t.to_str(),
                base: None,
                variables: Vec::new(),
            },
            None => Self {
                key: tag,
                base: None,
                variables: Vec::new(),
            },
        }
    }

    /// A revolt's save record gives its source in a form that the model does not read, but
    /// the coat of arms of the revolt usually starts with the source's tag:
    /// `TWS_REVOLT_218103988`, or `DLH_REVOLT` in a 1.0 save. A prefix with an underscore
    /// is not a tag, as in `CHI_Ming_REVOLT_50333908`.
    fn with_flag(mut self, flag: Option<&'a str>) -> Self {
        if self.base.is_none() {
            self.base = flag
                .and_then(|flag| flag.split_once("_REVOLT"))
                .map(|(tag, _)| tag)
                .filter(|tag| !tag.contains('_'));
        }
        self
    }

    fn present(&self, ctx: &LocalizationContext<'_, '_>) -> String {
        self.text(ctx.localization)
    }

    fn text(&self, localization: &Localization) -> String {
        let name = localization
            .get(self.key)
            .map_or_else(String::new, |template| {
                interpolate_name(template, self.base, &self.variables, localization)
            });
        if !name.is_empty() {
            return name;
        }
        readable_name_key(self.key).unwrap_or_else(|| {
            let raw = interpolate_name(self.key, self.base, &self.variables, localization);
            if raw.is_empty() {
                self.key.replace(['$', '[', ']'], "")
            } else {
                raw
            }
        })
    }
}

/// The first name of a character. The game's text files with these names are not
/// a part of the game data, so most names are read from their key. Some keys are the
/// name itself, as in `Yemrehana_Krestos`.
pub(crate) fn character_name(key: &str, localization: &Localization) -> String {
    let name = localization.get(key).map(str::to_string);
    name.unwrap_or_else(|| readable_character_name(key))
}

/// The names in a character name key. A person can have several, as in
/// `name_john.name_frederick`. A language or dialect tells names apart and is none.
fn readable_character_name(key: &str) -> String {
    key.split('.')
        .filter(|part| !part.ends_with("_language") && !part.ends_with("_dialect"))
        .map(|part| match part.strip_prefix("name_") {
            Some(stem) => capitalized_words(character_name_stem(stem)),
            None => part.replace('_', " "),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The adjective of a country, such as "Polish", or its name where it has none.
fn country_adjective(name: &CountryName<'_>, localization: &Localization) -> String {
    let parts = CountryNameParts::new(Some(name), "");
    let adjective = |key: &str, variables: &[(&str, &str)]| {
        // A save of 1.0 has the text and not its key.
        let is_text = || key.starts_with(char::is_uppercase) && !key.contains('_');
        let template = localization.get(key).or_else(|| is_text().then_some(key))?;
        let text = interpolate_name(template, parts.base, variables, localization);
        (!text.is_empty()).then_some(text)
    };
    let recorded = match name {
        CountryName::Object(CountryNameObject {
            override_adj: Some(text),
            ..
        }) => {
            let variables = text.variables.iter();
            let variables: Vec<_> = variables
                .map(|variable| (variable.key.to_str(), variable.value.to_str()))
                .collect();
            adjective(text.key.to_str(), &variables)
        }
        CountryName::Object(object) => {
            let key = object.key.adjective;
            key.and_then(|key| adjective(key.to_str(), &[]))
        }
        CountryName::Tag(_) => None,
    };
    recorded
        .or_else(|| {
            localization
                .get(&format!("{}_ADJ", parts.key))
                .map(str::to_string)
        })
        .unwrap_or_else(|| parts.text(localization))
}

/// The name that the game puts together for a war, such as "3rd Hungarian–Serbian
/// War". `None` where the template has no text, as in a mod, or where it or a text
/// that it points at needs the running game.
pub(crate) fn war_name(name: &WarName<'_>, localization: &Localization) -> Option<String> {
    let key = name.template.to_str();
    let template = localization.get(key)?;
    let pointed_at = template.split('$').skip(1).step_by(2);
    let texts = pointed_at.filter_map(|token| localization.get(token));
    let mut scripts = std::iter::once(template)
        .chain(texts)
        .flat_map(|text| text.split('[').skip(1));
    if !scripts.all(|rest| {
        let script = rest
            .split_once(']')
            .and_then(|(script, _)| script_name_key(script));
        script.is_some_and(|key| localization.get(key).is_some())
    }) {
        return None;
    }
    // "against Serbia", but "Serbian War" and "Anti-Serbian Coalition". A civil
    // war is that of the rebels.
    let fill = |token: &str, country: &CountryName<'_>| {
        let rest = template
            .split_once(token)
            .map_or("", |(_, rest)| rest)
            .trim_start();
        let is_noun = rest.is_empty() || rest.starts_with(char::is_lowercase);
        if is_noun || key == "CIVIL_WAR_NAME" {
            CountryNameParts::new(Some(country), "").text(localization)
        } else {
            country_adjective(country, localization)
        }
    };
    let first = name.first.as_ref().map(|name| fill("$FIRSTNAME$", name));
    let second = name.second.as_ref().map(|name| fill("$SECONDNAME$", name));
    let number = name.ordinal.map(|number| number.to_string());
    let order = name.ordinal.map(ordinal_suffix);
    let variables: Vec<(&str, &str)> = [
        ("NUM", number.as_deref()),
        ("ORDER", order),
        ("FIRSTNAME", first.as_deref()),
        ("SECONDNAME", second.as_deref()),
    ]
    .into_iter()
    .filter_map(|(token, text)| Some((token, text?)))
    .collect();
    Some(interpolate_name(template, None, &variables, localization))
}

fn ordinal_suffix(number: u32) -> &'static str {
    match (number % 100, number % 10) {
        (11..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    }
}

/// A readable name from a key that has no text, as in a mod or a new patch. The
/// stem is usually the English name, so `new_spain_scripted_country_name` becomes
/// "New Spain". The game's text can differ, so this comes last.
fn readable_name_key(key: &str) -> Option<String> {
    if key.starts_with("name_") {
        return Some(readable_character_name(key)).filter(|name| !name.is_empty());
    }
    let stem = ["_scripted_country_name", "_country", "_area", "_dynasty"]
        .iter()
        .find_map(|suffix| key.strip_suffix(suffix))
        .or_else(|| tag_prefixed_stem(key))
        .filter(|stem| !stem.is_empty())?;
    Some(capitalized_words(stem))
}

fn capitalized_words(stem: &str) -> String {
    stem.split('_')
        .map(|word| {
            let mut chars = word.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().chain(chars).collect(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The name in a part of a character name key. The rest of it tells names apart:
/// `name_zhang1` and `name_precious_f`.
fn character_name_stem(stem: &str) -> &str {
    let stem = stem.trim_end_matches(|c: char| c.is_ascii_digit());
    stem.strip_suffix("_f").unwrap_or(stem)
}

/// A country name detached from the save arena.
///
/// A DTO without a lifetime can carry this where it cannot carry a
/// [`CountryName`]: the owner of a location on a past date can be a dead
/// country whose name lives only in the timeline archive. The live paths
/// keep to the borrowed [`CountryNameParts`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct OwnedCountryName {
    key: String,
    base: Option<String>,
    variables: Vec<(String, String)>,
}

impl OwnedCountryName {
    pub(crate) fn new(name: Option<&CountryName<'_>>, tag: &str, flag: Option<&str>) -> Self {
        let parts = CountryNameParts::new(name, tag).with_flag(flag);
        Self {
            key: parts.key.to_string(),
            base: parts.base.map(str::to_string),
            variables: parts
                .variables
                .iter()
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .collect(),
        }
    }
}

impl Present for OwnedCountryName {
    type Output = String;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        CountryNameParts {
            key: &self.key,
            base: self.base.as_deref(),
            variables: self
                .variables
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str()))
                .collect(),
        }
        .present(ctx)
    }
}

/// Substitute `$TOKEN$` in the text of a name: `$NAME$`/`$ADJ$` from the
/// base tag (`<base>` / `<base>_ADJ`), other tokens from `variables` (value
/// treated as a loc key), and then the token as a loc key itself: a province's
/// name is `$sevilla$`. An area token reads from its key. A token with no text goes
/// away, because no name shows a raw token.
pub(crate) fn interpolate_name(
    template: &str,
    base: Option<&str>,
    variables: &[(&str, &str)],
    localization: &Localization,
) -> String {
    if !template.contains(['$', '[']) {
        return template.trim().to_string();
    }

    let mut out = String::with_capacity(template.len());
    push_interpolated(&mut out, template, base, variables, localization, 0);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The text of a token can hold tokens: `KHT_ADJ` is `$quhestan_area$`. This
/// stops at a limit because two texts can name each other.
fn push_interpolated(
    out: &mut String,
    template: &str,
    base: Option<&str>,
    variables: &[(&str, &str)],
    localization: &Localization,
    depth: u8,
) {
    const MOST_DEPTH: u8 = 4;
    let without_script = read_script(template, localization);
    let mut lookup_key = String::new();
    let mut rest = without_script.as_str();
    while let Some((prefix, after_start)) = rest.split_once('$') {
        out.push_str(prefix);
        let Some((token, tail)) = after_start.split_once('$') else {
            rest = after_start;
            break;
        };
        if let Some(sub) = resolve_token(token, base, variables, localization, &mut lookup_key) {
            if !sub.contains(['$', '[']) {
                out.push_str(sub);
            } else if depth < MOST_DEPTH {
                push_interpolated(out, sub, base, variables, localization, depth + 1);
            }
        } else if let Some(readable) = readable_name_key(token) {
            out.push_str(&readable);
        }
        rest = tail;
    }
    out.push_str(rest);
}

/// `[ShowDynastyName('marinid_dynasty')]` reads as the text of its key. Other game
/// script needs the running game, so it goes away.
fn read_script(text: &str, localization: &Localization) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some((prefix, after_start)) = rest.split_once('[') {
        out.push_str(prefix);
        let Some((script, tail)) = after_start.split_once(']') else {
            rest = after_start;
            break;
        };
        if let Some(text) = script_name_key(script).and_then(|key| localization.get(key)) {
            out.push_str(text);
        }
        rest = tail;
    }
    out.push_str(rest);
    out
}

/// A tag such as `AAA26`, which the game makes for a new country.
pub(crate) fn is_generated_tag(tag: &str) -> bool {
    tag.len() > 3
        && tag
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn resolve_token<'a>(
    token: &str,
    base: Option<&'a str>,
    variables: &'a [(&'a str, &'a str)],
    localization: &'a Localization,
    lookup_key: &'a mut String,
) -> Option<&'a str> {
    // Base-tag tokens take precedence so a variable can't shadow $NAME$/$ADJ$.
    if let Some(b) = base {
        match token {
            // A tag that the game generated has no text, and it means nothing to a reader.
            "NAME" => return localization.get(b).or((!is_generated_tag(b)).then_some(b)),
            "ADJ" => {
                lookup_key.clear();
                lookup_key.push_str(b);
                lookup_key.push_str("_ADJ");
                return localization
                    .get(lookup_key)
                    .or_else(|| localization.get(b))
                    .or((!is_generated_tag(b)).then_some(b));
            }
            _ => {}
        }
    }
    variables
        .iter()
        .find(|(key, _)| *key == token)
        .map(|(_, val)| localization.get(val).unwrap_or(val))
        .or_else(|| localization.get(token))
}

/// Workspace-side source for a good's rich presentation form.
#[derive(Debug, Clone, Copy)]
pub struct GoodRefSource<'a>(pub GoodName<'a>);

/// UI-facing rich presentation of a good's stable identity
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct GoodRef {
    pub key: String,
    pub name: String,
    pub color_hex: Srgb,
}

impl Present for GoodRefSource<'_> {
    type Output = GoodRef;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let good = self.0.present(ctx);
        let color_hex = ctx
            .game_data
            .good(good.key.as_str())
            .map(|g| g.color_hex)
            .unwrap_or_default();
        GoodRef {
            key: good.key,
            name: good.name,
            color_hex,
        }
    }
}

/// Borrowed building-kind key carried through aggregation. Resolves to
/// `Localized<String>` at presentation time by looking up the localization map.
#[derive(Debug, Clone, Copy)]
pub struct BuildingKeyRef<'a>(pub &'a str);

impl Present for BuildingKeyRef<'_> {
    type Output = Localized<String>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let key = self.0;
        let name = ctx.localization.get(key).unwrap_or(key).to_string();
        Localized::new(key.to_string(), name)
    }
}

impl<T> Present for Vec<T>
where
    T: Present,
{
    type Output = Vec<T::Output>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        self.into_iter().map(|item| item.present(ctx)).collect()
    }
}

impl<T> Present for Option<T>
where
    T: Present,
{
    type Output = Option<T::Output>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        self.map(|item| item.present(ctx))
    }
}

impl Present for LocationIdx {
    type Output = Localized<UiLocationIdx>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let raw = ctx.raw_location_key(self);
        let name = ctx.localization.get(raw).unwrap_or(raw).to_string();
        Localized::new(UiLocationIdx::from(self), name)
    }
}

impl Present for MarketId {
    type Output = Localized<UiMarketId>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let name = ctx
            .gamestate
            .market_manager
            .get(self)
            .and_then(|market| {
                let idx = ctx.gamestate.locations.get(market.center)?;
                let center = idx.present(ctx);
                Some(format!("{} Market", center.name))
            })
            .unwrap_or_else(|| format!("market_{}", self.value()));
        Localized::new(UiMarketId::from(self), name)
    }
}

impl Present for ReligionId {
    type Output = Localized<String>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let Some(religion) = ctx.gamestate.religion_manager.get(self) else {
            let fallback = format!("religion_{}", self.value());
            return Localized::new(fallback.clone(), fallback);
        };
        let key = religion.key.to_str().to_string();
        let name = ctx.localization.get(&key).unwrap_or(&key).to_string();
        Localized::new(key, name)
    }
}

impl Present for PopulationType {
    type Output = String;

    fn present(self, _ctx: &LocalizationContext<'_, '_>) -> String {
        match self {
            PopulationType::Burghers => "Burghers",
            PopulationType::Clergy => "Clergy",
            PopulationType::Laborers => "Laborers",
            PopulationType::Nobles => "Nobles",
            PopulationType::Peasants => "Peasants",
            PopulationType::Slaves => "Slaves",
            PopulationType::Soldiers => "Soldiers",
            PopulationType::Tribesmen => "Tribesmen",
            PopulationType::Other => "Other",
        }
        .to_string()
    }
}

impl Present for CultureId {
    type Output = Localized<String>;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let Some(culture) = ctx.gamestate.culture_manager.get(self) else {
            let fallback = format!("culture_{}", self.value());
            return Localized::new(fallback.clone(), fallback);
        };
        let key = culture.name.key().to_str().to_string();
        let name = ctx.localization.get(&key).unwrap_or(&key).to_string();
        Localized::new(key, name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localized_serializes_to_camel_case() {
        let value = Localized::new("good_key".to_string(), "Good Name".to_string());
        let json = serde_json::to_string(&value).unwrap();
        assert_eq!(json, r#"{"key":"good_key","name":"Good Name"}"#);
    }

    #[test]
    fn ui_id_is_transparent_over_u32() {
        let id = UiLocationIdx(42);
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(json, "42");
        let parsed: UiLocationIdx = serde_json::from_str("42").unwrap();
        assert_eq!(parsed, UiLocationIdx(42));
    }

    fn loc(pairs: &[(&str, &str)]) -> Localization {
        let mut entries = eu5save::hash::FxHashMap::default();
        for (k, v) in pairs {
            entries.insert((*k).to_string(), (*v).to_string());
        }
        Localization::new(entries)
    }

    #[test]
    fn interpolate_adj_resolves_from_base_tag() {
        let l = loc(&[("TIM_ADJ", "Timurid")]);
        let out = interpolate_name("$ADJ$ Rival Warlord", Some("TIM"), &[], &l);
        assert_eq!(out, "Timurid Rival Warlord");
    }

    #[test]
    fn interpolate_adj_falls_back_to_base_tag_when_missing() {
        let l = loc(&[]);
        let out = interpolate_name("$ADJ$ Clergy", Some("DNS"), &[], &l);
        assert_eq!(out, "DNS Clergy");
    }

    #[test]
    fn interpolate_name_resolves_from_base_tag() {
        let l = loc(&[("TIM", "Timurid")]);
        let out = interpolate_name("$NAME$ Successor", Some("TIM"), &[], &l);
        assert_eq!(out, "Timurid Successor");
    }

    #[test]
    fn interpolate_token_resolves_as_its_own_key() {
        let l = loc(&[("sevilla", "Sevilla")]);
        let out = interpolate_name("$sevilla$", None, &[], &l);
        assert_eq!(out, "Sevilla");
    }

    #[test]
    fn readable_name_key_uses_the_stem_of_known_families() {
        assert_eq!(
            readable_name_key("new_spain_scripted_country_name").as_deref(),
            Some("New Spain")
        );
        assert_eq!(
            readable_name_key("transoxiana_area").as_deref(),
            Some("Transoxiana")
        );
        assert_eq!(
            readable_name_key("toshima_dynasty").as_deref(),
            Some("Toshima")
        );
        assert_eq!(readable_name_key("AAA22"), None);
        assert_eq!(
            readable_name_key("SAR_piedmont").as_deref(),
            Some("Piedmont")
        );
        assert_eq!(readable_name_key("sar_piedmont"), None);
        assert_eq!(readable_name_key("PON_f"), None);
        assert_eq!(readable_name_key("name_zhang1").as_deref(), Some("Zhang"));
        assert_eq!(
            readable_name_key("name_precious_f").as_deref(),
            Some("Precious")
        );
        assert_eq!(
            readable_name_key("name_aaron.arabic_language").as_deref(),
            Some("Aaron")
        );
        assert_eq!(readable_name_key("DAI_NGU"), None);
        assert_eq!(readable_name_key("XYZ_ADJ"), None);
        assert_eq!(readable_name_key("_area"), None);
        assert_eq!(
            readable_name_key("hungarian_nobles_country").as_deref(),
            Some("Hungarian Nobles")
        );
        assert_eq!(
            readable_name_key("name_abu_bakr").as_deref(),
            Some("Abu Bakr")
        );
    }

    #[test]
    fn interpolate_unknown_token_goes_away() {
        let l = loc(&[]);
        let out = interpolate_name("$FOO$ Whatever", Some("TIM"), &[], &l);
        assert_eq!(out, "Whatever");
    }

    #[test]
    fn interpolate_area_token_reads_from_its_key() {
        let l = loc(&[]);
        assert_eq!(
            interpolate_name("$quhestan_area$", None, &[], &l),
            "Quhestan"
        );
    }

    #[test]
    fn interpolate_generated_base_says_nothing() {
        let l = loc(&[]);
        assert_eq!(
            interpolate_name("$ADJ$ Revolt", Some("AAA26"), &[], &l),
            "Revolt"
        );
    }

    #[test]
    fn interpolate_reads_tokens_in_the_text_of_a_token() {
        let l = loc(&[
            ("KHT_ADJ", "$quhestan_area$"),
            ("ASR_ADJ", "$astarabad$"),
            ("astarabad", "Astarabad"),
        ]);
        assert_eq!(
            interpolate_name("$ADJ$ Revolt", Some("KHT"), &[], &l),
            "Quhestan Revolt"
        );
        assert_eq!(
            interpolate_name("$ADJ$ Revolt", Some("ASR"), &[], &l),
            "Astarabad Revolt"
        );
    }

    #[test]
    fn interpolate_stops_when_two_texts_name_each_other() {
        let l = loc(&[("AAA", "$BBB$"), ("BBB", "$AAA$")]);
        assert_eq!(interpolate_name("$AAA$ Revolt", None, &[], &l), "Revolt");
    }

    #[test]
    fn interpolate_adj_uses_the_name_of_a_base_with_no_adjective() {
        let l = loc(&[("kalmius_province", "Kalmius")]);
        assert_eq!(
            interpolate_name("$ADJ$ Revolt", Some("kalmius_province"), &[], &l),
            "Kalmius Revolt"
        );
    }

    #[test]
    fn interpolate_drops_a_lone_dollar() {
        let l = loc(&[]);
        assert_eq!(interpolate_name("Some $Name", None, &[], &l), "Some Name");
    }

    #[test]
    fn name_with_no_text_reads_from_its_key() {
        let l = loc(&[("hanover_dynasty", "$Hanover$"), ("LIE", "$liege$")]);
        let name = |key| {
            CountryNameParts {
                key,
                base: None,
                variables: Vec::new(),
            }
            .text(&l)
        };
        assert_eq!(name("hanover_dynasty"), "Hanover");
        assert_eq!(name("LIE"), "LIE");
        assert_eq!(name("new_spain_scripted_country_name"), "New Spain");
        assert_eq!(name("ABCHU"), "ABCHU");
        assert_eq!(name("My $x$"), "My");
        assert_eq!(name("$x$"), "x");
    }

    #[test]
    fn interpolate_reads_game_script() {
        let l = loc(&[
            ("marinid_dynasty", "Marinid"),
            ("rebels", "[ShowDynastyName('marinid_dynasty')] Rebels"),
        ]);
        assert_eq!(
            interpolate_name("[ShowDynastyName('marinid_dynasty')] Rebels", None, &[], &l),
            "Marinid Rebels"
        );
        assert_eq!(
            interpolate_name("$rebels$", None, &[], &l),
            "Marinid Rebels"
        );
        assert_eq!(
            interpolate_name("[ROOT.GetVariable('x').GetName] Rebels", None, &[], &l),
            "Rebels"
        );
        assert_eq!(interpolate_name("[country|e]", None, &[], &l), "");
    }

    #[test]
    fn revolt_takes_its_source_from_the_flag() {
        let parts = CountryNameParts::new(None, "AAA83").with_flag(Some("TWS_REVOLT_218103988"));
        assert_eq!(parts.base, Some("TWS"));
        let parts = CountryNameParts::new(None, "AAA83").with_flag(Some("DLH_REVOLT"));
        assert_eq!(parts.base, Some("DLH"));
        let parts =
            CountryNameParts::new(None, "ABA78").with_flag(Some("CHI_Ming_REVOLT_50333908"));
        assert_eq!(parts.base, None);
    }

    #[test]
    fn flag_does_not_replace_a_base() {
        let parts = CountryNameParts {
            key: "CIVILWAR_FACTION_religious_NAME",
            base: Some("farghana_province"),
            variables: Vec::new(),
        }
        .with_flag(Some("AAA83_REVOLT_218103988"));
        assert_eq!(parts.base, Some("farghana_province"));
    }

    #[test]
    fn interpolate_no_dollar_returns_as_is() {
        let l = loc(&[]);
        let out = interpolate_name("Plain Name", Some("TIM"), &[], &l);
        assert_eq!(out, "Plain Name");
    }

    #[test]
    fn interpolate_without_base_drops_base_tokens() {
        let l = loc(&[("TIM_ADJ", "Timurid")]);
        let out = interpolate_name("$ADJ$ Rival", None, &[], &l);
        assert_eq!(out, "Rival");
    }

    #[test]
    fn interpolate_variables_substitute_from_override_variables() {
        let l = loc(&[("oyama_dynasty", "Oyama")]);
        let vars = [("NAME", "oyama_dynasty")];
        let out = interpolate_name("$NAME$ House", None, &vars, &l);
        assert_eq!(out, "Oyama House");
    }

    #[test]
    fn interpolate_variables_fall_back_to_literal_value() {
        let l = loc(&[]);
        let vars = [("PREFIX", "Mc"), ("SUFFIX", "son")];
        let out = interpolate_name("$PREFIX$Donald$SUFFIX$", None, &vars, &l);
        assert_eq!(out, "McDonaldson");
    }

    #[test]
    fn interpolate_base_tokens_win_over_variables() {
        // $NAME$ resolves from base tag, not from a variable named NAME.
        let l = loc(&[("TIM", "Timurid")]);
        let vars = [("NAME", "should_not_be_used")];
        let out = interpolate_name("$NAME$ Empire", Some("TIM"), &vars, &l);
        assert_eq!(out, "Timurid Empire");
    }
}
