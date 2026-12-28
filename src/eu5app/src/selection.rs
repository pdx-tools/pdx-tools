use crate::filter::{Filter, Place, ResolvedFilter};
use eu5save::hash::FxHashSet;
use eu5save::models::{CountryIdx, LocationIdx, MarketId};

/// One entity of the save
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MapSubject {
    Location(LocationIdx),
    Country(CountryIdx),
    Market(MarketId),
}

/// The filter with its land on the date of the map, and the location that the
/// reader looks at in it.
#[derive(Debug, Default)]
pub struct SelectionState {
    resolved: ResolvedFilter,
    /// It is no part of the filter, and it stays when its land leaves the
    /// filter on the timeline.
    focused_location: Option<LocationIdx>,
    /// See [`Self::selection_generation`].
    generation: u64,
}

impl SelectionState {
    pub fn filter(&self) -> &Filter {
        &self.resolved.filter
    }

    pub(crate) fn resolved(&self) -> &ResolvedFilter {
        &self.resolved
    }

    /// Greater each time the filter, its land, the owner of its land, or the part
    /// that leaves land out changes. A change of the focus does not count. The map uses this to know
    /// when a color pass that depends on the filter must run again.
    pub fn selection_generation(&self) -> u64 {
        self.generation
    }

    /// Another filter ends the focus.
    pub(crate) fn set(&mut self, resolved: ResolvedFilter) {
        if self.filter() == &resolved.filter {
            return;
        }
        *self = Self {
            resolved,
            focused_location: None,
            generation: self.generation + 1,
        };
    }

    /// Decide again about a location that changed hands.
    pub(crate) fn step(&mut self, idx: LocationIdx, from: &Place, to: &Place) {
        self.generation += u64::from(self.resolved.step(idx, from, to));
    }

    pub(crate) fn set_focus(&mut self, idx: LocationIdx) {
        self.focused_location = Some(idx);
    }

    pub(crate) fn clear_focus(&mut self) {
        self.focused_location = None;
    }

    pub fn focused_location(&self) -> Option<LocationIdx> {
        self.focused_location
    }

    /// The selection when it scopes the map, as the players do: it scopes a
    /// gradient's domain to its land, and the land out of it is washed toward
    /// the paper. Any other selection is a pick, which the map strokes and
    /// leaves in its colors, on the world's domain.
    pub fn map_scope(&self) -> Option<&Self> {
        self.filter().is_players().then_some(self)
    }

    pub fn contains(&self, idx: LocationIdx) -> bool {
        self.resolved.land.contains(&idx)
    }

    /// A filter can have no land on the date of the map.
    pub fn is_empty(&self) -> bool {
        self.filter().is_empty()
    }

    pub fn selected_locations(&self) -> &FxHashSet<LocationIdx> {
        &self.resolved.land
    }
}
