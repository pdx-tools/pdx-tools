//! How the app names a country, a market or a location to JavaScript.
use serde::{Deserialize, Serialize};

use crate::color::Srgb;
use crate::presentation::{
    LocalizationContext, Localized, Present, UiCountryId, UiCountryIdx, UiLocationIdx, UiMarketId,
};
use crate::selection::MapSubject;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntityKind {
    Country,
    Market,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ActiveProfileIdentity {
    Country { country: Localized<UiCountryIdx> },
    Market { market: Localized<UiMarketId> },
    Location { location: Localized<UiLocationIdx> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountrySearchEntry {
    pub country: Localized<UiCountryIdx>,
    pub id: UiCountryId,
    pub tag: String,
    /// The country owns one or more locations. The save keeps the record of a
    /// country that is gone.
    pub landed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountriesData {
    pub countries: Vec<CountrySearchEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LocationSearchEntry {
    pub location: Localized<UiLocationIdx>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LocationsData {
    pub locations: Vec<LocationSearchEntry>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "PascalCase")]
pub enum DiplomacySubjectType {
    Dominion,
    Fiefdom,
    Vassal,
    Tributary,
    #[serde(rename = "Hanseatic Member")]
    HanseaticMember,
    Samanta,
    Appanage,
    Tusi,
    March,
    #[serde(rename = "Maha Samanta")]
    MahaSamanta,
    #[serde(rename = "Colonial Nation")]
    ColonialNation,
    Conquistador,
    #[serde(rename = "Trade Company")]
    TradeCompany,
    #[serde(rename = "Secessionist")]
    Secessionists,
    #[serde(rename = "State Bank")]
    StateBank,
    Pronoia,
    #[serde(rename = "Familial Governor")]
    FamilialGovernor,
    #[serde(rename = "Imperial Free City")]
    ImperialFreeCity,
    #[serde(rename = "Subject")]
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct CountryRef {
    pub country: Localized<UiCountryIdx>,
    pub anchor_location_idx: UiLocationIdx,
    pub tag: String,
    /// Resolved coat of arms key for the country's pre-rendered flag.
    pub flag: Option<String>,
    pub color_hex: Srgb,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MarketRef {
    pub market: Localized<UiMarketId>,
    pub anchor_location_idx: UiLocationIdx,
    pub color_hex: Srgb,
}

impl Present for MapSubject {
    type Output = ActiveProfileIdentity;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        match self {
            MapSubject::Country(idx) => ActiveProfileIdentity::Country {
                country: idx.present(ctx),
            },
            MapSubject::Market(id) => ActiveProfileIdentity::Market {
                market: id.present(ctx),
            },
            MapSubject::Location(idx) => ActiveProfileIdentity::Location {
                location: idx.present(ctx),
            },
        }
    }
}
