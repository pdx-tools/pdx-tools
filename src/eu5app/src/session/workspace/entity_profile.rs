use super::*;
use crate::filter::{FilterPart, FilterSubject};
use crate::tables::ScopeKind;

impl<'bump> Eu5Workspace<'bump> {
    /// What the panel opens on: the focused location, or else what the filter
    /// is, if that is one country, market or location.
    pub(crate) fn active_profile_identity(&self) -> Option<MapSubject> {
        if let Some(idx) = self.selection_state.focused_location() {
            return Some(MapSubject::Location(idx));
        }
        if let [FilterPart::Include(FilterSubject::Location(idx))] =
            self.selection_state.filter().parts()
        {
            return Some(MapSubject::Location(*idx));
        }
        self.scope_entity()
    }

    /// The country or the market that the filter is. A country that is gone
    /// has no record in the save, and none here.
    pub(crate) fn scope_entity(&self) -> Option<MapSubject> {
        match self.scope_subject()? {
            FilterSubject::Country(id) => {
                let idx = self.gamestate.countries.get(id)?;
                self.gamestate.countries.index(idx).data()?;
                Some(MapSubject::Country(idx))
            }
            FilterSubject::Market(id) => {
                self.gamestate.market_manager.get(id)?;
                Some(MapSubject::Market(id))
            }
            FilterSubject::World | FilterSubject::Players | FilterSubject::Location(_) => None,
        }
    }

    /// The country or the market that the filter is. The players are one country
    /// when only one of them has land, and so is any filter of whole countries.
    pub(super) fn scope_subject(&self) -> Option<FilterSubject> {
        use FilterSubject::{Country, Market};
        let filter = self.selection_state.filter();
        if let [FilterPart::Include(subject @ (Country(_) | Market(_)))] = filter.parts() {
            return Some(*subject);
        }
        if !matches!(self.scope_kind(), ScopeKind::Players | ScopeKind::Countries) {
            return None;
        }
        let land = self.selection_state.selected_locations();
        let landless = if land.is_empty() {
            self.filter_countries()
        } else {
            FxHashSet::default()
        };
        let landed = land.iter().filter_map(|&idx| self.country_at(idx));
        let mut countries = landed.chain(landless);
        let first = countries.next()?;
        countries
            .all(|other| other == first)
            .then_some(Country(first))
    }
}

pub(super) fn into_profile_subject_type(t: SaveDiplomacySubjectType) -> DiplomacySubjectType {
    match t {
        SaveDiplomacySubjectType::Dominion => DiplomacySubjectType::Dominion,
        SaveDiplomacySubjectType::Fiefdom => DiplomacySubjectType::Fiefdom,
        SaveDiplomacySubjectType::Vassal => DiplomacySubjectType::Vassal,
        SaveDiplomacySubjectType::Tributary => DiplomacySubjectType::Tributary,
        SaveDiplomacySubjectType::HanseaticMember => DiplomacySubjectType::HanseaticMember,
        SaveDiplomacySubjectType::Samanta => DiplomacySubjectType::Samanta,
        SaveDiplomacySubjectType::Appanage => DiplomacySubjectType::Appanage,
        SaveDiplomacySubjectType::Tusi => DiplomacySubjectType::Tusi,
        SaveDiplomacySubjectType::March => DiplomacySubjectType::March,
        SaveDiplomacySubjectType::MahaSamanta => DiplomacySubjectType::MahaSamanta,
        SaveDiplomacySubjectType::ColonialNation => DiplomacySubjectType::ColonialNation,
        SaveDiplomacySubjectType::Conquistador => DiplomacySubjectType::Conquistador,
        SaveDiplomacySubjectType::TradeCompany => DiplomacySubjectType::TradeCompany,
        SaveDiplomacySubjectType::Secessionists => DiplomacySubjectType::Secessionists,
        SaveDiplomacySubjectType::StateBank => DiplomacySubjectType::StateBank,
        SaveDiplomacySubjectType::Pronoia => DiplomacySubjectType::Pronoia,
        SaveDiplomacySubjectType::FamilialGovernor => DiplomacySubjectType::FamilialGovernor,
        SaveDiplomacySubjectType::ImperialFreeCity => DiplomacySubjectType::ImperialFreeCity,
        SaveDiplomacySubjectType::Other => DiplomacySubjectType::Other,
    }
}
