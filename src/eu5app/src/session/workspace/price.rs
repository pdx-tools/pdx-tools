//! What a good costs in each market, and its colors on the map.

use super::*;
use crate::color::Srgb;
use crate::presentation::{GoodRef, GoodRefSource, Present};
use crate::view::MapKey;
use eu5save::models::{BStr, MarketGood};

/// Fewer units than this read as none.
const TRACE: f64 = 0.05;

const CHEAP: Srgb = Srgb([16, 88, 160]);
const AVERAGE: Srgb = Srgb([245, 242, 232]);
const DEAR: Srgb = Srgb([168, 74, 18]);

/// A good in one market, in units of last month before trade
pub(super) struct Balance {
    pub made: f64,
    /// By all but traders and construction, which ask for more than they need
    pub asked: f64,
    /// Asked for beyond what is made there
    pub deficit: f64,
    /// Made there beyond what is asked for
    pub surplus: f64,
}

impl Balance {
    pub(super) fn of(good: &MarketGood) -> Self {
        let made = units_of(good.supplied, |category| category == "Production");
        // The save has a few demands below 0.
        let asked = units_of(good.demanded, is_user).max(0.0);
        let beyond = |units: f64| if units < TRACE { 0.0 } else { units };
        Self {
            made,
            asked,
            deficit: beyond(asked - made),
            surplus: beyond(made - asked),
        }
    }
}

/// The units of the categories that count
pub(super) fn units_of(entries: &[(BStr, f64)], counts: impl Fn(&str) -> bool) -> f64 {
    let counted = entries
        .iter()
        .filter(|(category, _)| counts(category.to_str()));
    counted.map(|(_, units)| units).sum()
}

pub(super) fn is_trader(category: &str) -> bool {
    matches!(category, "Trade" | "BurgherTrades")
}

pub(super) fn is_user(category: &str) -> bool {
    !is_trader(category) && category != "Construction"
}

/// The color of a price by how many times the average it is. Half the average or less
/// is as strong as double or more, and the steps between are even in the logarithm.
pub(super) fn price_color(ratio: f64) -> GpuColor {
    let by = ratio.log2().clamp(-1.0, 1.0);
    let end = if by < 0.0 { CHEAP } else { DEAR };
    let [r, g, b] = std::array::from_fn(|c| {
        let (from, to) = (f64::from(AVERAGE.0[c]), f64::from(end.0[c]));
        (from + (to - from) * by.abs()).round() as u8
    });
    GpuColor::from_rgb(r, g, b)
}

/// A good in a market that does not make just what it asks for
pub(crate) struct MarketPrice {
    /// Ducats a unit
    pub price: f64,
    deficit: f64,
    surplus: f64,
    pub color: GpuColor,
}

/// The price of one good over the world
pub(crate) struct GoodPrice {
    /// The good's key in the game files
    pub good: String,
    /// The good's row in the tables
    row: u32,
    /// What the world's buyers paid for a unit last month, in ducats
    average: f64,
    /// Land of any other market has the color of land that nobody owns.
    pub markets: FxHashMap<MarketId, MarketPrice>,
}

impl Eu5Workspace<'_> {
    /// What the world's buyers paid for a unit of each good last month, in ducats, by
    /// good row. 0 where nobody bought it.
    pub(super) fn average_paid(&self) -> Vec<f64> {
        let rows = self.production_table().good_rows();
        let mut paid = vec![(0.0, 0.0); rows.len()];
        for market in self.gamestate.market_manager.database.values() {
            for good in market.goods {
                let (units, ducats) = &mut paid[rows[good.good.to_str()] as usize];
                *units += good.total_taken;
                *ducats += good.total_taken * good.price;
            }
        }
        let average = |(units, ducats)| if units > 0.0 { ducats / units } else { 0.0 };
        paid.into_iter().map(average).collect()
    }

    /// `None` for a good that the save does not have, or that nobody bought.
    pub(super) fn good_price(&self, key: &str) -> Option<GoodPrice> {
        let row = *self.production_table().good_rows().get(key)?;
        let average = self.average_paid()[row as usize];
        if average <= 0.0 {
            return None;
        }
        let markets = self.gamestate.market_manager.database.iter();
        let markets = markets.filter_map(|(id, market)| {
            let good = market.goods.iter().find(|x| x.good.to_str() == key)?;
            let Balance {
                deficit, surplus, ..
            } = Balance::of(good);
            let price = good.price;
            let market = MarketPrice {
                price,
                deficit,
                surplus,
                color: price_color(price / average),
            };
            (price > 0.0 && deficit + surplus > 0.0).then_some((id, market))
        });
        Some(GoodPrice {
            good: key.to_owned(),
            row,
            average,
            markets: markets.collect(),
        })
    }

    /// The prices that the map shows
    pub(super) fn shown_price(&self) -> Option<&GoodPrice> {
        match &self.shown {
            PreparedMap::Price(price) => Some(price),
            _ => None,
        }
    }

    /// Under a picture of the map: the markets of the world that lack most of the good
    /// and those that have most over
    pub(super) fn price_overlay_data<'a>(&self, price: &GoodPrice) -> OverlayBodyConfigSource<'a> {
        const MAX_ROWS: usize = 10;
        let table = |title: &str, units: fn(&MarketPrice) -> f64| {
            let mut markets: Vec<_> = price.markets.iter().collect();
            markets.retain(|(_, market)| units(market) > 0.0);
            markets.sort_by(|(a_id, a), (b_id, b)| {
                units(b).total_cmp(&units(a)).then_with(|| a_id.cmp(b_id))
            });
            let rows = markets.into_iter().take(MAX_ROWS);
            let rows = rows.filter_map(|(&id, market)| {
                let center = self.gamestate.market_manager.get(id)?.center;
                let float = |value, decimals| TableCellSource::Float { value, decimals };
                Some(vec![
                    TableCellSource::Location(self.gamestate.locations.get(center)?),
                    float(units(market), 1),
                    float(market.price, 2),
                ])
            });
            OverlayTableSource {
                title: Some(title.to_string()),
                headers: ["Market", "Units", "Price"].map(str::to_string).to_vec(),
                rows: rows.collect(),
            }
        };
        OverlayBodyConfigSource {
            left_table: table("Deficit", |market| market.deficit),
            right_table: table("Surplus", |market| market.surplus),
            max_rows: Some(MAX_ROWS as u32),
        }
    }
}

impl Eu5Presenter<'_, '_> {
    /// A good by its key in the game files
    pub(super) fn good_ref(&self, key: &str) -> GoodRef {
        GoodRefSource(GoodName::new(BStr::new(key.as_bytes()))).present(&self.ctx)
    }

    pub(super) fn price_key(&self, price: &GoodPrice) -> MapKey {
        MapKey::Price {
            good: self.good_ref(&price.good),
            row: price.row,
            title: self.overlay_title(),
            average: price.average,
            ramp: [CHEAP, AVERAGE, DEAR],
        }
    }
}
