use jomini::common::{Date, PdsDate};
use models::{
    Vic3CountryGraphData, Vic3CountryGraphDataResponse, Vic3GoodPrice, Vic3GraphData, Vic3Metadata,
};
use std::io::Write;
use tsify::{Ts, Tsify};
use vic3save::markets::mean_prices;
use vic3save::savefile::Vic3Country;
use vic3save::stats::{Vic3CountryStatsRateIter, Vic3StatsGDPIter};
use vic3save::{DeserializeVic3, MeltOptions, Vic3Melt};
use vic3save::{FailedResolveStrategy, Vic3Error, Vic3File, savefile::Vic3Save};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::BlobWriter;

mod models;

use crate::models::Vic3GraphResponse;
use crate::models::Vic3MarketResponse;

#[wasm_bindgen(typescript_custom_section)]
const VIC3_DATE_TYPE: &'static str = r#"export type Vic3Date = string;"#;

/// The names of the goods in the order of the game files. A save has only the numbers.
const GOODS: &str = "ammunition small_arms artillery tanks aeroplanes manowars ironclads grain fish \
    fabric wood groceries clothes furniture paper services transportation \
    electricity clippers steamers silk dye sulfur coal iron lead hardwood rubber oil \
    engines steel glass fertilizer tools explosives porcelain meat fruit liquor wine \
    tea coffee sugar tobacco opium automobiles telephones radios luxury_clothes \
    luxury_furniture gold fine_art";

#[derive(Debug)]
pub struct SaveFileImpl {
    save: Vic3Save,
    is_meltable: bool,
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct SaveFile(SaveFileImpl);

pub fn to_json_value<T: serde::ser::Serialize + ?Sized>(value: &T) -> JsValue {
    let serializer = serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true);
    value.serialize(&serializer).unwrap()
}

#[wasm_bindgen]
impl SaveFile {
    pub fn metadata(&self) -> Result<Ts<Vic3Metadata>, JsError> {
        Ok(self.0.metadata().into_ts()?)
    }
    pub fn get_countries_stats(&self) -> Result<Ts<Vic3CountryGraphDataResponse>, JsError> {
        Vic3CountryGraphDataResponse {
            data: self.0.get_countries_stats(),
        }
        .into_ts()
        .map_err(JsError::from)
    }

    pub fn get_country_stats(&self, tag: &str) -> Result<Ts<Vic3GraphResponse>, JsError> {
        let country = self
            .0
            .save
            .get_country(tag)
            .ok_or_else(|| JsError::new(&format!("unknown country tag: {tag}")))?;
        Vic3GraphResponse {
            data: self.0.country_stats(country),
        }
        .into_ts()
        .map_err(JsError::from)
    }
    pub fn get_country_goods_prices(&self, tag: &str) -> Result<Ts<Vic3MarketResponse>, JsError> {
        let country = self
            .0
            .save
            .get_country(tag)
            .ok_or_else(|| JsError::new(&format!("unknown country tag: {tag}")))?;
        let prices = self.0.get_country_goods_prices(country);
        Ok(Vic3MarketResponse { prices }.into_ts()?)
    }
}

impl SaveFileImpl {
    pub fn metadata(&self) -> Vic3Metadata {
        Vic3Metadata {
            date: self.save.meta_data.game_date,
            is_meltable: self.is_meltable(),
            last_played_tag: self.save.get_last_played_country().definition.clone(),
            available_tags: self.get_available_tags(),
        }
    }

    fn get_available_tags(&self) -> Vec<String> {
        self.save
            .country_manager
            .database
            .values()
            .filter_map(|country| country.as_ref())
            .map(|x| x.definition.clone())
            .collect()
    }

    /// The mean of what the country's buildings paid and earned that trade one good alone
    pub fn get_country_goods_prices(&self, country: &Vic3Country) -> Vec<Vic3GoodPrice> {
        let trades = self
            .save
            .building_manager
            .database
            .values()
            .flatten()
            .filter(|b| country.states.contains(&b.state))
            .flat_map(|b| b.trades());
        let mut goods_prices_vec: Vec<_> = mean_prices(trades)
            .into_iter()
            .map(|(good, price)| Vic3GoodPrice {
                good: GOODS
                    .split(' ')
                    .nth(good.value() as usize)
                    .unwrap_or("unknown_good")
                    .to_owned(),
                price,
            })
            .collect();
        goods_prices_vec.sort_by(|a, b| a.good.cmp(&b.good));
        goods_prices_vec
    }

    pub fn get_countries_stats(&self) -> Vec<Vic3CountryGraphData> {
        self.save
            .country_manager
            .database
            .values()
            .filter_map(|c| c.as_ref())
            .map(|country| Vic3CountryGraphData {
                tag: country.definition.clone(),
                stats: self.country_stats(country),
            })
            .collect()
    }

    fn country_stats(&self, country: &Vic3Country) -> Vec<Vic3GraphData> {
        let gdp_line = || country.gdp.iter();
        let pop_line = || country.pop_statistics.trend_population.iter();

        if Vic3CountryStatsRateIter::new(pop_line(), 365)
            .next()
            .is_none()
        {
            let annual_gdp_line =
                || gdp_line().zip_aligned(Vic3CountryStatsRateIter::new(gdp_line(), 365));

            return annual_gdp_line()
                .zip_aligned(country.avgsoltrend.iter())
                .zip_aligned(country.gdp.gdp_growth())
                .map(
                    |(date, (((gdp, _gdp_growth_marker), sol), gdp_growth))| Vic3GraphData {
                        gdp: gdp / 1_000_000.0,
                        gdpc: None,
                        pop: None,
                        date: Date::from_ymd(date.year(), date.month(), date.day())
                            .iso_8601()
                            .to_string(),
                        sol,
                        gdp_growth,
                        gdpc_growth: None,
                    },
                )
                .collect();
        }

        let sol_line = country.avgsoltrend.iter();
        let gdpc_line = || {
            pop_line()
                .zip_aligned(gdp_line())
                .map(|(date, (pop, gdp))| (date, (gdp / (pop / 100_000.0))))
        };
        let gdpc_growth = Vic3StatsGDPIter::new(gdpc_line());
        let pop_growth = Vic3CountryStatsRateIter::new(pop_line(), 365);
        gdp_line()
            .zip_aligned(sol_line)
            .zip_aligned(gdpc_line())
            .zip_aligned(country.gdp.gdp_growth())
            .zip_aligned(gdpc_growth)
            // Unused for now but StatsRateIter ensure only 1 data point per year. Which makes the table of managable length
            .zip_aligned(pop_growth)
            .flat()
            .map(
                |(date, [gdp, sol, gdpc, gdp_growth, gdpc_growth, _pop_growth])| Vic3GraphData {
                    gdp: gdp / 1000000.0,
                    gdpc: Some(gdpc),
                    pop: Some(gdp / gdpc),
                    date: Date::from_ymd(date.year(), date.month(), date.day())
                        .iso_8601()
                        .to_string(),
                    sol,
                    gdp_growth,
                    gdpc_growth: Some(gdpc_growth),
                },
            )
            .collect()
    }

    fn is_meltable(&self) -> bool {
        self.is_meltable
    }
}

fn _parse_save(data: &[u8]) -> Result<SaveFile, Vic3Error> {
    let file = Vic3File::from_slice(data)?;
    let save: Vic3Save = (&file).deserialize(wasm_tokens::get_tokens())?;

    Ok(SaveFile(SaveFileImpl {
        save,
        is_meltable: file.header().kind().is_binary(),
    }))
}

#[wasm_bindgen]
pub fn parse_save(data: &[u8]) -> Result<SaveFile, JsError> {
    let s = _parse_save(data)?;
    Ok(s)
}

fn _melt(data: &[u8], out: &mut impl Write) -> Result<(), Vic3Error> {
    let file = Vic3File::from_slice(data)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    (&file).melt(options, wasm_tokens::get_tokens(), out)?;
    Ok(())
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<web_sys::Blob, JsError> {
    let mut out = BlobWriter::new();
    _melt(data, &mut out)?;
    Ok(out.finish()?)
}
