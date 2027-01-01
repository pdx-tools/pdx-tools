use crate::entity_profile::CountryRef;
use crate::map_names::MapNameText;
use crate::presentation::{
    CountryRefSource, Localized, OwnedCountryName, UiLocationIdx, UiMarketId, present_dto,
};
use eu5save::models::{LocationIdx, MarketId, ReligionId};

// `DisplayData::HistoricalCountry` is the owner of the location on a past
// timeline date. The country may no longer exist, so it carries a name instead
// of a reference.
//
// `DisplayData::PastLand` is land that the country of a land map has had: what
// happened to it last up to the date of the map, and the subject that holds it for
// the country since `holder_year`, if one does. `LandEvent` names no other country
// for land that nobody owned.
//
// `HoverStat::MarketValue` is in ducats of goods bought last month. `HoverStat::Price`
// is what the good of a price map costs a unit in the market, in ducats.
present_dto! {
    pub(crate) mod workspace;
    pub mod presentation;

    #[serde(tag = "mode", content = "value", rename_all = "camelCase")]
    pub enum HoverStat {
        None,
        Control { value: f64 },
        Development { value: f64 },
        Population { value: u32 },
        Markets { access: f64 },
        MarketValue { value: f64 },
        Price { value: f64 },
        RgoLevel { value: f64 },
        BuildingLevels { value: f64 },
        Wealth { value: f64 },
        UnrealizedTaxBase { value: f64 },
        Religion { religion: ReligionId => Localized<String> },
        StateEfficacy { value: f64 },
        PopulationGrowth { value: f64 },
    }

    #[derive(PartialEq)]
    #[serde(tag = "kind", rename_all = "camelCase")]
    pub enum LandEvent {
        AtStart,
        Gained { from: Option<MapNameText> => Option<String> },
        Lost { to: Option<MapNameText> => Option<String> },
    }

    #[serde(
        tag = "kind",
        rename_all = "camelCase",
        rename_all_fields = "camelCase",
    )]
    pub enum DisplayData {
        Clear,
        Location {
            location_id: u32,
            location: LocationIdx => Localized<UiLocationIdx>,
            stat: HoverStat => HoverStat,
        },
        Country {
            location_id: u32,
            country: CountryRefSource => CountryRef,
            stat: HoverStat => HoverStat,
        },
        HistoricalCountry {
            location_id: u32,
            name: OwnedCountryName => String,
            dead: bool,
        },
        PastLand {
            location_id: u32,
            location: LocationIdx => Localized<UiLocationIdx>,
            event: LandEvent => LandEvent,
            year: i16,
            holder: Option<MapNameText> => Option<String>,
            holder_year: i16,
        },
        Market {
            location_id: u32,
            market: MarketId => Localized<UiMarketId>,
            stat: HoverStat => HoverStat,
        },
    }
}
