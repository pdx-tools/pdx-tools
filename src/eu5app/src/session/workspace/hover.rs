use super::price::GoodPrice;
use super::*;
use crate::filter::FilterSubject;
use crate::hover::workspace::LandEvent as LandEventSource;
use crate::land::LandEvent;
use crate::population::{location_natural_change, location_natural_rate};
use crate::presentation::OwnedCountryName;
use jomini::common::PdsDate;

impl<'bump> Eu5Workspace<'bump> {
    pub(crate) fn hover_data(&self, location_idx: LocationIdx) -> HoverDisplayDataSource {
        let mode = self.get_map_mode();
        let location = self.gamestate().locations.index(location_idx).location();

        if let Some((source, change, holder)) = self.land_at(location_idx)
            && let Some((date, holder_since)) = change.date.zip(holder.date)
        {
            let is_subject = self.shown_land().map(|land| land.country) != Some(holder.owner)
                && !matches!(change.event, LandEvent::Lost { .. });
            return HoverDisplayDataSource::PastLand {
                location_id: source.value(),
                location: source,
                event: match change.event {
                    LandEvent::AtStart => LandEventSource::AtStart,
                    LandEvent::Gained { from } => LandEventSource::Gained {
                        from: self.owner_name(from),
                    },
                    LandEvent::Lost { to } => LandEventSource::Lost {
                        to: self.owner_name(to),
                    },
                },
                year: date.year(),
                holder: is_subject.then(|| self.owner_name(holder.owner)).flatten(),
                holder_year: holder_since.year(),
            };
        }

        if !self.is_timeline_live() {
            return self.historical_hover(location_idx);
        }

        if location.owner.is_dummy() {
            // Filled terrain names the country it takes its color from. It
            // has no data of its own, so it never shows a location card; the
            // displayed `location_id` stays the hovered one.
            let Some(donor) = self.fill_donor(location_idx) else {
                return HoverDisplayDataSource::Clear;
            };
            let donor_location = self.gamestate().locations.index(donor).location();
            return self
                .country_hover(location_idx, donor_location, mode)
                .unwrap_or(HoverDisplayDataSource::Clear);
        }

        // On the map of a country's land, that has all to say of one location.
        if self.shown_land().is_none() && self.points_at_location(location_idx) {
            HoverDisplayDataSource::Location {
                location_id: location_idx.value(),
                location: location_idx,
                stat: self.location_stat(mode, location_idx, location),
            }
        } else if mode == MapMode::Markets {
            self.market_hover(location_idx, location)
                .unwrap_or(HoverDisplayDataSource::Clear)
        } else {
            self.country_hover(location_idx, location, mode)
                .unwrap_or(HoverDisplayDataSource::Clear)
        }
    }

    /// Whether the pointer is on the location alone, and not on all of its country or its
    /// market. A price is the same in a whole market, so there only a picked market opens up.
    pub(super) fn points_at_location(&self, idx: LocationIdx) -> bool {
        self.scope_subject().is_some_and(|scope| {
            let is_open = self.shown_price().is_none() || matches!(scope, FilterSubject::Market(_));
            is_open && self.shows_as(idx, scope)
        })
    }

    fn location_stat(
        &self,
        mode: MapMode,
        location_idx: LocationIdx,
        location: &eu5save::models::Location<'_>,
    ) -> HoverStatSource {
        match mode {
            MapMode::Political => HoverStatSource::None,
            MapMode::Control => HoverStatSource::Control {
                value: location.control,
            },
            MapMode::Development => HoverStatSource::Development {
                value: location.development,
            },
            MapMode::Population => HoverStatSource::Population {
                value: self.gamestate().location_population(location) as u32,
            },
            MapMode::Markets => match self.shown_price() {
                Some(price) => price_stat(price, location.market),
                None => HoverStatSource::Markets {
                    access: location.market_access,
                },
            },
            MapMode::RgoLevel => HoverStatSource::RgoLevel {
                value: location.rgo_level,
            },
            MapMode::BuildingLevels => HoverStatSource::BuildingLevels {
                value: self.get_location_building_levels()[location_idx],
            },
            MapMode::Wealth => HoverStatSource::Wealth {
                value: location.possible_tax,
            },
            MapMode::UnrealizedTaxBase => HoverStatSource::UnrealizedTaxBase {
                value: location.possible_tax - location.tax,
            },
            MapMode::Religion => location
                .religion
                .map(|religion_id| HoverStatSource::Religion {
                    religion: religion_id,
                })
                .unwrap_or(HoverStatSource::None),
            MapMode::StateEfficacy => HoverStatSource::StateEfficacy {
                value: location.control * location.development,
            },
            MapMode::PopulationGrowth => HoverStatSource::PopulationGrowth {
                value: location_natural_rate(self.gamestate(), location),
            },
        }
    }

    fn country_hover(
        &self,
        location_idx: LocationIdx,
        location: &eu5save::models::Location<'_>,
        mode: MapMode,
    ) -> Option<HoverDisplayDataSource> {
        let owner_id = location.owner;
        let country_idx = self.gamestate().countries.get(owner_id)?;

        Some(HoverDisplayDataSource::Country {
            location_id: location_idx.value(),
            country: CountryRefSource { country_idx },
            stat: self.country_stat(mode, owner_id),
        })
    }

    /// On a past date the map shows owners only, so the hover names the owner
    /// of that date. A country that has since died still gets its name.
    fn historical_hover(&self, location_idx: LocationIdx) -> HoverDisplayDataSource {
        let owner = self.owner_at_timeline_date(self.political_fill_source(location_idx));
        if owner.is_dummy() {
            return HoverDisplayDataSource::Clear;
        }

        let Some(identity) = self.country_identity_at_timeline_date(owner) else {
            return HoverDisplayDataSource::Clear;
        };

        HoverDisplayDataSource::HistoricalCountry {
            location_id: location_idx.value(),
            name: OwnedCountryName::new(identity.name, identity.tag, identity.flag),
            dead: self.live_country_of(owner).is_none(),
        }
    }

    fn market_hover(
        &self,
        location_idx: LocationIdx,
        location: &eu5save::models::Location<'_>,
    ) -> Option<HoverDisplayDataSource> {
        let market_id = location.market?;

        Some(HoverDisplayDataSource::Market {
            location_id: location_idx.value(),
            market: market_id,
            stat: match self.shown_price() {
                Some(price) => price_stat(price, location.market),
                None => HoverStatSource::MarketValue {
                    value: self
                        .gamestate()
                        .market_manager
                        .get(market_id)?
                        .market_value(),
                },
            },
        })
    }

    fn country_stat(&self, mode: MapMode, owner_id: CountryId) -> HoverStatSource {
        match mode {
            MapMode::Political => HoverStatSource::None,
            MapMode::Control => {
                // Weighed by development, as in the panels. Land without any has no
                // control to speak of.
                let mut effective = 0.0;
                let mut development = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        effective += location.control * location.development;
                        development += location.development;
                    }
                }

                if development <= 0.0 {
                    HoverStatSource::None
                } else {
                    HoverStatSource::Control {
                        value: effective / development,
                    }
                }
            }
            MapMode::Development => {
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += location.development;
                    }
                }

                HoverStatSource::Development { value: total }
            }
            MapMode::Population => {
                let mut total = 0_u32;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += self.gamestate().location_population(location) as u32;
                    }
                }

                HoverStatSource::Population { value: total }
            }
            MapMode::Markets => HoverStatSource::None,
            MapMode::RgoLevel => {
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += location.rgo_level;
                    }
                }

                HoverStatSource::RgoLevel { value: total }
            }
            MapMode::BuildingLevels => {
                let building_levels = self.get_location_building_levels();
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    if entry.location().owner == owner_id {
                        total += building_levels[entry.idx()];
                    }
                }

                HoverStatSource::BuildingLevels { value: total }
            }
            MapMode::Wealth => {
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += location.possible_tax;
                    }
                }

                HoverStatSource::Wealth { value: total }
            }
            MapMode::UnrealizedTaxBase => {
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += location.possible_tax - location.tax;
                    }
                }

                HoverStatSource::UnrealizedTaxBase { value: total }
            }
            MapMode::Religion => self
                .gamestate()
                .countries
                .get_entry(owner_id)
                .and_then(|country| country.data())
                .and_then(|data| data.primary_religion)
                .map(|religion_id| HoverStatSource::Religion {
                    religion: religion_id,
                })
                .unwrap_or(HoverStatSource::None),
            MapMode::StateEfficacy => {
                let mut total = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        total += location.control * location.development;
                    }
                }

                HoverStatSource::StateEfficacy { value: total }
            }
            MapMode::PopulationGrowth => {
                // Country-wide rate: the change of all land over all people, so large
                // locations weigh more than small ones.
                let mut natural = 0.0;
                let mut population = 0.0;

                for entry in self.gamestate().locations.iter() {
                    let location = entry.location();
                    if location.owner == owner_id {
                        natural += location_natural_change(location);
                        population += self.gamestate().location_population(location);
                    }
                }

                if population <= 0.0 {
                    HoverStatSource::None
                } else {
                    HoverStatSource::PopulationGrowth {
                        value: natural / population,
                    }
                }
            }
        }
    }
}

/// A market without a deficit or a surplus has no price on the map.
fn price_stat(price: &GoodPrice, market: Option<MarketId>) -> HoverStatSource {
    let market = market.and_then(|market| price.markets.get(&market));
    market.map_or(HoverStatSource::None, |market| HoverStatSource::Price {
        value: market.price,
    })
}
