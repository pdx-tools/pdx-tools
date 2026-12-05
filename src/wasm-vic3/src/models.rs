#![allow(nonstandard_style)]
#![allow(clippy::empty_docs)]

use serde::Serialize;
use tsify::Tsify;
use vic3save::Vic3Date;

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3Metadata {
    pub date: Vic3Date,
    pub is_meltable: bool,
    pub last_played_tag: String,
    pub available_tags: Vec<String>,
    /// The game version that wrote the save
    pub version: String,
    /// The version (major.minor) of the asset bundle that matches the save
    pub bundle_version: Option<String>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3MarketResponse {
    pub prices: Vec<Vic3GoodPrice>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3GoodPrice {
    pub good: String,
    pub price: f64,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3GraphResponse {
    pub data: Vec<Vic3GraphData>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3GraphData {
    pub date: String,
    pub gdp: f64,
    pub sol: f64,
    pub pop: Option<f64>,
    pub gdpc: Option<f64>,
    pub gdp_growth: f64,
    pub gdpc_growth: Option<f64>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3CountryGraphDataResponse {
    pub data: Vec<Vic3CountryGraphData>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vic3CountryGraphData {
    pub tag: String,
    pub stats: Vec<Vic3GraphData>,
}

#[derive(Tsify, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LandedCountries {
    pub countries: Vec<vic3app::CountryDisplay>,
}
