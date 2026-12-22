use crate::models::{
    CountriesCasualties, CountriesExpenses, CountriesIncome, CountryCultures, CountryInfoList,
    CountryLeaders, CountryStateDetailsList, CountryTags, CountryWars, Estates, GreatPowers,
    IdeaGroups, LocalizedTags, OptionalCountryTag, OwnedDevelopmentStatesList, PlayerHistories,
    Players, ProvinceList, ProvincePlaces, RunningMonarchs, SingleCountryWarCasualtiesList,
    StringList, Wars,
};
use eu4app::analysis::save_tree::HistorySignature;
use eu4app::{
    AchievementsScore, CountryAdvisors, CountryDetails, CountryHistory, CountryInstitution,
    CountryMana, CountryReligions, CountryStat, Eu4Workspace, HealthData, LocalizedLedger,
    MapPayload, MapPayloadKind, MapQuickTipPayload, ProvinceDetails, ProvinceDevDensity, RootTree,
    SaveInfo, StatBreakdown, TagFilter, TimelineData, TimelineKind, WarInfo,
};
use eu4game::{
    Eu4GameError,
    game::Game,
    shared::{Eu4Parser, Eu4SaveOutput},
};
use eu4save::{
    CountryTag, Eu4Error, Eu4File, FailedResolveStrategy, MeltOptions, PdsDate, ProvinceId,
    models::Meta,
    query::{Query, SaveCountry},
};
use models::{CountriesManaExpenditure, CountryDevEfficiencies};
use std::{
    collections::HashMap,
    io::{Read, Write},
};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::{BlobReader, BlobWriter, read_blob_start};
use web_sys::Blob;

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

    named_error(&fault.to_string(), fault.name())
}

fn named_error(message: &str, name: &str) -> JsError {
    let js = JsError::new(message);
    JsValue::from(js.clone())
        .unchecked_ref::<js_sys::Error>()
        .set_name(name);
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
mod tokens;

pub use tokens::*;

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
    /// Parse a newer save of the campaign.
    pub fn parse_next(&self, save: &Blob) -> Result<SaveFile, JsError> {
        let parsed = parse(save, Eu4Parser::new().with_any_size(true))?;
        Ok(SaveFile {
            ws: self.ws.next(parsed),
        })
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

    pub fn province_places(&self, ids: Vec<u16>) -> Result<Ts<ProvincePlaces>, JsError> {
        let ids: Vec<_> = ids.into_iter().map(ProvinceId::new).collect();
        into_ts(self.ws.province_places(&ids).into())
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

    pub fn get_timeline(&self, kind: Ts<TimelineKind>) -> Result<Ts<TimelineData>, JsError> {
        into_ts(self.ws.timeline(kind.to_rust()?))
    }

    pub fn timeline_cursor(&self, kind: Ts<TimelineKind>) -> Result<TimelineCursor, JsError> {
        let cursor = self.ws.timeline_cursor(kind.to_rust()?);
        let cursor = unsafe {
            std::mem::transmute::<eu4app::TimelineCursor<'_>, eu4app::TimelineCursor<'static>>(
                cursor,
            )
        };
        Ok(TimelineCursor(cursor))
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
#[derive(Debug)]
pub struct TimelineCursor(eu4app::TimelineCursor<'static>);

#[wasm_bindgen]
impl TimelineCursor {
    pub fn advance_to(&mut self, day: i32) -> TimelapseItem {
        TimelapseItem(self.0.advance_to(day))
    }

    pub fn parts(&self) -> usize {
        self.0.parts()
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

    pub fn data(self) -> Vec<u8> {
        self.0.data
    }
}

/// Where the parser gets the bytes of a save that JavaScript has as a `Blob`.
enum Source {
    /// All of it, as the entries of a ZIP are listed at its end
    Zip(Vec<u8>),
    /// A part at a time, as a save that is not a ZIP can have 500 MB
    Stream(Box<dyn Read>),
}

fn open(save: &Blob) -> Result<Source, Eu4GameError> {
    let start = read_blob_start(save, 6)?;
    let is_zstd = pdx_zstd::is_zstd_compressed(&start);
    if !is_zstd && start != b"EU4txt" && start != b"EU4bin" {
        return Ok(Source::Zip(read_blob_start(save, u64::MAX)?));
    }
    let reader = BlobReader::streaming(save.clone())?;
    let size = reader.size();
    let reader = rawzip::RangeReader::new(reader, 0..size);
    Ok(Source::Stream(if is_zstd {
        Box::new(pdx_zstd::Decoder::new(reader)?)
    } else {
        Box::new(reader)
    }))
}

#[wasm_bindgen]
pub fn parse_meta(save: &Blob) -> Result<Ts<eu4save::models::Meta>, JsError> {
    wasm_pdx_core::console_error_panic_hook::set_once();
    let tokens = tokens::get_tokens();
    let meta = match open(save)? {
        Source::Zip(data) => {
            eu4game::shared::parse_meta(&data, tokens).map_err(|e| parse_error(e, &data))?
        }
        Source::Stream(mut reader) => eu4game::shared::stream_meta(&mut reader, tokens)?,
    };
    into_ts(meta)
}

/// What one read of a local save finds, and a copy of the save.
#[derive(Debug, serde::Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct LocalSave {
    playthrough_id: String,
    date: eu4save::Eu4Date,
    /// The tag of the player's country
    tag: String,
    /// The name of the player's country, in the language of the game
    country: String,
    /// The hash of the content, as an upload of the save has it
    hash: String,
    history: HistorySignature,
    /// The save with Zstd compression, as a ZIP or as a stream
    #[serde(serialize_with = "bytes")]
    #[tsify(type = "Uint8Array<ArrayBuffer>")]
    copy: Vec<u8>,
}

fn bytes<S: serde::Serializer>(data: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_bytes(data)
}

/// The Zstd level of the browser's copies. Level 7 takes twice as long, and its
/// copies are a sixth smaller.
const COPY_LEVEL: i32 = 3;

fn not_a_save(error: Eu4GameError) -> JsError {
    named_error(&error.to_string(), "SaveParseError")
}

/// Read a save, or give nothing when it is not of the `wanted` playthrough,
/// which a small part of a save tells. The error of a file that is no save, or
/// not all of one, is named `SaveParseError`. Others tell nothing of the save.
#[wasm_bindgen]
pub fn read_local_save(
    save: &Blob,
    wanted: Option<String>,
) -> Result<Option<Ts<LocalSave>>, JsError> {
    wasm_pdx_core::console_error_panic_hook::set_once();
    let tokens = tokens::get_tokens();
    let mut source = open(save)?;
    if let Some(wanted) = wanted {
        let playthrough_id = match &mut source {
            Source::Zip(data) => eu4game::shared::read_playthrough_id(data, tokens),
            Source::Stream(reader) => {
                let id = eu4game::shared::stream_playthrough_id(reader, tokens);
                source = open(save)?;
                id
            }
        };
        // The full read below tells why one can't be read.
        if playthrough_id.is_ok_and(|x| x != wanted) {
            return Ok(None);
        }
    }

    let mut parser = Eu4Parser::new();
    parser.with_hash(true);
    let (parsed, copy) = match source {
        Source::Zip(data) => parser
            .parse_and_copy(data, COPY_LEVEL, tokens)
            .map_err(not_a_save)?,
        Source::Stream(reader) => {
            let parse = |reader: &mut dyn Read| parser.parse_stream(reader, tokens);
            // It reads the file to its end, so it fails when that can't be read.
            let (parsed, copy) = pdx_save_codec::copy_stream(reader, COPY_LEVEL, parse)?;
            (parsed.map_err(not_a_save)?, copy)
        }
    };
    let history = HistorySignature::from_save(&parsed.save);
    let query = Query::from_save(parsed.save);
    let meta = &query.save().meta;
    let local = LocalSave {
        playthrough_id: eu4game::shared::playthrough_id(&query),
        date: meta.date,
        tag: meta.player.to_string(),
        country: meta.displayed_country_name.clone(),
        hash: parsed.hash.ok_or_else(|| JsError::new("missing hash"))?,
        history,
        copy,
    };
    option_into_ts(Some(local))
}

fn parse(save: &Blob, parser: &Eu4Parser) -> Result<Eu4SaveOutput, JsError> {
    let tokens = tokens::get_tokens();
    match open(save)? {
        Source::Zip(data) => parser
            .parse_with(&data, tokens)
            .map_err(|e| parse_error(e, &data)),
        Source::Stream(mut reader) => Ok(parser.parse_stream(&mut reader, tokens)?),
    }
}

#[wasm_bindgen]
pub fn parse_save(
    save: &Blob,
    game_version: &str,
    game_data: Vec<u8>,
    province_id_to_color_index: Vec<u16>,
) -> Result<SaveFile, JsError> {
    let mut parser = Eu4Parser::new();
    parser.with_any_size(true);
    let out = parse(save, &parser).or_else(|_| parse(save, parser.with_debug(true)))?;

    // The version of the game data, like 1.37, which for a save of a version
    // without game data of its own is another
    let no_data = || JsError::new(&format!("no game data for {game_version}"));
    let minor = game_version
        .strip_prefix("1.")
        .and_then(|x| x.parse().ok())
        .ok_or_else(no_data)?;
    let game = Game::from_compressed(minor, &game_data).ok_or_else(no_data)??;
    Ok(SaveFile {
        ws: Eu4Workspace::new(out.save, out.encoding, game, province_id_to_color_index),
    })
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<Blob, JsError> {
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
    file.melt(options, tokens::get_tokens(), out)?;
    Ok(())
}
