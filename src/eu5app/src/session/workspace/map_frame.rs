use super::*;
use crate::ColorIdx;
use serde::{Deserialize, Serialize};

/// Land for the map to frame, in groups. A group is one country's land, so the
/// map can leave out the far colonies of each country without leaving out a
/// small country.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct LandGroups {
    #[cfg_attr(feature = "tsify", tsify(type = "number[][]"))]
    pub groups: Vec<Vec<ColorIdx>>,
}

impl<'bump> Eu5Workspace<'bump> {
    /// The land of the subject: the focused location, else the land that
    /// shows as selected, by its owner on the timeline date. Land with no
    /// owner is one group.
    pub fn subject_land_groups(&self) -> LandGroups {
        let selection = &self.selection_state;
        if let Some(focus) = selection.focused_location() {
            let groups = self.center_at(focus).map(|color| vec![color]);
            return LandGroups {
                groups: groups.into_iter().collect(),
            };
        }
        // For names, an empty selection is the whole map. Here it is no land.
        if selection.is_empty() {
            return LandGroups { groups: Vec::new() };
        }
        let land = self.land_by(selection, |idx, _| Some(self.places.locations[idx].country));
        let groups = land.into_iter().map(|(_, land)| land).collect();
        LandGroups { groups }
    }
}
