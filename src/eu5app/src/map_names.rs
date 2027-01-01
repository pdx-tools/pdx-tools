//! The names set on the map: of the realms, or of the religions or markets
//! that the map mode colors.

use crate::ColorIdx;
use crate::presentation::{LocalizationContext, OwnedCountryName, Present};
use eu5save::models::{CountryIdx, LocationIdx, ReligionId};
use serde::{Deserialize, Serialize};

/// What a name on the map says.
#[derive(Debug, Clone)]
pub(crate) enum MapNameText {
    /// A country on the save date, named as the lists name it.
    Country(CountryIdx),
    /// The owner on a past date, named as the hover of that date names it.
    DatedCountry(OwnedCountryName),
    /// An owner of the past that the save has no record of
    Unknown,
    Religion(ReligionId),
    /// A market, by its center. The map mode already says that it is a market.
    Market(LocationIdx),
}

impl Present for MapNameText {
    type Output = String;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        match self {
            MapNameText::Country(idx) => idx.present(ctx).name,
            MapNameText::DatedCountry(name) => name.present(ctx),
            MapNameText::Unknown => "Unknown".to_string(),
            MapNameText::Religion(religion) => religion.present(ctx).name,
            MapNameText::Market(center) => center.present(ctx).name,
        }
    }
}

/// One name and the land that it names.
#[derive(Debug, Clone)]
pub(crate) struct MapNameSource {
    pub text: MapNameText,
    /// The land of the name, its main piece first
    pub locations: Vec<ColorIdx>,
    /// The number of the first locations that are the main piece. The rest is across a strait.
    pub piece: usize,
}

/// The names for the map date, mode and filter, the most important first.
#[derive(Debug, Clone)]
pub(crate) struct MapNamesSource {
    pub names: Vec<MapNameSource>,
}

/// One name on the map.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct MapName {
    pub text: String,
    /// The number of the name's locations in [`MapNames::locations`].
    pub location_count: u32,
    /// The number of the first of those that are one piece of land, whose
    /// shape the name follows. The rest is land across a strait.
    pub piece_count: u32,
}

/// The names for the map date, mode and filter, the most important first.
/// The land of all names is in one list, so that it goes to the map as one buffer.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MapNames {
    names: Vec<MapName>,
    locations: Vec<ColorIdx>,
}

impl MapNames {
    pub fn names(&self) -> &[MapName] {
        &self.names
    }

    /// The map color ids of the land of each name, in the order of the names.
    pub fn locations(&self) -> &[ColorIdx] {
        &self.locations
    }
}

impl Present for MapNamesSource {
    type Output = MapNames;

    fn present(self, ctx: &LocalizationContext<'_, '_>) -> Self::Output {
        let mut out = MapNames::default();
        for name in self.names {
            // The count and the land go in together, so that they always agree.
            out.names.push(MapName {
                text: name.text.present(ctx),
                location_count: name.locations.len() as u32,
                piece_count: name.piece as u32,
            });
            out.locations.extend(name.locations);
        }
        out
    }
}
