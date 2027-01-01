//! What the map of a save shows, in names that hold in every save of the campaign.

use crate::MapMode;
use crate::color::Srgb;
use crate::entity_profile::CountryRef;
use crate::filter::{LastingCountry, LastingFilter};
use crate::presentation::GoodRef;
use crate::session::Eu5DateComponents;
use crate::tables::FormerCountry;
use serde::{Deserialize, Serialize};

/// Equal views of a save look the same, but for what the pointer and a panel
/// point out on the map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub paint: Paint,
    /// `None` is the date of the save.
    pub date: Option<Eu5DateComponents>,
    pub filter: LastingFilter,
    /// The index of a location, because the map does not change
    pub focus: Option<u32>,
}

/// What the colors of the map stand for
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Paint {
    Mode {
        mode: MapMode,
    },
    /// When the land of a country came and went, up to the date. All other land is
    /// as land that nobody owns.
    Land {
        country: LastingCountry,
    },
    /// What a good costs in each market.
    Price {
        /// The good's key in the game files
        good: String,
    },
}

/// The colors of a map whose mode does not say what they stand for
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MapKey {
    /// It is the same on every date, so it has colors that the map shows only on later
    /// ones.
    Land {
        country: KeyCountry,
        /// The color of land that the country had when the record starts
        at_start: Srgb,
        /// Oldest first. The first is from the start of the record, and each other from
        /// the first day of its year.
        steps: Vec<LandKeyStep>,
        has_lost: bool,
    },
    Price {
        good: GoodRef,
        /// The good's row in the tables
        row: u32,
        /// Also that of a picture of the map
        title: String,
        /// What the world's buyers paid for a unit last month, in ducats
        average: f64,
        /// The colors of half the average or less, of the average, and of double or more.
        /// The steps between are even in the logarithm of the price.
        ramp: [Srgb; 3],
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum KeyCountry {
    /// A country with a page, and its row in the tables
    Known {
        country: CountryRef,
        row: u32,
    },
    Former {
        country: FormerCountry,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct LandKeyStep {
    pub year: i16,
    pub gained: Srgb,
    pub lost: Srgb,
}
