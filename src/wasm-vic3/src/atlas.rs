//! The countries, states and map of a save, as the page shows them. A row is a
//! place in the country table or the state table of the save.

use js_sys::{Float64Array, Int32Array, Uint8Array, Uint16Array, Uint32Array};
use pdx_map::{GpuColor, R16};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tsify::{Ts, Tsify};
use vic3app::{
    CountryIdx, GameBundle, GameData, HEMISPHERE, MapFit, SaveIdentity, SaveLoader, StateIdx,
    World, read_topology,
};
use vic3save::models::Gamestate;
use vic3save::{PdsDate, Vic3Error};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::BlobReader;
use wasm_pdx_core::table;
use wasm_tokens::get_tokens;

fn into_ts<T: Serialize + Tsify>(value: T) -> Result<Ts<T>, JsError> {
    Ok(value.into_ts()?)
}

/// What tells a save from others
#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3SaveIdentity {
    /// Like "1.15.3"
    pub version: String,
    /// Like "1882-11-01"
    pub date: String,
    /// The same in all saves of a campaign
    pub playthrough_id: String,
}

impl From<&SaveIdentity> for Vic3SaveIdentity {
    fn from(identity: &SaveIdentity) -> Self {
        let date = identity.date;
        Self {
            version: identity.version.clone(),
            date: format!("{:04}-{:02}-{:02}", date.year(), date.month(), date.day()),
            playthrough_id: identity.playthrough_id.clone(),
        }
    }
}

/// Read the first lines of a save, without the rest of it.
#[wasm_bindgen]
pub fn read_save_identity(save: web_sys::Blob) -> Result<Ts<Vic3SaveIdentity>, JsError> {
    into_ts(Vic3SaveIdentity::from(open(save)?.identity()))
}

fn open(save: web_sys::Blob) -> Result<SaveLoader<BlobReader>, JsError> {
    let reader = BlobReader::streaming(save)
        .map_err(|e| JsError::new(&format!("Failed to read save file: {e}")))?;
    let size = reader.size();
    SaveLoader::open(reader, size, get_tokens())
        .map_err(|e| JsError::new(&format!("Failed to parse save file: {e}")))
}

/// Opens a save in steps, so that the page can fetch the game files of its
/// version while the gamestate is parsed.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3SaveLoader(SaveLoader<BlobReader>);

#[wasm_bindgen]
impl Vic3SaveLoader {
    /// The save is never copied completely into wasm memory.
    pub fn open(save: web_sys::Blob) -> Result<Vic3SaveLoader, JsError> {
        open(save).map(Vic3SaveLoader)
    }

    pub fn identity(&self) -> Result<Ts<Vic3SaveIdentity>, JsError> {
        into_ts(Vic3SaveIdentity::from(self.0.identity()))
    }

    /// Whether the save can be melted to plain text
    pub fn is_binary(&self) -> bool {
        self.0.is_binary()
    }

    pub fn parse(self) -> Result<Vic3Gamestate, JsError> {
        Vic3Gamestate::new(|arena| self.0.parse(get_tokens(), arena))
            .map_err(|e| JsError::new(&format!("Failed to parse game state: {e}")))
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3Gamestate {
    gamestate: Gamestate<'static>,
    // Declared last so that it drops after the gamestate that borrows it
    _arena: bumpalo::Bump,
}

impl Vic3Gamestate {
    fn new(
        parse: impl FnOnce(&bumpalo::Bump) -> Result<Gamestate<'_>, Vic3Error>,
    ) -> Result<Self, Vic3Error> {
        let arena = bumpalo::Bump::new();
        let gamestate = parse(&arena)?;
        // SAFETY: the arena moves with the gamestate and is dropped after it
        let gamestate =
            unsafe { std::mem::transmute::<Gamestate<'_>, Gamestate<'static>>(gamestate) };
        Ok(Self {
            gamestate,
            _arena: arena,
        })
    }
}

#[wasm_bindgen]
impl Vic3Gamestate {
    /// Join the save with the game files of its version, or of the nearest one.
    /// [`Vic3Overview::has_map`] tells whether their map fits.
    pub fn join(self, bundle: &Vic3GameBundle) -> Vic3App {
        Vic3App {
            world: World::new(&self.gamestate, Arc::clone(&bundle.0)),
        }
    }
}

/// The `game.zip` of a game version, which several saves can share
#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3GameBundle(Arc<GameBundle>);

#[wasm_bindgen]
impl Vic3GameBundle {
    pub fn open(zip: &[u8]) -> Result<Vic3GameBundle, JsError> {
        Ok(Vic3GameBundle(Arc::new(GameBundle {
            data: GameData::read(zip)?,
            topology: read_topology(zip)?,
        })))
    }

    /// Without any game files, names are readable keys, and there is no map.
    pub fn empty() -> Vic3GameBundle {
        Vic3GameBundle(Arc::new(GameBundle::default()))
    }
}

/// What the page needs to know of the save before all else
#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3Overview {
    /// False when the game files are those of another world
    pub has_map: bool,
    /// The land of the map is that of the save, and not of the game without the mods of the save or
    /// of another version.
    pub is_own_map: bool,
    /// The names of the mods that the save was played with
    pub mods: Vec<String>,
    /// Two or more countries have a player
    pub multiplayer: bool,
    /// In the order of the save. Empty for an observed game.
    pub players: Vec<Vic3Player>,
    /// Days count from the year 0, with 365 days a year.
    pub start_day: i32,
    /// The day of the save
    pub day: i32,
    /// The most casualties first
    pub wars: Vec<Vic3War>,
    /// The map location to open on. Without one, open on the world.
    pub opening_location: Option<u16>,
}

#[derive(Debug, Serialize, Tsify)]
pub struct Vic3Player {
    pub name: String,
    pub country: u32,
}

/// A war that goes on
#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3War {
    /// What the initiator demands, like "Return State, Celebes"
    pub demand: String,
    pub initiator: u32,
    pub target: u32,
    pub start_day: i32,
    /// The dead and the wounded of all countries
    pub casualties: i64,
    /// The countries in the war, and those that left it with losses and still exist
    pub sides: Vec<Vic3WarSide>,
}

#[derive(Debug, Serialize, Tsify)]
pub struct Vic3WarSide {
    pub country: u32,
    /// The dead and the wounded
    pub casualties: i64,
}

impl From<&vic3app::War> for Vic3War {
    fn from(war: &vic3app::War) -> Self {
        let sides = war.sides.iter().map(|(country, casualties)| Vic3WarSide {
            country: row(*country),
            casualties: *casualties,
        });
        Self {
            demand: war.demand.clone(),
            initiator: row(war.initiator),
            target: row(war.target),
            start_day: war.start_day,
            casualties: war.casualties,
            sides: sides.collect(),
        }
    }
}

/// The economy of one country next to that of the world
#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3Economy {
    /// Those with work
    pub workers: i64,
    pub world_workers: i64,
    /// Always in the same order. Empty without workers, and when the game files have none of the
    /// buildings.
    pub sectors: Vec<Vic3SectorShare>,
    /// The goods that the country makes, and those that its buildings use and that have a price
    pub goods: Vec<Vic3Good>,
}

/// Shares of all workers, from 0 to 1
#[derive(Debug, Serialize, Tsify)]
pub struct Vic3SectorShare {
    /// Missing for buildings that the game files lack
    pub sector: Option<Vic3Sector>,
    pub share: f64,
    pub world: f64,
}

#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum Vic3Sector {
    Subsistence,
    Farms,
    Extraction,
    Manufacturing,
    Services,
    Government,
    Military,
    Owners,
}

impl From<vic3app::Sector> for Vic3Sector {
    fn from(sector: vic3app::Sector) -> Self {
        match sector {
            vic3app::Sector::Subsistence => Self::Subsistence,
            vic3app::Sector::Farms => Self::Farms,
            vic3app::Sector::Extraction => Self::Extraction,
            vic3app::Sector::Manufacturing => Self::Manufacturing,
            vic3app::Sector::Services => Self::Services,
            vic3app::Sector::Government => Self::Government,
            vic3app::Sector::Military => Self::Military,
            vic3app::Sector::Owners => Self::Owners,
        }
    }
}

#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3Good {
    pub name: String,
    /// Missing for one that the buildings only use
    pub made: Option<Vic3GoodOutput>,
    /// The mean of what the buildings that trade this good alone paid and earned, in pounds.
    /// Missing without such a building.
    pub price: Option<f64>,
    /// What the good costs on the world market, in pounds. Missing before version 1.9 and for
    /// goods that the world does not trade.
    pub world_price: Option<f64>,
}

#[derive(Debug, Serialize, Tsify)]
pub struct Vic3GoodOutput {
    /// Units a week
    pub output: f64,
    /// Of the output of the world, from 0 to 1
    pub share: f64,
    /// From 1, among the countries that make it
    pub rank: u32,
}

#[derive(Debug, Clone, Copy, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum Vic3Measure {
    Gdp,
    Prestige,
    GdpPerHead,
    StandardOfLiving,
    Literacy,
}

impl From<Vic3Measure> for vic3app::Measure {
    fn from(measure: Vic3Measure) -> Self {
        match measure {
            Vic3Measure::Gdp => Self::Gdp,
            Vic3Measure::Prestige => Self::Prestige,
            Vic3Measure::GdpPerHead => Self::GdpPerHead,
            Vic3Measure::StandardOfLiving => Self::StandardOfLiving,
            Vic3Measure::Literacy => Self::Literacy,
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub enum Vic3MapMode {
    Political,
    Gdp,
    StandardOfLiving,
    Literacy,
}

impl From<Vic3MapMode> for vic3app::MapMode {
    fn from(mode: Vic3MapMode) -> Self {
        match mode {
            Vic3MapMode::Political => Self::Political,
            Vic3MapMode::Gdp => Self::Gdp,
            Vic3MapMode::StandardOfLiving => Self::StandardOfLiving,
            Vic3MapMode::Literacy => Self::Literacy,
        }
    }
}

/// A country or a state, by its row
#[derive(Debug, Clone, Copy, Deserialize, Tsify)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Vic3MapSubject {
    Country { row: u32 },
    State { row: u32 },
}

#[derive(Debug, Deserialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3MapView {
    pub mode: Vic3MapMode,
    /// The day of the figures by country
    pub day: i32,
    /// The color of land that the mode does not cover, as 0xRRGGBB
    pub neutral: u32,
    pub picked: Option<Vic3MapSubject>,
    /// What the pointer is on, here or in the panel
    pub lit: Option<Vic3MapSubject>,
}

/// The legend of a map mode that measures
#[derive(Debug, Serialize, Tsify)]
pub struct Vic3Scale {
    pub from: f64,
    pub middle: f64,
    pub to: f64,
    /// CSS colors at even distances. The map mixes them as a CSS gradient does.
    pub colors: Vec<String>,
}

/// `undefined` for the political map
#[wasm_bindgen]
pub fn map_scale(mode: Ts<Vic3MapMode>) -> Result<Option<Ts<Vic3Scale>>, JsError> {
    let scale = vic3app::MapMode::from(mode.to_rust()?).scale();
    let scale = scale.map(|scale| Vic3Scale {
        from: scale.from,
        middle: scale.middle(),
        to: scale.to,
        colors: scale
            .colors
            .map(|x| format!("#{:02x}{:02x}{:02x}", x.r(), x.g(), x.b()))
            .to_vec(),
    });
    scale.map(into_ts).transpose()
}

/// What the map worker needs to know of the game to draw it
#[derive(Debug, Serialize, Tsify)]
pub struct Vic3MapSettings {
    pub width: u32,
    pub height: u32,
}

#[wasm_bindgen]
pub fn map_settings() -> Result<Ts<Vic3MapSettings>, JsError> {
    let world = HEMISPHERE.world();
    into_ts(Vic3MapSettings {
        width: world.width,
        height: world.height,
    })
}

#[derive(Debug, Serialize, Tsify)]
pub struct Vic3Hover {
    pub country: u32,
    pub state: u32,
}

/// As `MapName` of the map worker
#[derive(Debug, Serialize, Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Vic3MapName {
    pub text: String,
    pub location_count: usize,
    pub piece_count: usize,
}

table! {
    Vic3CountryTable(vic3app::CountryTable) {
        id: Uint32Array,
        tag: Vec<String>,
        name: Vec<String>,
        short_name as shortName: Vec<String>,
        former: Vec<String>,
        color: Uint32Array,
        rank: Vec<String>,
        decentralized: Uint8Array,
        overlord: Uint32Array,
        subject: Vec<String>,
        people: Float64Array,
        workers: Float64Array,
        battalions: Uint32Array,
    }
}

table! {
    Vic3StateTable(vic3app::StateTable) {
        id: Uint32Array,
        name: Vec<String>,
        owner: Uint32Array,
        people: Float64Array,
        standard_of_living as standardOfLiving: Float64Array,
        radicals: Float64Array,
    }
}

table! {
    Vic3Lines(vic3app::Lines) {
        days: Int32Array,
        values: Float64Array,
        starts: Uint32Array,
    }
}

/// The names on the map, with the land of all of them in one buffer
#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3MapNames {
    names: Vec<Vic3MapName>,
    locations: Vec<u16>,
}

#[wasm_bindgen]
impl Vic3MapNames {
    #[wasm_bindgen(getter)]
    pub fn names(&self) -> Result<Vec<Ts<Vic3MapName>>, JsError> {
        self.names.iter().map(|x| Ok(x.into_ts()?)).collect()
    }

    #[wasm_bindgen(getter)]
    pub fn locations(&self) -> Uint16Array {
        Uint16Array::from(self.locations.as_slice())
    }
}

/// The buffers of the map for one view
#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3MapPaint(vic3app::Painted);

#[wasm_bindgen]
impl Vic3MapPaint {
    /// Some country has the neutral color.
    #[wasm_bindgen(getter, js_name = hasNeutral)]
    pub fn has_neutral(&self) -> bool {
        self.0.has_neutral
    }

    /// Some country has the band of its overlord.
    #[wasm_bindgen(getter, js_name = hasBand)]
    pub fn has_band(&self) -> bool {
        self.0.has_band
    }

    /// All buffers, for the first view of a save
    #[wasm_bindgen(getter)]
    pub fn locations(&self) -> Uint32Array {
        Uint32Array::from(self.0.locations.as_data())
    }

    #[wasm_bindgen(getter)]
    pub fn colors(&self) -> Uint32Array {
        Uint32Array::from(self.0.locations.color_data())
    }

    #[wasm_bindgen(getter)]
    pub fn flags(&self) -> Uint32Array {
        Uint32Array::from(bytemuck::cast_slice(
            self.0.locations.buffers().state_flags(),
        ))
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Vic3App {
    world: World,
}

impl Vic3App {
    fn country(&self, row: u32) -> Result<CountryIdx, JsError> {
        self.world
            .country_at(row as usize)
            .ok_or_else(|| JsError::new(&format!("No country has row {row}")))
    }

    fn state(&self, row: u32) -> Result<StateIdx, JsError> {
        self.world
            .state_at(row as usize)
            .ok_or_else(|| JsError::new(&format!("No state has row {row}")))
    }

    fn by_day(&self, days: &[i32], of: impl Fn(CountryIdx, i32) -> Option<f64>) -> Float64Array {
        let countries = || self.world.countries().map(|(country, _)| country);
        let values = days.iter().flat_map(|day| countries().map(|x| of(x, *day)));
        let values: Vec<_> = values.map(|x| x.unwrap_or(f64::NAN)).collect();
        Float64Array::from(&*values)
    }

    fn countries(&self, rows: &[u32]) -> Result<Vec<CountryIdx>, JsError> {
        rows.iter().map(|row| self.country(*row)).collect()
    }

    fn subject(&self, subject: Vic3MapSubject) -> Result<vic3app::MapSubject, JsError> {
        Ok(match subject {
            Vic3MapSubject::Country { row } => vic3app::MapSubject::Country(self.country(row)?),
            Vic3MapSubject::State { row } => vic3app::MapSubject::State(self.state(row)?),
        })
    }
}

fn row(country: CountryIdx) -> u32 {
    country.value() as u32
}

#[wasm_bindgen]
impl Vic3App {
    pub fn overview(&self) -> Result<Ts<Vic3Overview>, JsError> {
        let world = &self.world;
        let players = world.players().iter().map(|player| Vic3Player {
            name: player.name.to_owned(),
            country: row(player.country),
        });
        into_ts(Vic3Overview {
            has_map: world.map_fit() != MapFit::None,
            mods: world.mods().to_vec(),
            is_own_map: world.map_fit() == MapFit::Same,
            multiplayer: world.is_multiplayer(),
            players: players.collect(),
            start_day: vic3app::START_DAY,
            day: world.day(),
            wars: world.running_wars().iter().map(Vic3War::from).collect(),
            opening_location: world.opening_location().map(|x| x.value()),
        })
    }

    pub fn country_table(&self) -> Vic3CountryTable {
        Vic3CountryTable(self.world.country_table())
    }

    pub fn state_table(&self) -> Vic3StateTable {
        Vic3StateTable(self.world.state_table())
    }

    /// A figure of all countries on each of `days`, one day after another. NaN without a record.
    pub fn figures(&self, measure: Ts<Vic3Measure>, days: &[i32]) -> Result<Float64Array, JsError> {
        let measure = measure.to_rust()?.into();
        Ok(self.by_day(days, |x, day| self.world.value(x, measure, day)))
    }

    /// The people of all countries on each of `days`, as [`Self::figures`]
    pub fn people(&self, days: &[i32]) -> Float64Array {
        self.by_day(days, |x, day| self.world.people(x, day))
    }

    pub fn economy(&self, country: u32) -> Result<Ts<Vic3Economy>, JsError> {
        let economy = self.world.economy(self.country(country)?);
        let sectors = economy.sectors.iter().map(|x| Vic3SectorShare {
            sector: x.sector.map(Into::into),
            share: x.share,
            world: x.world,
        });
        let goods = economy.goods.into_iter().map(|x| Vic3Good {
            name: x.name,
            made: x.made.map(|x| Vic3GoodOutput {
                output: x.output,
                share: x.share,
                rank: x.rank,
            }),
            price: x.price,
            world_price: x.world_price,
        });
        into_ts(Vic3Economy {
            workers: economy.workers,
            world_workers: economy.world_workers,
            sectors: sectors.collect(),
            goods: goods.collect(),
        })
    }

    /// The figures of the countries in `rows` over time, one country after another
    pub fn lines(&self, rows: &[u32], measure: Ts<Vic3Measure>) -> Result<Vic3Lines, JsError> {
        let (countries, measure) = (self.countries(rows)?, measure.to_rust()?.into());
        Ok(Vic3Lines(self.world.lines(&countries, measure)))
    }

    pub fn paint(&self, view: Ts<Vic3MapView>) -> Result<Vic3MapPaint, JsError> {
        let view = view.to_rust()?;
        let [_, r, g, b] = view.neutral.to_be_bytes();
        let subject = |x: Option<Vic3MapSubject>| x.map(|x| self.subject(x)).transpose();
        Ok(Vic3MapPaint(self.world.paint(&vic3app::MapView {
            mode: view.mode.into(),
            neutral: GpuColor::from_rgb(r, g, b),
            day: view.day,
            picked: subject(view.picked)?,
            lit: subject(view.lit)?,
        })))
    }

    /// The grouping table of the map: the country of each location
    pub fn map_groups(&self) -> Uint32Array {
        Uint32Array::from(bytemuck::cast_slice(&self.world.groups()))
    }

    pub fn map_names(&self) -> Vic3MapNames {
        let names = self.world.map_names();
        let locations = names.iter().flat_map(|x| &x.land).map(|x| x.value());
        Vic3MapNames {
            locations: locations.collect(),
            names: names
                .iter()
                .map(|name| Vic3MapName {
                    text: self.world.country(name.country).plain_name.clone(),
                    location_count: name.land.len(),
                    piece_count: name.piece,
                })
                .collect(),
        }
    }

    /// The map locations that the page brings into view for a country or a state
    pub fn focus(&self, subject: Ts<Vic3MapSubject>) -> Result<Vec<u16>, JsError> {
        let land = self.world.focus(self.subject(subject.to_rust()?)?);
        Ok(land.into_iter().map(|x| x.value()).collect())
    }

    /// `undefined` on water
    pub fn hover(&self, location: u16) -> Result<Option<Ts<Vic3Hover>>, JsError> {
        let hover = self.world.hover(R16::new(location));
        let hover = hover.map(|hover| Vic3Hover {
            country: row(hover.country),
            state: hover.state.value() as u32,
        });
        hover.map(into_ts).transpose()
    }
}
