//! The live map as a [`View`], and back.

use super::price::GoodPrice;
use super::*;
use crate::filter::{
    Filter, FilterSubject, LastingCountry, LastingFilter, LastingSubject, ResolvedFilter,
    find_lasting,
};
use crate::land::LandHistory;
use crate::presentation::Present;
use crate::view::{MapKey, Paint, View};
use eu5save::Eu5Date;
use eu5save::models::RealCountryId;

/// What the colors of a map stand for, with the facts of this save that they show
pub(super) enum PreparedMap {
    Mode(MapMode),
    Land {
        country: LastingCountry,
        history: LandHistory,
    },
    Price(GoodPrice),
}

impl PreparedMap {
    /// The mode whose borders, names, groups and hover the map has
    pub(super) fn mode(&self) -> MapMode {
        match self {
            Self::Mode(mode) => *mode,
            Self::Land { .. } => MapMode::Political,
            Self::Price(_) => MapMode::Markets,
        }
    }

    fn paint(&self) -> Paint {
        match self {
            Self::Mode(mode) => Paint::Mode { mode: *mode },
            Self::Land { country, .. } => Paint::Land {
                country: country.clone(),
            },
            Self::Price(price) => Paint::Price {
                good: price.good.clone(),
            },
        }
    }
}

/// Which save a view was made in
#[derive(Clone, Copy, PartialEq)]
enum Origin {
    /// This one, where an id is always the same country
    ThisSave,
    OfCampaign,
}

impl Eu5Workspace<'_> {
    /// What the map shows now
    pub fn view(&self) -> View {
        View {
            paint: self.shown.paint(),
            date: (!self.is_timeline_live()).then(|| self.timeline_date().into()),
            filter: self.lasting_filter(),
            focus: self
                .selection_state
                .focused_location()
                .map(LocationIdx::value),
        }
    }

    /// Show a view that the map of this save had before, and tell if its filter or its
    /// focus is another than the map had.
    pub fn restore(&mut self, view: &View) -> (MapChange, bool) {
        self.show(view, Origin::ThisSave)
    }

    /// Show a view of another save of the campaign. What this save lacks leaves the
    /// view: a part of the filter, the focus, and the land of a country or the price of a
    /// good for a plain map mode.
    pub fn carry_in(&mut self, view: &View) -> MapChange {
        self.show(view, Origin::OfCampaign).0
    }

    /// Change what the colors stand for, and keep the filter and the focus. What has no
    /// past goes to the date of the save.
    pub fn paint(&mut self, paint: &Paint) -> MapChange {
        self.show_paint(paint, self.timeline_date(), Origin::ThisSave)
    }

    /// The live map always shows something. A paint without a past shows on the date of
    /// the save. Land that the save cannot show is the political map, and such a price the
    /// map of markets.
    fn show_paint(&mut self, paint: &Paint, date: Eu5Date, origin: Origin) -> MapChange {
        let save_date = self.save_date();
        let plain = match paint {
            Paint::Price { .. } => (PreparedMap::Mode(MapMode::Markets), save_date),
            _ => (PreparedMap::Mode(MapMode::Political), date),
        };
        let prepare = |date| Some((self.prepare(paint, date, origin)?, date));
        let (map, date) = prepare(date)
            .or_else(|| prepare(save_date))
            .unwrap_or(plain);
        self.step_timeline_to(date);
        self.set_shown(map)
    }

    /// An equal filter and focus stay as they are, with what a panel points out.
    fn show(&mut self, view: &View, origin: Origin) -> (MapChange, bool) {
        let date = view.date.as_ref().and_then(|date| date.to_date());
        let date = self.clamp_to_timeline(date.unwrap_or(self.save_date()));
        // In the same save, an equal paint has the same facts, so only the date moves.
        let is_step = origin == Origin::ThisSave
            && view.paint == self.shown.paint()
            && self.can_date(self.shown.mode(), date);
        let mut change = if is_step {
            self.set_timeline_date(date)
        } else {
            self.show_paint(&view.paint, date, origin)
        };

        let filter = self.filter_of(&view.filter, origin);
        let focus = view.focus.and_then(|idx| self.location_idx(idx));
        // In the same save, its land can have left the filter on the timeline.
        let focus = focus.filter(|idx| origin == Origin::ThisSave || filter.land.contains(idx));
        let selection = &self.selection_state;
        let is_pick = *selection.filter() != filter.filter || selection.focused_location() != focus;
        if is_pick {
            self.selection_state.set(filter);
            self.selection_state.clear_focus();
            if let Some(focus) = focus {
                self.selection_state.set_focus(focus);
            }
            let picked = self.rebuild_colors();
            change = MapChange {
                dirty: change.dirty | picked.dirty,
                legend: picked.legend,
            };
        }
        (change, is_pick)
    }

    /// Exactly what `paint` asks for on a date of the campaign. `None` when this save
    /// cannot show it: a country that it does not know, land without a dated history, a
    /// good that nobody bought, or a past date of what has no past.
    fn prepare(&self, paint: &Paint, date: Eu5Date, origin: Origin) -> Option<PreparedMap> {
        let map = match paint {
            Paint::Mode { mode } => PreparedMap::Mode(*mode),
            Paint::Land { country } => {
                let id = self.country_finder(origin)(country)?;
                let country = self.lasting_country(id.country_id())?;
                let history = self.land_history(id).filter(LandHistory::can_show)?;
                PreparedMap::Land { country, history }
            }
            Paint::Price { good } => PreparedMap::Price(self.good_price(good)?),
        };
        self.can_date(map.mode(), date).then_some(map)
    }

    fn lasting_country(&self, id: CountryId) -> Option<LastingCountry> {
        let tag = match self.gamestate.countries.get(id) {
            Some(idx) => self.gamestate.countries.index(idx).tag().to_str(),
            None => self.timeline.identities.dead(id)?.tag,
        };
        Some(LastingCountry {
            id: id.into(),
            tag: tag.to_owned(),
        })
    }

    /// Finds the country of a view in this save.
    fn country_finder(
        &self,
        origin: Origin,
    ) -> impl Fn(&LastingCountry) -> Option<RealCountryId> + '_ {
        let game = &self.gamestate;
        let landed: Option<FxHashSet<_>> = (origin == Origin::OfCampaign)
            .then(|| game.locations.iter().map(|x| x.location().owner).collect());
        move |LastingCountry { id, tag }| {
            let found = landed.as_ref().and_then(|landed| {
                let countries = game.countries.iter().filter_map(|entry| {
                    entry.data()?;
                    let id = entry.id();
                    let has_land = landed.contains(&id);
                    Some((id.real_id()?, id.into(), entry.tag().to_str(), has_land))
                });
                find_lasting(countries, *id, tag)
            });
            found.or_else(|| self.known_country(CountryId::new(id.0)))
        }
    }

    fn lasting_filter(&self) -> LastingFilter {
        let game = &self.gamestate;
        let lasting = |subject| {
            Some(match subject {
                FilterSubject::World => LastingSubject::World,
                FilterSubject::Players => LastingSubject::Players,
                FilterSubject::Country(id) => {
                    LastingSubject::Country(self.lasting_country(id.country_id())?)
                }
                FilterSubject::Market(id) => LastingSubject::Market {
                    center: game.market_manager.get(id)?.center.value(),
                },
                FilterSubject::Location(idx) => LastingSubject::Location { idx: idx.value() },
            })
        };
        let parts = self.selection_state.filter().parts().iter();
        LastingFilter(parts.filter_map(|part| part.and_then(lasting)).collect())
    }

    /// A part that is gone from this save leaves the filter, and one without effect on
    /// the date of the map stays.
    fn filter_of(&self, LastingFilter(parts): &LastingFilter, origin: Origin) -> ResolvedFilter {
        let find_country = self.country_finder(origin);
        let find = |subject| {
            Some(match subject {
                LastingSubject::World => FilterSubject::World,
                LastingSubject::Players => {
                    self.players().next()?;
                    FilterSubject::Players
                }
                LastingSubject::Country(country) => FilterSubject::Country(find_country(&country)?),
                LastingSubject::Market { center } => {
                    let mut markets = self.gamestate.market_manager.database.iter();
                    let market = markets.find(|(_, market)| market.center.value() == center);
                    FilterSubject::Market(market?.0)
                }
                LastingSubject::Location { idx } => {
                    FilterSubject::Location(self.location_idx(idx)?)
                }
            })
        };
        let parts = parts.iter().cloned().filter_map(|part| part.and_then(find));
        Filter::new(parts.collect()).resolve(&self.places)
    }
}

impl Eu5Presenter<'_, '_> {
    /// The key of a map whose mode does not say what the colors stand for
    pub fn map_key(&self) -> Option<MapKey> {
        match &self.workspace.shown {
            PreparedMap::Mode(_) => None,
            PreparedMap::Land { history, .. } => self.land_key(history),
            PreparedMap::Price(price) => Some(self.price_key(price)),
        }
    }

    /// What a picture of the map is of
    pub fn overlay_title(&self) -> String {
        match &self.workspace.shown {
            PreparedMap::Mode(mode) => mode.name().to_string(),
            PreparedMap::Land { country, history } => {
                let name = self.workspace.owner_name(history.country);
                let name = name.map_or_else(|| country.tag.clone(), |name| name.present(&self.ctx));
                format!("{name}: territorial changes")
            }
            PreparedMap::Price(price) => format!("{} price", self.good_ref(&price.good).name),
        }
    }
}
