use super::*;

impl<'bump> Eu5Workspace<'bump> {
    /// Returns the entity kind for the current single-entity scope.
    pub fn derived_entity_kind(&self) -> Option<EntityKind> {
        self.derived_scope.map(|scope| scope.kind)
    }

    pub(crate) fn active_profile_identity(&self) -> Option<MapSubject> {
        if let Some(idx) = self.selection_state.focused_location() {
            return Some(MapSubject::Location(idx));
        }

        if let Some(DerivedScope { anchor, kind }) = self.derived_scope {
            return match kind {
                EntityKind::Country => {
                    let country_idx = self.scope_country(anchor)?;
                    self.gamestate.countries.index(country_idx).data()?;
                    Some(MapSubject::Country(country_idx))
                }
                EntityKind::Market => {
                    let loc = self.gamestate.locations.index(anchor).location();
                    let market_id = loc.market?;
                    self.gamestate.market_manager.get(market_id)?;
                    Some(MapSubject::Market(market_id))
                }
            };
        }

        if let Some(country_idx) = self.landless_followed_country() {
            self.gamestate.countries.index(country_idx).data()?;
            return Some(MapSubject::Country(country_idx));
        }

        if self.selection_state.len() == 1 {
            let idx = self
                .selection_state
                .selected_locations()
                .iter()
                .next()
                .copied()?;
            return Some(MapSubject::Location(idx));
        }

        None
    }

    /// The owner of a country scope's anchor on the timeline date.
    pub(crate) fn scope_country(
        &self,
        anchor: eu5save::models::LocationIdx,
    ) -> Option<eu5save::models::CountryIdx> {
        let owner = self.owner_at_timeline_date(anchor).real_id()?;
        self.live_country_of(owner.country_id())
    }

    /// The only followed country, when it has no land on the timeline date. It can
    /// have more than one id.
    pub(crate) fn landless_followed_country(&self) -> Option<eu5save::models::CountryIdx> {
        let selection = &self.selection_state;
        if !selection.selected_locations().is_empty() {
            return None;
        }
        let mut countries = selection
            .followed()
            .iter()
            .map(|owner| self.live_country_of(owner.country_id()));
        let country = countries.next()??;
        countries
            .all(|other| other == Some(country))
            .then_some(country)
    }

    pub(super) fn selection_covers_full_entity(
        &self,
        anchor: eu5save::models::LocationIdx,
        kind: EntityKind,
    ) -> bool {
        let selected_count = self.selection_state.len();
        match kind {
            EntityKind::Country => {
                let Some(owner) = self.owner_at_timeline_date(anchor).real_id() else {
                    return false;
                };
                self.iter_locations()
                    .filter(|(_, info)| info.owner == Some(owner))
                    .count()
                    == selected_count
            }
            EntityKind::Market => {
                let loc = self.gamestate.locations.index(anchor).location();
                let market = loc
                    .market
                    .filter(|&id| self.gamestate.market_manager.get(id).is_some());
                if market.is_none() {
                    return false;
                }
                self.iter_locations()
                    .filter(|(_, info)| info.market == market)
                    .count()
                    == selected_count
            }
        }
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
