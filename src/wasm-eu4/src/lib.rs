use crate::models::{
    CountriesCasualties, CountriesExpenses, CountriesIncome, CountryCultures, CountryInfoList,
    CountryLeaders, CountryStateDetailsList, CountryTags, CountryWars, Estates, GreatPowers,
    IdeaGroups, LocalizedTags, OptionalCountryTag, OwnedDevelopmentStatesList, PlayerHistories,
    Players, ProvinceList, RunningMonarchs, SingleCountryWarCasualtiesList, StringList, Wars,
};
use eu4app::{
    AchievementsScore, CountryAdvisors, CountryDetails, CountryHistory, CountryInstitution,
    CountryLand, CountryMana, CountryReligions, CountryStat, Eu4Workspace, HealthData,
    LocalizedLedger, MapBorders, MapPayload, MapPayloadKind, MapQuickTipPayload, ProvinceColors,
    ProvinceDetails, ProvinceDevDensity, Reparse, RootTree, SaveInfo, StatBreakdown, TagFilter,
    TimelineData, TimelineKind, WarInfo,
};
use eu4game::{
    Eu4GameError,
    game::{self, Game, Release},
    shared::Eu4Parser,
};
use eu4save::{
    CountryTag, Eu4Error, Eu4File, FailedResolveStrategy, MeltOptions, PdsDate, ProvinceId,
    models::Meta, query::SaveCountry,
};
use models::{CountriesManaExpenditure, CountryDevEfficiencies};
use std::{collections::HashMap, io::Write};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::BlobWriter;

/// A country tag from the UI. A tag that names no country in the save, like
/// the player of a save without the player's country, is an error rather
/// than a panic.
fn parse_tag(tag: &str) -> Result<CountryTag, JsError> {
    tag.parse()
        .map_err(|_| JsError::new(&format!("{tag} is not a country tag")))
}

fn save_country<'a>(ws: &'a Eu4Workspace, tag: &str) -> Result<SaveCountry<'a>, JsError> {
    let tag = parse_tag(tag)?;
    ws.query()
        .save_country(&tag)
        .ok_or_else(|| JsError::new(&format!("Country {tag} is not in the save")))
}

/// A save that does not parse. When the file is at fault, the error tells the
/// user why and is named for it, so the app shows it and does not report it.
fn parse_error(error: Eu4GameError, data: &[u8]) -> JsError {
    let Some(fault) = error.save_file_error(data) else {
        return JsError::from(error);
    };

    let js = JsError::new(&fault.to_string());
    JsValue::from(js.clone())
        .unchecked_ref::<js_sys::Error>()
        .set_name(fault.name());
    js
}

fn into_ts<T>(value: T) -> Result<Ts<T>, JsError>
where
    T: serde::Serialize + Tsify,
{
    value.into_ts().map_err(JsError::from)
}

fn option_into_ts<T>(value: Option<T>) -> Result<Option<Ts<T>>, JsError>
where
    T: serde::Serialize + Tsify,
{
    value.map(into_ts).transpose()
}

mod analysis;
mod models;

#[wasm_bindgen(typescript_custom_section)]
const COUNTRY_TAG_TYPE: &'static str = r#"export type CountryTag = string;"#;
#[wasm_bindgen(typescript_custom_section)]
const EU4_DATE_TYPE: &'static str = r#"export type Eu4Date = string;"#;
#[wasm_bindgen(typescript_custom_section)]
const PROVINCE_ID_TYPE: &'static str = r#"export type ProvinceId = number;"#;

#[wasm_bindgen]
#[derive(Debug)]
pub struct SaveFile {
    ws: Eu4Workspace<'static>,
}

#[wasm_bindgen]
impl SaveFile {
    pub fn reparse(
        &mut self,
        playthrough: &str,
        save_data: Vec<u8>,
    ) -> Result<Ts<Reparse>, JsError> {
        into_ts(
            self.ws
                .reparse(playthrough, &save_data, wasm_tokens::get_tokens())
                .map_err(|e| parse_error(e, &save_data))?,
        )
    }

    pub fn get_meta_raw(&self) -> Result<Ts<Meta>, JsError> {
        Ok(self.ws.meta().into_ts()?)
    }

    pub fn savefile_warnings(&self) -> Result<Ts<StringList>, JsError> {
        into_ts(self.ws.warnings().into())
    }

    pub fn get_annual_income_ledger(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<LocalizedLedger>, JsError> {
        into_ts(self.ws.income_ledger(&payload.to_rust()?))
    }

    pub fn get_annual_nation_size_ledger(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<LocalizedLedger>, JsError> {
        into_ts(self.ws.nation_size_ledger(&payload.to_rust()?))
    }

    pub fn get_annual_score_ledger(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<LocalizedLedger>, JsError> {
        into_ts(self.ws.score_ledger(&payload.to_rust()?))
    }

    pub fn get_annual_inflation_ledger(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<LocalizedLedger>, JsError> {
        into_ts(self.ws.inflation_ledger(&payload.to_rust()?))
    }

    pub fn get_achievements(&self) -> Result<Ts<AchievementsScore>, JsError> {
        into_ts(self.ws.achievements())
    }

    pub fn get_starting_country(&self) -> Result<Ts<OptionalCountryTag>, JsError> {
        into_ts(self.ws.starting_country().into())
    }

    pub fn get_start_date(&self) -> String {
        self.ws.start_date().iso_8601().to_string()
    }

    pub fn get_total_days(&self) -> i32 {
        self.ws.total_days()
    }

    pub fn days_to_date(&self, days: f64) -> String {
        self.ws.date_at(days as i32).iso_8601().to_string()
    }

    pub fn get_players(&self) -> Result<Ts<Players<'static>>, JsError> {
        let players = Players(self.ws.players()).into_ts()?;
        Ok(Ts::new_unchecked(players.into()))
    }

    pub fn get_player_histories(&self) -> Result<Ts<PlayerHistories>, JsError> {
        into_ts(self.ws.player_histories().into())
    }

    pub fn get_lucky_countries(&self) -> Result<Ts<LocalizedTags>, JsError> {
        into_ts(self.ws.lucky_countries().into())
    }

    pub fn get_great_powers(&self) -> Result<Ts<GreatPowers>, JsError> {
        into_ts(self.ws.great_powers().into())
    }

    pub fn get_alive_countries(&self) -> Result<Ts<CountryTags>, JsError> {
        into_ts(self.ws.alive_countries().into())
    }

    pub fn localize_country(&self, tag: &str) -> Result<String, JsError> {
        Ok(self.ws.localize_country(parse_tag(tag)?))
    }

    pub fn save_info(&self) -> Result<Ts<SaveInfo>, JsError> {
        into_ts(self.ws.info())
    }

    pub fn get_provinces(&self, payload: Ts<TagFilter>) -> Result<Ts<ProvinceList>, JsError> {
        into_ts(self.ws.provinces(&payload.to_rust()?).into())
    }

    pub fn chart_countries(
        &self,
        payload: Ts<TagFilter>,
        limit: usize,
    ) -> Result<Ts<eu4app::analysis::ChartCountries>, JsError> {
        into_ts(self.ws.chart_countries(&payload.to_rust()?, limit))
    }

    pub fn get_health(&self, payload: Ts<TagFilter>) -> Result<Ts<HealthData>, JsError> {
        into_ts(self.ws.health(&payload.to_rust()?))
    }

    pub fn get_countries(&self) -> Result<Ts<CountryInfoList>, JsError> {
        into_ts(self.ws.countries().into())
    }

    pub fn get_country(&self, tag: &str) -> Result<Ts<CountryDetails>, JsError> {
        into_ts(self.ws.country_details(save_country(&self.ws, tag)?))
    }

    pub fn get_country_mana(&self, tag: &str) -> Result<Ts<CountryMana>, JsError> {
        into_ts(self.ws.country_mana(save_country(&self.ws, tag)?))
    }

    pub fn get_countries_income(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountriesIncome>, JsError> {
        into_ts(self.ws.countries_income(&payload.to_rust()?).into())
    }

    pub fn get_countries_expenses(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountriesExpenses>, JsError> {
        into_ts(self.ws.countries_expenses(&payload.to_rust()?).into())
    }

    pub fn get_countries_total_expenses(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountriesExpenses>, JsError> {
        into_ts(self.ws.countries_total_expenses(&payload.to_rust()?).into())
    }

    pub fn get_dev_efficiency(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountryDevEfficiencies>, JsError> {
        into_ts(self.ws.dev_efficiency(&payload.to_rust()?).into())
    }

    pub fn get_countries_mana(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountriesManaExpenditure>, JsError> {
        into_ts(self.ws.countries_mana(&payload.to_rust()?).into())
    }

    pub fn get_province_development_density(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<ProvinceDevDensity>, JsError> {
        into_ts(self.ws.development_density(&payload.to_rust()?))
    }

    pub fn geographical_development(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<RootTree>, JsError> {
        into_ts(self.ws.geographical_development(&payload.to_rust()?))
    }

    pub fn get_province_details(
        &self,
        province_id: u16,
    ) -> Result<Option<Ts<ProvinceDetails>>, JsError> {
        let id = ProvinceId::new(province_id);
        option_into_ts(self.ws.province_details(id))
    }

    pub fn owned_development_states(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<OwnedDevelopmentStatesList>, JsError> {
        into_ts(self.ws.owned_development_states(&payload.to_rust()?).into())
    }

    pub fn get_country_rulers(&self, tag: &str) -> Result<Ts<RunningMonarchs>, JsError> {
        into_ts(self.ws.country_rulers(save_country(&self.ws, tag)?).into())
    }

    pub fn get_country_advisors(&self, tag: &str) -> Result<Ts<CountryAdvisors>, JsError> {
        into_ts(self.ws.country_advisors(save_country(&self.ws, tag)?))
    }

    pub fn get_country_history(&self, tag: &str) -> Result<Option<Ts<CountryHistory>>, JsError> {
        let country = self.ws.query().save_country(&parse_tag(tag)?);
        option_into_ts(country.and_then(|c| self.ws.country_history(c)))
    }

    pub fn get_country_institutions(
        &self,
        tag: &str,
        country_adjustment: f64,
        expand_infrastructure_cost: Option<i32>,
        edict: bool,
        adjustments: JsValue,
    ) -> Result<Ts<CountryInstitution>, JsError> {
        let adjustments: HashMap<ProvinceId, f64> = serde_wasm_bindgen::from_value(adjustments)?;
        into_ts(self.ws.country_institutions(
            save_country(&self.ws, tag)?,
            country_adjustment,
            expand_infrastructure_cost,
            edict,
            &adjustments,
        ))
    }

    /// What makes up the cost to develop an owned province, with the user's
    /// adjustments of the country and the province
    pub fn get_province_development_cost(
        &self,
        province_id: u16,
        country_adjustment: f64,
        adjustment: Option<f64>,
    ) -> Result<Option<Ts<StatBreakdown>>, JsError> {
        let id = ProvinceId::new(province_id);
        let resolver = self.ws.modifiers();
        option_into_ts(resolver.development_cost_breakdown(id, country_adjustment, adjustment))
    }

    /// What makes up a stat of a country, like its land morale
    pub fn get_country_stat(
        &self,
        tag: &str,
        stat: Ts<CountryStat>,
    ) -> Result<Option<Ts<StatBreakdown>>, JsError> {
        let resolver = self.ws.modifiers();
        option_into_ts(resolver.country_stat_breakdown(parse_tag(tag)?, stat.to_rust()?))
    }

    pub fn get_country_province_religion(
        &self,
        tag: &str,
    ) -> Result<Ts<CountryReligions>, JsError> {
        into_ts(self.ws.country_religions(parse_tag(tag)?))
    }

    pub fn get_country_province_culture(&self, tag: &str) -> Result<Ts<CountryCultures>, JsError> {
        into_ts(self.ws.country_cultures(parse_tag(tag)?).into())
    }

    pub fn get_country_leaders(&self, tag: &str) -> Result<Ts<CountryLeaders>, JsError> {
        into_ts(self.ws.country_leaders(save_country(&self.ws, tag)?).into())
    }

    pub fn get_country_states(&self, tag: &str) -> Result<Ts<CountryStateDetailsList>, JsError> {
        into_ts(self.ws.country_states(save_country(&self.ws, tag)?).into())
    }

    pub fn get_country_estates(&self, tag: &str) -> Result<Ts<Estates<'static>>, JsError> {
        let estates = self.ws.country_estates(save_country(&self.ws, tag)?);
        let estates = Estates(estates).into_ts()?;
        Ok(Ts::new_unchecked(estates.into()))
    }

    pub fn get_nation_idea_groups(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<IdeaGroups>, JsError> {
        into_ts(self.ws.idea_groups(&payload.to_rust()?).into())
    }

    pub fn map_colors(&self, payload: Ts<MapPayload>) -> Result<Vec<u8>, JsError> {
        Ok(self.ws.map_colors(&payload.to_rust()?))
    }

    /// The map's location arrays with these colors, which have RGBA for each
    /// province in color index order. `lit` are the provinces to outline.
    pub fn paint_provinces(
        &self,
        primary: &[u8],
        secondary: &[u8],
        country: &[u8],
        borders: Ts<MapBorders>,
        lit: Vec<u16>,
    ) -> Result<Vec<u32>, JsError> {
        let size = self.ws.color_index().len() * 4;
        if [primary, secondary, country]
            .iter()
            .any(|x| x.len() != size)
        {
            return Err(JsError::new("the colors are not those of this map"));
        }
        let colors = ProvinceColors {
            primary,
            secondary,
            country,
        };
        let lit: Vec<_> = lit.into_iter().map(ProvinceId::new).collect();
        let arrays = self.ws.paint_provinces(colors, borders.to_rust()?, &lit);
        Ok(arrays.as_data().to_vec())
    }

    pub fn get_timeline(&self, kind: Ts<TimelineKind>) -> Result<Ts<TimelineData>, JsError> {
        into_ts(self.ws.timeline(kind.to_rust()?))
    }

    pub fn timeline_advance(
        &mut self,
        kind: Ts<TimelineKind>,
        day: i32,
    ) -> Result<TimelapseItem, JsError> {
        Ok(TimelapseItem(
            self.ws.timeline_advance(kind.to_rust()?, day),
        ))
    }

    pub fn map_quick_tip(
        &self,
        province_id: u16,
        payload: Ts<MapPayloadKind>,
        days: Option<i32>,
    ) -> Result<Option<Ts<MapQuickTipPayload>>, JsError> {
        let id = ProvinceId::new(province_id);
        option_into_ts(self.ws.map_quick_tip(id, payload.to_rust()?, days))
    }

    pub fn initial_map_position(&self) -> js_sys::Uint16Array {
        let (x, y) = self.ws.initial_map_position();
        js_sys::Uint16Array::from(&[x, y][..])
    }

    pub fn map_position_of_tag(&self, tag: &str) -> Result<js_sys::Uint16Array, JsError> {
        let (x, y) = self.ws.map_position_of(parse_tag(tag)?);
        Ok(js_sys::Uint16Array::from(&[x, y][..]))
    }

    pub fn province_id_to_color_index(&self) -> Vec<u16> {
        self.ws.color_index().to_vec()
    }

    pub fn map_position_of_province(&self, id: u16) -> Option<js_sys::Uint16Array> {
        let (x, y) = self.ws.map_position_of_province(ProvinceId::new(id))?;
        Some(js_sys::Uint16Array::from(&[x, y][..]))
    }

    pub fn matching_countries(&self, payload: Ts<TagFilter>) -> Result<Ts<LocalizedTags>, JsError> {
        into_ts(self.ws.matching_countries(&payload.to_rust()?).into())
    }

    pub fn countries_war_losses(
        &self,
        payload: Ts<TagFilter>,
    ) -> Result<Ts<CountriesCasualties>, JsError> {
        into_ts(self.ws.war_losses(&payload.to_rust()?).into())
    }

    pub fn wars(&self, payload: Ts<TagFilter>) -> Result<Ts<Wars>, JsError> {
        into_ts(self.ws.wars(&payload.to_rust()?).into())
    }

    /// The wars of a country, by the tag it holds in this save.
    pub fn country_wars(&self, tag: &str) -> Result<Ts<CountryWars>, JsError> {
        into_ts(self.ws.country_wars(parse_tag(tag)?).into())
    }

    pub fn country_land(&self, tag: &str) -> Result<Ts<CountryLand>, JsError> {
        into_ts(self.ws.country_land(parse_tag(tag)?))
    }

    pub fn get_country_casualties(
        &self,
        tag: &str,
    ) -> Result<Ts<SingleCountryWarCasualtiesList>, JsError> {
        into_ts(self.ws.country_casualties(parse_tag(tag)?).into())
    }

    pub fn get_war(&self, war_name: &str) -> Result<Option<Ts<WarInfo>>, JsError> {
        option_into_ts(self.ws.war(war_name))
    }
}

#[wasm_bindgen]
#[derive(Debug, Clone)]
pub struct TimelapseItem(eu4app::TimelapseItem);

#[wasm_bindgen]
impl TimelapseItem {
    #[wasm_bindgen(getter)]
    pub fn days(&self) -> i32 {
        self.0.days
    }

    #[wasm_bindgen(getter)]
    pub fn layers(&self) -> usize {
        self.0.layers
    }

    pub fn data(self) -> Vec<u8> {
        self.0.data
    }
}

/// What the map needs to know of EU4 to draw it
#[derive(Debug, Clone, Copy, serde::Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu4MapSettings {
    pub width: u32,
    pub height: u32,
    pub zooms: Eu4MapZooms,
}

#[derive(Debug, Clone, Copy, serde::Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu4MapZooms {
    pub borders: f32,
    pub jump_below: f32,
    pub jump: f32,
}

#[wasm_bindgen]
pub fn map_settings() -> Result<Ts<Eu4MapSettings>, JsError> {
    into_ts(Eu4MapSettings {
        width: 5632,
        height: 2048,
        // Provinces are larger on the map than EU5's locations, and the map
        // is a third of the size.
        zooms: Eu4MapZooms {
            borders: 0.8,
            jump_below: 1.0,
            jump: 2.0,
        },
    })
}

/// The release whose assets show a save, by its directory in
/// assets/game/eu4. Read without a full parse, so that the assets can load
/// while the save is parsed.
#[wasm_bindgen]
pub fn save_release(data: &[u8]) -> Result<String, JsError> {
    wasm_pdx_core::console_error_panic_hook::set_once();
    let tokens = wasm_tokens::get_tokens();
    let meta = eu4game::shared::parse_meta(data, tokens).map_err(|e| parse_error(e, data))?;
    Ok(release(&meta)?.name.to_string())
}

fn release(meta: &Meta) -> Result<&'static Release, JsError> {
    game::save_release(meta)
        .ok_or_else(|| JsError::new("EU4 assets not found, have you forgot to compile assets"))
}

/// The campaign and date of a save, for the campaign timeline.
#[derive(Debug, serde::Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct SaveIdentity {
    playthrough_id: String,
    date: eu4save::Eu4Date,
}

/// Read the exact campaign of a save without a full parse.
#[wasm_bindgen]
pub fn read_save_identity(data: &[u8]) -> Result<Ts<SaveIdentity>, JsError> {
    wasm_pdx_core::console_error_panic_hook::set_once();
    let tokens = wasm_tokens::get_tokens();
    let meta = eu4game::shared::parse_meta(data, tokens).map_err(|e| parse_error(e, data))?;
    into_ts(SaveIdentity {
        playthrough_id: eu4game::shared::read_playthrough_id(data, tokens)?,
        date: meta.date,
    })
}

/// Parse a save. `game_data` and `province_id_to_color_index` are assets of
/// its [`save_release`].
#[wasm_bindgen]
pub fn parse_save(
    save_data: Vec<u8>,
    game_data: Vec<u8>,
    province_id_to_color_index: Vec<u16>,
) -> Result<SaveFile, JsError> {
    let tokens = wasm_tokens::get_tokens();
    let out = Eu4Parser::new()
        .parse_with(&save_data, tokens)
        .map_err(|e| parse_error(e, &save_data))?;

    let game = Game::from_compressed(release(&out.save.meta)?, &game_data)?;
    Ok(SaveFile {
        ws: Eu4Workspace::new(out.save, out.encoding, game, province_id_to_color_index),
    })
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<web_sys::Blob, JsError> {
    let mut out = BlobWriter::new();
    _melt(data, &mut out)?;
    Ok(out.finish()?)
}

fn _melt(data: &[u8], out: &mut impl Write) -> Result<(), Eu4Error> {
    // A Zstd stream holds a save without a zip, which may be binary, so it is
    // parsed like any other save.
    let inflated;
    let data = if pdx_zstd::is_zstd_compressed(data) {
        inflated = pdx_zstd::decode_all(data)
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e.to_string()))?;
        &inflated
    } else {
        data
    };

    let file = Eu4File::from_slice(data)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    file.melt(options, wasm_tokens::get_tokens(), out)?;
    Ok(())
}
