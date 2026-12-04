use eu5app::Eu5SaveMetadata;
use eu5app::TableCell as Eu5TableCell;
use eu5app::entity_profile::country::presentation::{
    ActiveProfileIdentity, CountryPopulationProfile, CountryProfile, DiplomacySection,
    EntityHeader, LocationsSection,
};
use eu5app::entity_profile::location::presentation::LocationProfile;
use eu5app::entity_profile::market::presentation::{MarketGoodsSection, MarketProfile};
use eu5app::entity_profile::{CountriesData, LocationsData};
use eu5app::game_data::GameData;
use eu5app::game_data::Localization;
use eu5app::game_data::{OptimizedGameBundle, OptimizedLocalizationBundle};
use eu5app::hover::presentation::DisplayData as HoverDisplayData;
use eu5app::insights::buildings::presentation::BuildingLevelsInsightData;
use eu5app::insights::control::presentation::{ControlInsightData, PoliticalWorldScoreboard};
use eu5app::insights::development::presentation::DevelopmentInsightData;
use eu5app::insights::markets::presentation::{
    MarketInsightData, MarketProductionLocationSummary, ScopedGoodSummary,
};
use eu5app::insights::population::presentation::PopulationInsightData;
use eu5app::insights::population_growth::presentation::PopulationGrowthInsightData;
use eu5app::insights::production::presentation::{
    CountryProductionData, GoodProductionData, ProductionOverviewData,
};
use eu5app::insights::religion::presentation::ReligionInsightData;
use eu5app::insights::rgo::presentation::RgoInsightData;
use eu5app::insights::state_efficacy::presentation::StateEfficacyInsightData;
use eu5app::insights::tax::presentation::{UnrealizedTaxBaseInsightData, WealthInsightData};
use eu5app::insights::{UnrealizedTaxBaseScope, WealthScope, WorldSummary};
use eu5app::{
    CanvasDimensions, Eu5DateComponents, MapChange, MapDirty, MapMode as Eu5MapMode, OpeningView,
    UiCountryIdx,
};
use eu5app::{Eu5AnySaveLoader, Eu5LoadedSave};
use eu5app::{SelectionOp, SelectionSet, SelectionTarget};
use eu5save::models::Gamestate;
use eu5save::{Eu5ErrorKind, Eu5Melt};
use eu5save::{FailedResolveStrategy, MeltOptions};
use schemas::FlatResolver;
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::ops::Deref;
use std::rc::Rc;
use std::sync::Arc;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

fn into_ts<T>(value: T) -> Result<Ts<T>, JsError>
where
    T: Serialize + Tsify,
{
    value.into_ts().map_err(JsError::from)
}

fn option_into_ts<T>(value: Option<T>) -> Result<Option<Ts<T>>, JsError>
where
    T: Serialize + Tsify,
{
    value.map(into_ts).transpose()
}

fn vec_into_ts<T>(value: Vec<T>) -> Result<Vec<Ts<T>>, JsError>
where
    T: Serialize + Tsify,
{
    value.into_iter().map(into_ts).collect()
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum MapMode {
    Political,
    Control,
    Development,
    Population,
    Markets,
    RgoLevel,
    BuildingLevels,
    Wealth,
    UnrealizedTaxBase,
    Religion,
    StateEfficacy,
    PopulationGrowth,
}

/// The kind of ids in a selection change.
#[derive(Debug, Clone, Copy, tsify::Tsify, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SelectionKind {
    Countries,
    Markets,
    Locations,
}

/// The selection in a form that a replace selects again.
#[derive(Debug, Clone, tsify::Tsify, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SelectionTargetData {
    Players,
    Countries { ids: Vec<u32> },
    Markets { ids: Vec<u32> },
    Locations { ids: Vec<u32> },
}

#[derive(Debug, Clone, tsify::Tsify, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionSummaryData {
    pub entity_count: u32,
    pub location_count: u32,
    pub is_empty: bool,
    pub total_population: u32,
    pub preset: Option<String>,
    /// Raw location index of the focused single tile, or `None`.
    pub focused_location: Option<u32>,
    /// Display name of the focused location, if any.
    pub focused_location_display_name: Option<String>,
    /// Representative location of the single entity the filter resolves to, if any.
    pub derived_entity_anchor: Option<u32>,
    /// Display name of the single entity the filter resolves to, if any.
    pub scope_display_name: Option<String>,
    /// First selected location index, set when exactly one location is selected and no entity anchor exists.
    pub first_location_idx: Option<u32>,
    /// Typed profile identity that the current selection naturally opens in the insight panel.
    pub active_profile: Option<ActiveProfileIdentity>,
}

impl From<MapMode> for Eu5MapMode {
    fn from(mode: MapMode) -> Self {
        match mode {
            MapMode::Political => Eu5MapMode::Political,
            MapMode::Control => Eu5MapMode::Control,
            MapMode::Development => Eu5MapMode::Development,
            MapMode::Population => Eu5MapMode::Population,
            MapMode::Markets => Eu5MapMode::Markets,
            MapMode::RgoLevel => Eu5MapMode::RgoLevel,
            MapMode::BuildingLevels => Eu5MapMode::BuildingLevels,
            MapMode::Wealth => Eu5MapMode::Wealth,
            MapMode::UnrealizedTaxBase => Eu5MapMode::UnrealizedTaxBase,
            MapMode::Religion => Eu5MapMode::Religion,
            MapMode::StateEfficacy => Eu5MapMode::StateEfficacy,
            MapMode::PopulationGrowth => Eu5MapMode::PopulationGrowth,
        }
    }
}

impl From<Eu5MapMode> for MapMode {
    fn from(mode: Eu5MapMode) -> Self {
        match mode {
            Eu5MapMode::Political => MapMode::Political,
            Eu5MapMode::Control => MapMode::Control,
            Eu5MapMode::Development => MapMode::Development,
            Eu5MapMode::Population => MapMode::Population,
            Eu5MapMode::Markets => MapMode::Markets,
            Eu5MapMode::RgoLevel => MapMode::RgoLevel,
            Eu5MapMode::BuildingLevels => MapMode::BuildingLevels,
            Eu5MapMode::Wealth => MapMode::Wealth,
            Eu5MapMode::UnrealizedTaxBase => MapMode::UnrealizedTaxBase,
            Eu5MapMode::Religion => MapMode::Religion,
            Eu5MapMode::StateEfficacy => MapMode::StateEfficacy,
            Eu5MapMode::PopulationGrowth => MapMode::PopulationGrowth,
        }
    }
}

mod analysis;
mod tokens;
pub use tokens::set_tokens;
use wasm_pdx_core::blob::{BlobReader, read_blob_start};

#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(tag = "type", content = "value")]
#[serde(rename_all = "camelCase")]
pub enum TableCell {
    #[serde(rename = "text")]
    Text(String),
    #[serde(rename = "integer")]
    Integer(i64),
    #[serde(rename = "float")]
    Float { value: f64, decimals: u8 },
}

impl From<Eu5TableCell> for TableCell {
    fn from(cell: Eu5TableCell) -> Self {
        match cell {
            Eu5TableCell::Text(s) => TableCell::Text(s),
            Eu5TableCell::Integer(i) => TableCell::Integer(i),
            Eu5TableCell::Float { value, decimals } => TableCell::Float { value, decimals },
        }
    }
}

pub use eu5app::gradient::{GradientConfig, GradientPalette, GradientScale};

/// Which GPU buffers a map operation left stale, and the legend to show.
#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct MapChangeData {
    pub gradient: Option<GradientConfig>,
    pub colors_changed: bool,
    pub flags_changed: bool,
}

impl From<MapChange> for MapChangeData {
    fn from(change: MapChange) -> Self {
        MapChangeData {
            gradient: legend_to_gradient(change.legend),
            colors_changed: change.dirty.contains(MapDirty::COLORS),
            flags_changed: change.dirty.contains(MapDirty::FLAGS),
        }
    }
}

/// A named event on the campaign timeline.
#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct TimelineNote {
    pub key: String,
    /// The localized event name, or a readable form of the key.
    pub label: String,
    pub date: Eu5DateComponents,
}

/// What the timeline control needs to draw itself.
#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct TimelineData {
    /// False when the save has no ownership history. Hide the control.
    pub available: bool,
    /// The first date any location was owned, usually the campaign start.
    pub start: Eu5DateComponents,
    /// The save date. The map cannot go past it.
    pub end: Eu5DateComponents,
    /// Days after `start` on which at least one location changed hands.
    pub change_days: Vec<u32>,
    /// The number of locations that changed hands on each of `change_days`.
    pub change_counts: Vec<u32>,
    pub notes: Vec<TimelineNote>,
}

/// The state of the map after the timeline moved.
#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
#[tsify(hashmap_as_object)]
pub struct TimelineChange {
    /// The date the map shows, after clamping to the campaign. Equal to the
    /// timeline end when the map shows the save date.
    pub date: Eu5DateComponents,
    /// The map mode after the move. A past date forces the political mode.
    pub map_mode: MapMode,
    /// True when the selected locations or their owners changed.
    pub selection_changed: bool,
    #[serde(flatten)]
    pub map: MapChangeData,
}

fn date_from_components(date: &Eu5DateComponents) -> Result<eu5save::Eu5Date, JsError> {
    date.to_date().ok_or_else(|| {
        JsError::new(&format!(
            "invalid date: {}.{}.{}",
            date.year, date.month, date.day
        ))
    })
}

#[derive(Clone, Debug, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct GradientStop {
    offset: f64,
    color: String,
}

/// Returns the rendered stops for a palette. Cheap; intended to be called once
/// per palette per session — the FE can build a CSS gradient string and cache
/// it. Keeping the rendering on the Rust side keeps the palette definition the
/// single source of truth shared with the shader.
#[wasm_bindgen]
pub fn palette_stops(palette: Ts<GradientPalette>) -> Result<Vec<Ts<GradientStop>>, JsError> {
    let palette = palette.to_rust()?;
    vec_into_ts(
        eu5app::gradient::palette_stops(palette)
            .into_iter()
            .map(|(offset, (r, g, b))| GradientStop {
                offset,
                color: format!("rgb({r}, {g}, {b})"),
            })
            .collect(),
    )
}

fn legend_to_gradient(legend: eu5app::gradient::MapLegend) -> Option<GradientConfig> {
    match legend {
        eu5app::gradient::MapLegend::Qualitative => None,
        eu5app::gradient::MapLegend::Quantitative(c) => Some(c),
    }
}

fn map_change_ts(change: MapChange) -> Result<Ts<MapChangeData>, JsError> {
    into_ts(change.into())
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CanvasSize {
    width: f32,
    height: f32,
}

#[derive(Copy, Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct CanvasDisplay {
    width: f32,
    height: f32,
    scale_factor: f32,
}

impl From<CanvasDisplay> for CanvasDimensions {
    fn from(display: CanvasDisplay) -> Self {
        CanvasDimensions {
            canvas_width: display.width as u32,
            canvas_height: display.height as u32,
            scale_factor: display.scale_factor,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, tsify::Tsify)]
#[serde(transparent)]
pub struct Eu5SaveMetadataHandle(Rc<Eu5SaveMetadata>);

impl Deref for Eu5SaveMetadataHandle {
    type Target = Eu5SaveMetadata;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

/// A human player and the country they control.
#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu5PlayerData {
    pub name: String,
    pub country_idx: UiCountryIdx,
}

/// Save header fields joined with facts that need the parsed gamestate.
#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu5AppMetadata {
    pub version: eu5save::models::GameVersion,
    pub date: Eu5DateComponents,
    /// Stable campaign ID shared by saves from all players.
    pub playthrough_id: String,
    pub playthrough_name: String,
    /// Match the server multiplayer rule for campaign grouping.
    pub multiplayer: bool,
    /// Human players in save order. Empty for observer games.
    pub players: Vec<Eu5PlayerData>,
    /// The whole map, the scope of every insight when nothing is selected.
    pub world: WorldSummary,
}

#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotOverlayData {
    pub title: String,
    pub save_date: String,
    pub patch_version: String,
    pub body: OverlayBodyConfig,
}

#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBodyConfig {
    pub left_table: OverlayTable,
    pub right_table: OverlayTable,
    pub max_rows: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct OverlayTable {
    pub title: Option<String>,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<TableCell>>,
}

impl From<eu5app::OverlayBodyConfig> for OverlayBodyConfig {
    fn from(config: eu5app::OverlayBodyConfig) -> Self {
        OverlayBodyConfig {
            left_table: OverlayTable::from(config.left_table),
            right_table: OverlayTable::from(config.right_table),
            max_rows: config.max_rows,
        }
    }
}

impl From<eu5app::OverlayTable> for OverlayTable {
    fn from(table: eu5app::OverlayTable) -> Self {
        OverlayTable {
            title: table.title,
            headers: table.headers,
            rows: table
                .rows
                .into_iter()
                .map(|row| row.into_iter().map(TableCell::from).collect())
                .collect(),
        }
    }
}

/// Stream an uncompressed save, so the large file is not in memory. Read a
/// compressed save at once, because one read is faster. With
/// `stream_compressed`, also stream a save with a header, as another worker
/// decompresses its gamestate and this one reads only the small parts.
async fn open_save(save: web_sys::Blob, stream_compressed: bool) -> std::io::Result<BlobReader> {
    let start = read_blob_start(&save, eu5app::SAVE_HEADER_MAX_LEN as u64)?;
    let streaming = eu5save::SaveHeader::from_slice(&start).is_ok_and(|header| {
        stream_compressed
            || matches!(
                header.kind(),
                eu5save::SaveHeaderKind::Text | eu5save::SaveHeaderKind::Binary
            )
    });

    if streaming {
        BlobReader::streaming(save)
    } else {
        BlobReader::buffered(&save).await
    }
}

fn analysis_result(
    mut loaded: Eu5LoadedSave<eu5app::SaveCheckSummer>,
) -> Result<Ts<analysis::AnalysisSnapshot>, JsError> {
    let (projection, world, analytics, campaign_id, date, game_version) = {
        let game = loaded.take_gamestate();
        let meta = game.metadata();
        if meta.playthrough_id.to_str().is_empty() {
            return Err(JsError::new("Save has no campaign ID"));
        }
        let date = Eu5DateComponents::from(meta.date);
        let projection =
            eu5app::map_projection::extract(&game).map_err(|e| JsError::new(&e.to_string()))?;
        let analytics = eu5app::analysis::Analytics::extract(&game)
            .map_err(|e| campaign_analysis::wasm::error(e.into()))?;
        let version = format!(
            "{}.{}.{}",
            meta.version.major, meta.version.minor, meta.version.patch
        );
        (
            projection,
            eu5app::map_projection::world_summary(&game),
            analytics,
            meta.playthrough_id.to_str().to_owned(),
            jomini::common::Date::from_ymd_opt(date.year, date.month, date.day)
                .ok_or_else(|| JsError::new("Save date is out of range"))?,
            version,
        )
    };
    // The checksum is complete after the game state is released.
    let source = campaign_analysis::SnapshotSource {
        campaign_id,
        content_hash: loaded.into_observer().finish(),
        date,
        game_version,
    };
    let observation =
        eu5app::analysis::observation_with_analytics(projection, world, analytics, source)
            .map_err(campaign_analysis::wasm::error)?;
    analysis::AnalysisSnapshot::observation(&observation)
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct ImportLoader {
    parser: Eu5AnySaveLoader<BlobReader, &'static FlatResolver<'static>, eu5app::SaveCheckSummer>,
}
#[wasm_bindgen]
impl ImportLoader {
    /// Use the viewer's format-aware reader and checksum the parsed content.
    pub async fn open(save: web_sys::Blob) -> Result<ImportLoader, JsError> {
        let reader = open_save(save, false)
            .await
            .map_err(|e| JsError::new(&format!("Failed to read save file: {e}")))?;
        let size = reader.size();
        let parser = Eu5AnySaveLoader::open_at_with(
            reader,
            size,
            tokens::get_tokens(),
            eu5app::SaveCheckSummer::new(),
        )
        .map_err(|e| JsError::new(&format!("Failed to parse save file: {e}")))?;
        Ok(Self { parser })
    }
    pub fn meta(&self) -> Result<Ts<Eu5SaveMetadataHandle>, JsError> {
        into_ts(Eu5SaveMetadataHandle(self.parser.meta()))
    }
    pub fn parse_import(self) -> Result<Ts<analysis::AnalysisSnapshot>, JsError> {
        let loaded = self
            .parser
            .parse()
            .map_err(|e| JsError::new(&e.to_string()))?;
        analysis_result(loaded)
    }
}

#[wasm_bindgen(typescript_custom_section)]
const GAMESTATE_SOURCE: &str = r#"
/** The decompressed gamestate, as another worker gives it. */
export interface GamestateSource {
  /** Fill `buf` from its start and return the byte count, or 0 at the end. */
  read(buf: Uint8Array): number;
}
"#;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "GamestateSource")]
    pub type GamestateSource;

    #[wasm_bindgen(method, catch, js_name = read)]
    fn read_into(this: &GamestateSource, buf: &mut [u8]) -> Result<usize, JsValue>;
}

/// Reads a [`GamestateSource`] and keeps its error, because a parse error
/// reports only the kind of an I/O error.
struct SourceReader {
    source: GamestateSource,
    error: Option<JsValue>,
}

impl SourceReader {
    /// The message of the error that the source threw, if any.
    fn into_error(self) -> Option<String> {
        let e = self.error?;
        let message = e
            .dyn_ref::<js_sys::Error>()
            .map(|e| String::from(e.message()));
        Some(message.unwrap_or_else(|| format!("{e:?}")))
    }
}

impl std::io::Read for SourceReader {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.source.read_into(buf).map_err(|e| {
            self.error = Some(e);
            std::io::ErrorKind::Other.into()
        })
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct SaveLoader {
    parser: Eu5AnySaveLoader<BlobReader, &'static FlatResolver<'static>>,
}

#[wasm_bindgen]
impl SaveLoader {
    /// Open a save from a `Blob`, such as a `File`. The save is never
    /// copied completely into wasm memory. A compressed save is streamed, as
    /// a [`GamestateSource`] is expected to give its gamestate.
    #[wasm_bindgen]
    pub async fn open(save: web_sys::Blob) -> Result<SaveLoader, JsError> {
        let reader = open_save(save, true)
            .await
            .map_err(|e| JsError::new(&format!("Failed to read save file: {e}")))?;
        let size = reader.size();
        let parser = Eu5AnySaveLoader::open_at(reader, size, tokens::get_tokens())
            .map_err(|e| JsError::new(&format!("Failed to parse save file: {e}")))?;

        Ok(SaveLoader { parser })
    }

    #[wasm_bindgen]
    pub fn meta(&self) -> Result<Ts<Eu5SaveMetadataHandle>, JsError> {
        into_ts(Eu5SaveMetadataHandle(self.parser.meta()))
    }

    /// Whether a [`GamestateSource`] can give the gamestate, as it is a
    /// compressed entry of a ZIP archive.
    #[wasm_bindgen]
    pub fn has_compressed_gamestate(&self) -> bool {
        self.parser.has_compressed_gamestate()
    }

    /// Parse the gamestate, which this worker decompresses when needed.
    #[wasm_bindgen]
    pub fn parse_gamestate(self) -> Result<Eu5WasmGamestate, JsError> {
        let meta = Eu5SaveMetadataHandle(self.parser.meta());
        let parsed_save = self
            .parser
            .parse()
            .map_err(|e| JsError::new(&format!("Failed to parse game state: {e}")))?;
        Ok(Eu5WasmGamestate { parsed_save, meta })
    }

    /// Parse the decompressed gamestate that `source` gives, for a save
    /// where [`has_compressed_gamestate`](Self::has_compressed_gamestate).
    #[wasm_bindgen]
    pub fn parse_gamestate_from(
        self,
        source: GamestateSource,
    ) -> Result<Eu5WasmGamestate, JsError> {
        let meta = Eu5SaveMetadataHandle(self.parser.meta());
        let eu5app::Eu5SaveKind::Zip(loader) = self.parser.into_kind() else {
            return Err(JsError::new("Save has no compressed gamestate"));
        };
        let mut reader = SourceReader {
            source,
            error: None,
        };
        let parsed = loader.parse_with(&mut reader);
        if let (Err(_), Some(message)) = (&parsed, reader.into_error()) {
            return Err(JsError::new(&format!(
                "Failed to read game state: {message}"
            )));
        }
        let parsed_save =
            parsed.map_err(|e| JsError::new(&format!("Failed to parse game state: {e}")))?;
        Ok(Eu5WasmGamestate { parsed_save, meta })
    }
}

/// Read the metadata of a save without the rest of the save.
#[wasm_bindgen]
pub fn read_save_metadata(save: web_sys::Blob) -> Result<Ts<Eu5SaveMetadataHandle>, JsError> {
    let meta = read_metadata(save)
        .map_err(|e| JsError::new(&format!("Failed to parse save metadata: {e}")))?;
    into_ts(Eu5SaveMetadataHandle(meta))
}

fn read_metadata(save: web_sys::Blob) -> Result<Rc<Eu5SaveMetadata>, eu5app::Eu5LoadError> {
    // One window holds the header and a metadata prefix of a few hundred KB.
    let reader =
        BlobReader::streaming_with_window(save, 1024 * 1024).map_err(eu5app::Eu5LoadError::Read)?;
    let size = reader.size();
    let meta = eu5app::read_metadata_at(reader, size, tokens::get_tokens())?;
    Ok(Rc::new(meta))
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5WasmGamestate {
    meta: Eu5SaveMetadataHandle,
    parsed_save: Eu5LoadedSave,
}

#[wasm_bindgen]
impl Eu5WasmGamestate {
    #[wasm_bindgen]
    pub fn meta(&self) -> Result<Ts<Eu5SaveMetadataHandle>, JsError> {
        into_ts(self.meta.clone())
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5WasmGameBundle {
    /// Reuse the game bundle across compatible saves.
    game_data: Arc<GameData>,
}

#[wasm_bindgen]
impl Eu5WasmGameBundle {
    #[wasm_bindgen]
    pub fn open(data: Vec<u8>) -> Result<Self, JsError> {
        let bundle = OptimizedGameBundle::open(data)
            .map_err(|e| JsError::new(&format!("Failed to open game bundle: {e}")))?;
        let game_data = bundle
            .into_game_data()
            .map_err(|e| JsError::new(&format!("Failed to deserialize game data: {e}")))?;
        Ok(Eu5WasmGameBundle {
            game_data: Arc::new(game_data),
        })
    }
}

/// Localization bundle (`loc-en.zip`) loaded into a [`Localization`] payload.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5WasmLocalizationBundle {
    localization: Arc<Localization>,
}

#[wasm_bindgen]
impl Eu5WasmLocalizationBundle {
    #[wasm_bindgen]
    pub fn open(data: Vec<u8>) -> Result<Self, JsError> {
        let bundle = OptimizedLocalizationBundle::open(data)
            .map_err(|e| JsError::new(&format!("Failed to open localization bundle: {e}")))?;
        let localization = bundle
            .into_localization()
            .map_err(|e| JsError::new(&format!("Failed to deserialize localization: {e}")))?;
        Ok(Self {
            localization: Arc::new(localization),
        })
    }
}

/// Workspace built from the game bundle (no localization yet).
#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5WasmWorkspace {
    _loaded_save: Eu5LoadedSave,
    app: eu5app::Eu5Workspace<'static>, // depends on _loaded_save
    meta: Eu5SaveMetadataHandle,
}

#[wasm_bindgen]
impl Eu5WasmWorkspace {
    #[wasm_bindgen]
    pub fn init(
        mut gamestate: Eu5WasmGamestate,
        game_bundle: &Eu5WasmGameBundle,
    ) -> Result<Eu5WasmWorkspace, JsError> {
        let meta = gamestate.meta;
        let eu5_gamestate = gamestate.parsed_save.take_gamestate();
        let eu5_gamestate =
            unsafe { std::mem::transmute::<Gamestate<'_>, Gamestate<'static>>(eu5_gamestate) };
        let app = eu5app::Eu5Workspace::new(eu5_gamestate, Arc::clone(&game_bundle.game_data))
            .map_err(|x| JsError::new(&format!("Failed to create EU5 app: {x}")))?;
        Ok(Eu5WasmWorkspace {
            _loaded_save: gamestate.parsed_save,
            app,
            meta,
        })
    }

    /// Initial map-mode-colored location buffer, available before localization
    /// is joined so the map worker can sync GPU buffers in parallel.
    #[wasm_bindgen]
    pub fn location_arrays(&self) -> BufferParts {
        let data = self.app.location_arrays().as_data();
        BufferParts {
            ptr: data.as_ptr() as *const u8,
            len: data.len(),
        }
    }

    /// Initial grouping table for the default map mode.
    #[wasm_bindgen]
    pub fn grouping_table(&self) -> js_sys::Uint32Array {
        let table = self.app.build_grouping_table();
        let raw: Vec<u32> = table.iter().map(|(_, g)| g.raw()).collect();
        js_sys::Uint32Array::from(raw.as_slice())
    }

    /// Where the map opens for this save.
    #[wasm_bindgen]
    pub fn opening_view(&self) -> Result<Ts<OpeningView>, JsError> {
        into_ts(self.app.opening_view())
    }

    /// Join a localization bundle to produce the final localized [`Eu5App`].
    #[wasm_bindgen]
    pub fn localize(self, localization: &Eu5WasmLocalizationBundle) -> Eu5App {
        Eu5App {
            _loaded_save: self._loaded_save,
            app: self.app,
            localization: Arc::clone(&localization.localization),
            meta: self.meta,
        }
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5App {
    _loaded_save: Eu5LoadedSave,
    app: eu5app::Eu5Workspace<'static>, // depends on _loaded_save
    localization: Arc<Localization>,
    meta: Eu5SaveMetadataHandle,
}

#[wasm_bindgen]
impl Eu5App {
    fn app(&self) -> &eu5app::Eu5Workspace<'_> {
        &self.app
    }

    fn localized(&self) -> eu5app::LocalizedEu5Workspace<'_, 'static> {
        self.app.localized(&self.localization)
    }

    /// Save metadata with the fields that only the parsed gamestate can supply.
    #[wasm_bindgen]
    pub fn meta(&self) -> Result<Ts<Eu5AppMetadata>, JsError> {
        into_ts(Eu5AppMetadata {
            version: self.meta.version,
            date: self.meta.date.clone(),
            playthrough_id: self.meta.playthrough_id.clone(),
            playthrough_name: self.meta.playthrough_name.clone(),
            multiplayer: self.app.is_multiplayer(),
            world: self.app.world_summary(),
            players: self
                .app
                .players()
                .map(|p| Eu5PlayerData {
                    name: p.name.to_owned(),
                    country_idx: p.country.into(),
                })
                .collect(),
        })
    }

    #[wasm_bindgen]
    pub fn location_arrays(&self) -> BufferParts {
        let data = self.app().location_arrays().as_data();
        BufferParts {
            ptr: data.as_ptr() as *const u8,
            len: data.len(),
        }
    }

    #[wasm_bindgen]
    pub fn location_color_data(&self) -> BufferParts {
        let data = self.app().location_arrays().color_data();
        BufferParts {
            ptr: data.as_ptr() as *const u8,
            len: data.len(),
        }
    }

    #[wasm_bindgen]
    pub fn location_flag_data(&self) -> BufferParts {
        let data = self.app().location_arrays().buffers().state_flags();
        BufferParts {
            ptr: data.as_ptr() as *const u8,
            len: data.len(),
        }
    }

    /// Switch map mode to the specified mode. A mode without a history pulls
    /// the timeline back to the save date; read `date` from the result.
    #[wasm_bindgen]
    pub fn set_map_mode(&mut self, mode: Ts<MapMode>) -> Result<Ts<TimelineChange>, JsError> {
        let mode = mode.to_rust()?;
        let generation = self.app().selection_state().selection_generation();
        let change = self.app.set_map_mode(mode.into());
        self.timeline_change(change, generation)
    }

    /// Get the current map mode
    #[wasm_bindgen]
    pub fn get_map_mode(&self) -> Result<Ts<MapMode>, JsError> {
        into_ts(self.app().get_map_mode().into())
    }

    /// The campaign timeline: its range, the dates borders changed, and the
    /// named events. Cheap; call once after load.
    #[wasm_bindgen]
    pub fn get_timeline(&self) -> Result<Ts<TimelineData>, JsError> {
        let summary = self.app().timeline_summary();
        let change_days = summary
            .change_dates
            .iter()
            .map(|date| summary.start.days_until(date).max(0) as u32)
            .collect();
        let notes = summary
            .notes
            .iter()
            .map(|note| TimelineNote {
                label: self
                    .localization
                    .get(&note.key)
                    .map(str::to_string)
                    .unwrap_or_else(|| eu5app::humanize_note_key(&note.key)),
                key: note.key.clone(),
                date: note.date.into(),
            })
            .collect();
        into_ts(TimelineData {
            available: summary.available,
            start: summary.start.into(),
            end: summary.end.into(),
            change_days,
            change_counts: summary.change_counts,
            notes,
        })
    }

    /// Show the map on a date. Returns the same buffer parts as the other map
    /// operations through `location_arrays`; this returns the resulting state.
    #[wasm_bindgen]
    pub fn set_timeline_date(
        &mut self,
        date: Ts<Eu5DateComponents>,
    ) -> Result<Ts<TimelineChange>, JsError> {
        let date = date_from_components(&date.to_rust()?)?;
        let generation = self.app().selection_state().selection_generation();
        let change = self.app.set_timeline_date(date);
        self.timeline_change(change, generation)
    }

    fn timeline_change(
        &self,
        change: MapChange,
        generation: u64,
    ) -> Result<Ts<TimelineChange>, JsError> {
        into_ts(TimelineChange {
            date: self.app().timeline_date().into(),
            map_mode: self.app().get_map_mode().into(),
            selection_changed: self.app().selection_state().selection_generation() != generation,
            map: change.into(),
        })
    }

    /// Check if a location can be highlighted based on its terrain
    #[wasm_bindgen]
    pub fn can_highlight_location(&self, location_idx: u32) -> bool {
        let location_idx = eu5save::models::LocationIdx::new(location_idx);
        self.app().can_highlight_location(location_idx)
    }

    #[wasm_bindgen]
    pub fn handle_location_hover(&mut self, location_idx: u32) {
        let location_idx = eu5save::models::LocationIdx::new(location_idx);
        self.app.handle_location_hover(location_idx)
    }

    #[wasm_bindgen]
    pub fn clear_highlights(&mut self) {
        self.app.clear_highlights();
    }

    #[wasm_bindgen]
    pub fn highlight_location(&mut self, location_idx: u32) {
        let location_idx = eu5save::models::LocationIdx::new(location_idx);
        self.app.highlight_location(location_idx);
    }

    #[wasm_bindgen]
    pub fn highlight_country(&mut self, country_idx: u32) {
        let Some(country_idx) = eu5save::models::CountryIdx::from_value(country_idx) else {
            return;
        };
        self.app.highlight_country(country_idx);
    }

    #[wasm_bindgen]
    pub fn highlight_market(&mut self, market_id: u32) {
        let market_id = eu5save::models::MarketId::new(market_id);
        self.app.highlight_market(market_id);
    }

    /// Change the selection as a click at `location_idx` does.
    #[wasm_bindgen]
    pub fn click(
        &mut self,
        op: Ts<SelectionOp>,
        location_idx: u32,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let idx = eu5save::models::LocationIdx::new(location_idx);
        map_change_ts(self.app.click(op.to_rust()?, idx))
    }

    /// Change the selection by whole countries, whole markets or single locations.
    #[wasm_bindgen]
    pub fn change_selection(
        &mut self,
        op: Ts<SelectionOp>,
        kind: Ts<SelectionKind>,
        ids: Vec<u32>,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let set = match kind.to_rust()? {
            SelectionKind::Countries => SelectionSet::Countries(
                ids.into_iter()
                    .filter_map(eu5save::models::CountryIdx::from_value)
                    .collect(),
            ),
            SelectionKind::Markets => SelectionSet::Markets(
                ids.into_iter()
                    .map(eu5save::models::MarketId::new)
                    .collect(),
            ),
            SelectionKind::Locations => SelectionSet::Locations(
                ids.into_iter()
                    .map(eu5save::models::LocationIdx::new)
                    .collect(),
            ),
        };
        map_change_ts(self.app.change_selection(op.to_rust()?, set))
    }

    /// The selection in a form that a replace selects again. None for an
    /// empty selection.
    #[wasm_bindgen]
    pub fn selection_target(&self) -> Result<Option<Ts<SelectionTargetData>>, JsError> {
        let Some(target) = self.app().selection_target() else {
            return Ok(None);
        };
        let data = match target {
            SelectionTarget::Players => SelectionTargetData::Players,
            SelectionTarget::Set(SelectionSet::Countries(ids)) => SelectionTargetData::Countries {
                ids: ids.into_iter().map(|idx| idx.value()).collect(),
            },
            SelectionTarget::Set(SelectionSet::Markets(ids)) => SelectionTargetData::Markets {
                ids: ids.into_iter().map(|id| id.value()).collect(),
            },
            SelectionTarget::Set(SelectionSet::Locations(ids)) => SelectionTargetData::Locations {
                ids: ids.into_iter().map(|idx| idx.value()).collect(),
            },
        };
        into_ts(data).map(Some)
    }

    /// The id of the location at the center of a market. It stays the same
    /// across saves.
    #[wasm_bindgen]
    pub fn market_center_id(&self, market_id: u32) -> Option<u32> {
        let market = eu5save::models::MarketId::new(market_id);
        self.app().market_center_id(market).map(|id| id.value())
    }

    /// Clear the current selection and focus.
    #[wasm_bindgen]
    pub fn clear_selection(&mut self) -> Result<Ts<MapChangeData>, JsError> {
        map_change_ts(self.app.clear_selection())
    }

    /// Set `focused_location` to `location_idx`, entering that location's entity
    /// filter first if needed.
    #[wasm_bindgen]
    pub fn set_focused_location(
        &mut self,
        location_idx: u32,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let idx = eu5save::models::LocationIdx::new(location_idx);
        map_change_ts(self.app.set_focused_location(idx))
    }

    /// Focus `location_idx` when it is in the selection. Otherwise nothing changes.
    #[wasm_bindgen]
    pub fn focus_in_selection(&mut self, location_idx: u32) -> Result<Ts<MapChangeData>, JsError> {
        let idx = eu5save::models::LocationIdx::new(location_idx);
        map_change_ts(self.app.focus_in_selection(idx))
    }

    /// Clear the focused location.
    #[wasm_bindgen]
    pub fn clear_focus(&mut self) -> Result<Ts<MapChangeData>, JsError> {
        map_change_ts(self.app.clear_focus())
    }

    /// Clear focus if set; otherwise clear the selection.
    #[wasm_bindgen]
    pub fn clear_focus_or_selection(&mut self) -> Result<Ts<MapChangeData>, JsError> {
        map_change_ts(self.app.clear_focus_or_selection())
    }

    /// Display name for the focused location.
    #[wasm_bindgen]
    pub fn focused_location_display_name(&self) -> Option<String> {
        self.localized().presenter().focused_location_display_name()
    }

    /// Display name for the current derived entity scope.
    #[wasm_bindgen]
    pub fn scope_display_name(&self) -> Option<String> {
        self.localized().presenter().scope_display_name()
    }

    #[wasm_bindgen]
    pub fn map_projection_layout_key(&self) -> String {
        self.app().map_projection_layout_key().to_owned()
    }

    /// Paint a stored snapshot for the map overlay. The buffers of the
    /// loaded save do not change.
    #[wasm_bindgen]
    pub fn paint_map_projection(
        &self,
        mode: Ts<MapMode>,
        #[wasm_bindgen(unchecked_param_type = "AnalysisSnapshotData")] data: &[u8],
    ) -> Result<ProjectionPaintData, JsError> {
        let snapshot =
            campaign_analysis::Observation::<eu5app::analysis::Eu5Analysis>::decode(data)
                .map_err(|e| JsError::new(&e.to_string()))?;
        let frame = eu5app::analysis::frame(&snapshot);
        let paint = self
            .app()
            .paint_validated_map_projection(frame, mode.to_rust()?.into())
            .map_err(|e| JsError::new(&e.to_string()))?;
        let flags: &[u32] = bytemuck::cast_slice(paint.arrays.buffers().state_flags());
        Ok(ProjectionPaintData {
            colors: js_sys::Uint32Array::from(paint.arrays.color_data()),
            flags: js_sys::Uint32Array::from(flags),
            groups: js_sys::Uint32Array::from(paint.groups.as_slice()),
            change: MapChange {
                dirty: MapDirty::ALL,
                legend: paint.legend,
            }
            .into(),
        })
    }

    /// Return the grouping table for the current map mode as a flat Uint32Array.
    /// Each element is the raw GroupId for the corresponding GPU location index.
    /// Sentinel value `u32::MAX` means no group (unowned / no market).
    #[wasm_bindgen]
    pub fn grouping_table(&self) -> js_sys::Uint32Array {
        let table = self.app.build_grouping_table();
        let raw: Vec<u32> = table.iter().map(|(_, g)| g.raw()).collect();
        js_sys::Uint32Array::from(raw.as_slice())
    }

    /// Select all locations owned by human-controlled countries and their subjects.
    #[wasm_bindgen]
    pub fn select_players(&mut self) -> Result<Ts<MapChangeData>, JsError> {
        map_change_ts(self.app.select_players())
    }

    /// Return a summary of the current selection (entity and location counts).
    #[wasm_bindgen]
    pub fn get_selection_summary(&self) -> Result<Ts<SelectionSummaryData>, JsError> {
        let sel = self.app.selection_state();
        let summary = sel.entity_summary(&self.app);
        let total_population: u32 = sel
            .selected_locations()
            .iter()
            .filter_map(|&idx| {
                if self.app.owner_at_timeline_date(idx).is_dummy() {
                    return None;
                }
                let loc = self.app.gamestate().locations.index(idx).location();
                Some(self.app.gamestate().location_population(loc) as u32)
            })
            .sum();
        let preset = sel.preset().map(|p| match p {
            eu5app::SelectionPreset::Players => "players".to_string(),
        });
        let derived_entity_anchor = self.app.derived_entity_anchor().map(|idx| idx.value());
        let first_location_idx = if derived_entity_anchor.is_none() && summary.location_count == 1 {
            sel.selected_locations()
                .iter()
                .next()
                .map(|idx| idx.value())
        } else {
            None
        };
        into_ts(SelectionSummaryData {
            entity_count: summary.entity_count as u32,
            location_count: summary.location_count as u32,
            is_empty: sel.is_empty(),
            total_population,
            preset,
            focused_location: sel.focused_location().map(|idx| idx.value()),
            focused_location_display_name: self
                .localized()
                .presenter()
                .focused_location_display_name(),
            derived_entity_anchor,
            scope_display_name: self.localized().presenter().scope_display_name(),
            first_location_idx,
            active_profile: self.localized().presenter().active_profile_identity(),
        })
    }

    /// Get hover display data for a location based on the current interaction mode.
    /// Shows location-level detail when scoped and hovering an in-scope location.
    #[wasm_bindgen]
    pub fn get_hover_data(&self, location_id: u32) -> Result<Ts<HoverDisplayData>, JsError> {
        into_ts(
            self.localized()
                .presenter()
                .hover_data(eu5save::models::LocationIdx::new(location_id)),
        )
    }

    /// Get screenshot overlay data for the current map mode
    #[wasm_bindgen]
    pub fn get_overlay_data(&self) -> Result<Ts<ScreenshotOverlayData>, JsError> {
        let map_mode_title = self.app().get_map_mode().name().to_string();
        let save_date = format!("{}", self.app().gamestate().metadata.date.date_fmt());
        let version = &self.app().gamestate().metadata.version;
        let patch_version = format!("{}.{}.{}", version.major, version.minor, version.patch);

        let overlay_data = self.localized().presenter().get_overlay_data();
        into_ts(ScreenshotOverlayData {
            title: map_mode_title,
            save_date,
            patch_version,
            body: OverlayBodyConfig::from(overlay_data),
        })
    }

    /// Return the GPU color ID needed to center the map at a given location.
    /// Returns None if the location has no map presence (e.g. impassable terrain).
    #[wasm_bindgen]
    pub fn center_at(&self, location_idx: u32) -> Option<u32> {
        let idx = eu5save::models::LocationIdx::new(location_idx);
        self.app().center_at(idx).map(|c| c.value() as u32)
    }

    /// Return all countries with their localized identity, tag, and capital location idx.
    #[wasm_bindgen]
    pub fn get_countries(&self) -> Result<Ts<CountriesData>, JsError> {
        into_ts(self.localized().presenter().country_search_entries())
    }

    /// Return all named map-present locations for search.
    #[wasm_bindgen]
    pub fn get_locations(&self) -> Result<Ts<LocationsData>, JsError> {
        into_ts(self.localized().presenter().location_search_entries())
    }

    /// Calculate effective development scores for all nations
    #[wasm_bindgen]
    pub fn get_state_efficacy(&self) -> Result<Ts<StateEfficacyInsightData>, JsError> {
        into_ts(
            self.localized()
                .presenter()
                .calculate_state_efficacy_insight(),
        )
    }

    /// Returns the anchor location index for the best default political country,
    /// without mutating selection state.
    #[wasm_bindgen]
    pub fn political_default_country_anchor(&self) -> Option<u32> {
        self.app()
            .political_default_country_idx()
            .map(|idx| idx.value())
    }

    /// Political world scoreboard: top great powers in scope plus player
    /// countries outside the top tier.
    #[wasm_bindgen]
    pub fn get_political_world_scoreboard(&self) -> Result<Ts<PoliticalWorldScoreboard>, JsError> {
        into_ts(self.localized().presenter().political_world_scoreboard())
    }

    // ── Entity Profile Endpoints ──────────────────────────────────────────

    /// Header data for the current single-entity scope. None when empty or
    /// when the filter spans multiple entities.
    #[wasm_bindgen]
    pub fn get_entity_header(&self) -> Result<Option<Ts<EntityHeader>>, JsError> {
        option_into_ts(self.localized().presenter().entity_header())
    }

    /// Full country profile resolved from `country_idx`, independent of current map mode.
    #[wasm_bindgen]
    pub fn get_country_profile(
        &self,
        country_idx: u32,
    ) -> Result<Option<Ts<CountryProfile>>, JsError> {
        let Some(idx) = eu5save::models::CountryIdx::from_value(country_idx) else {
            return Ok(None);
        };
        option_into_ts(self.localized().presenter().country_profile_for(idx))
    }

    /// Population profile resolved from `country_idx`, independent of current map mode.
    #[wasm_bindgen]
    pub fn get_country_population_profile(
        &self,
        country_idx: u32,
    ) -> Result<Option<Ts<CountryPopulationProfile>>, JsError> {
        let Some(idx) = eu5save::models::CountryIdx::from_value(country_idx) else {
            return Ok(None);
        };
        option_into_ts(
            self.localized()
                .presenter()
                .country_population_profile_for(idx),
        )
    }

    /// The market whose center is the location with this id.
    #[wasm_bindgen]
    pub fn market_at_center_id(&self, center_id: u32) -> Option<u32> {
        let center = eu5save::models::LocationId::new(center_id);
        self.app().market_at_center_id(center).map(|id| id.value())
    }

    /// Full market profile resolved from `market_id`, independent of current map mode.
    #[wasm_bindgen]
    pub fn get_market_profile(&self, market_id: u32) -> Result<Option<Ts<MarketProfile>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        option_into_ts(self.localized().presenter().market_profile_for(id))
    }

    /// Goods section for the current market scope.
    #[wasm_bindgen]
    pub fn get_market_goods_section(&self) -> Result<Option<Ts<MarketGoodsSection>>, JsError> {
        option_into_ts(self.localized().presenter().market_goods_section())
    }

    /// Locations section for the current single-entity scope.
    #[wasm_bindgen]
    pub fn get_locations_section(&self) -> Result<Option<Ts<LocationsSection>>, JsError> {
        option_into_ts(self.localized().presenter().locations_section())
    }

    /// Diplomacy section for the current single country scope.
    /// Returns None for market entities.
    #[wasm_bindgen]
    pub fn get_diplomacy_section(&self) -> Result<Option<Ts<DiplomacySection>>, JsError> {
        option_into_ts(self.localized().presenter().diplomacy_section())
    }

    /// Full profile for a single location.
    #[wasm_bindgen]
    pub fn get_location_profile(
        &self,
        location_idx: u32,
    ) -> Result<Option<Ts<LocationProfile>>, JsError> {
        let idx = eu5save::models::LocationIdx::new(location_idx);
        option_into_ts(self.localized().presenter().location_profile_for(idx))
    }

    /// Development insight data: per-country aggregates for scatter chart and
    /// top development locations for the table view.
    #[wasm_bindgen]
    pub fn get_development_insight(&self) -> Result<Ts<DevelopmentInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_development_insight())
    }

    /// Wealth insight data: per-country realized vs ceiling aggregates
    /// and top locations by wealth.
    #[wasm_bindgen]
    pub fn get_wealth_insight(&self) -> Result<Ts<WealthInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_wealth_insight())
    }

    /// Unrealized-tax-base insight data: per-country realized vs ceiling aggregates and
    /// top locations by signed gap.
    #[wasm_bindgen]
    pub fn get_unrealized_tax_base_insight(
        &self,
    ) -> Result<Ts<UnrealizedTaxBaseInsightData>, JsError> {
        into_ts(
            self.localized()
                .presenter()
                .calculate_unrealized_tax_base_insight(),
        )
    }

    /// Wealth scope: location count, summed wealth ceiling, and
    /// summed realized tax base for the active selection or entire world.
    #[wasm_bindgen]
    pub fn get_wealth_scope(&self) -> Result<Ts<WealthScope>, JsError> {
        into_ts(self.app().get_wealth_scope())
    }

    /// Unrealized-tax-base scope: location count, signed gap, and aggregate realization
    /// ratio for the active selection or entire world.
    #[wasm_bindgen]
    pub fn get_unrealized_tax_base_scope(&self) -> Result<Ts<UnrealizedTaxBaseScope>, JsError> {
        into_ts(self.app().get_unrealized_tax_base_scope())
    }

    /// Market insight data: scoped goods pressure, scoped market stress,
    /// and top production-opportunity locations for the current filter.
    #[wasm_bindgen]
    pub fn get_market_insight(&self) -> Result<Ts<MarketInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_market_insight())
    }

    /// Who made each good last month: every country's production, valued at
    /// base and world prices, with the selection block for the current filter.
    #[wasm_bindgen]
    pub fn get_production_overview(&self) -> Result<Ts<ProductionOverviewData>, JsError> {
        into_ts(self.localized().presenter().calculate_production_overview())
    }

    /// The producers of one good last month. None when no market has the good.
    #[wasm_bindgen]
    pub fn get_good_production(
        &self,
        good: &str,
    ) -> Result<Option<Ts<GoodProductionData>>, JsError> {
        option_into_ts(self.localized().presenter().calculate_good_production(good))
    }

    /// One country's production last month, with its ranks among the
    /// producers.
    #[wasm_bindgen]
    pub fn get_country_production(
        &self,
        country_idx: u32,
    ) -> Result<Option<Ts<CountryProductionData>>, JsError> {
        let Some(idx) = eu5save::models::CountryIdx::from_value(country_idx) else {
            return Ok(None);
        };
        option_into_ts(
            self.localized()
                .presenter()
                .calculate_country_production(idx),
        )
    }

    /// Population insight data: scoped country population, concentration curve,
    /// and top populated locations for the current filter.
    #[wasm_bindgen]
    pub fn get_population_insight(&self) -> Result<Ts<PopulationInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_population_insight())
    }

    /// Population growth insight data: yearly births per country, the
    /// locations that add the most people, and the growth rate histogram.
    #[wasm_bindgen]
    pub fn get_population_growth_insight(
        &self,
    ) -> Result<Ts<PopulationGrowthInsightData>, JsError> {
        into_ts(
            self.localized()
                .presenter()
                .calculate_population_growth_insight(),
        )
    }

    /// Building levels insight data: scoped building type aggregates, foreign owner
    /// summaries, heatmap cells, and top locations by total levels.
    #[wasm_bindgen]
    pub fn get_building_levels_insight(&self) -> Result<Ts<BuildingLevelsInsightData>, JsError> {
        into_ts(
            self.localized()
                .presenter()
                .calculate_building_levels_insight(),
        )
    }

    /// Religion insight data: state religions by ruled population and per-religion
    /// follower/coverage breakdown for the current filter.
    #[wasm_bindgen]
    pub fn get_religion_insight(&self) -> Result<Ts<ReligionInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_religion_insight())
    }

    /// RGO insight data: scoped raw-material capacity by material and location,
    /// profile deltas against global share, and owner-control breakdown.
    #[wasm_bindgen]
    pub fn get_rgo_insight(&self) -> Result<Ts<RgoInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_rgo_insight())
    }

    /// Control insight data: per-country lost-development breakdown, concentration
    /// curve, and top locations by lost development for the current filter.
    #[wasm_bindgen]
    pub fn get_control_insight(&self) -> Result<Ts<ControlInsightData>, JsError> {
        into_ts(self.localized().presenter().calculate_control_insight())
    }

    /// Entity header for a specific entity resolved from `anchor_location_idx`,
    /// over that entity's full territory (ignores current selection).
    #[wasm_bindgen]
    pub fn get_entity_header_for(
        &self,
        anchor_location_idx: u32,
    ) -> Result<Option<Ts<EntityHeader>>, JsError> {
        let idx = eu5save::models::LocationIdx::new(anchor_location_idx);
        option_into_ts(self.localized().presenter().entity_header_for(idx))
    }

    /// Goods section for a specific market entity's full territory.
    #[wasm_bindgen]
    pub fn get_market_goods_section_for(
        &self,
        anchor_location_idx: u32,
    ) -> Result<Option<Ts<MarketGoodsSection>>, JsError> {
        let idx = eu5save::models::LocationIdx::new(anchor_location_idx);
        option_into_ts(self.localized().presenter().market_goods_section_for(idx))
    }

    /// Goods pressure profile for a specific market entity's full territory.
    #[wasm_bindgen]
    pub fn get_market_goods_profile(
        &self,
        market_id: u32,
    ) -> Result<Vec<Ts<ScopedGoodSummary>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        vec_into_ts(self.localized().presenter().market_goods_profile(id))
    }

    /// Production-opportunity locations for a specific market entity's full territory.
    #[wasm_bindgen]
    pub fn get_market_locations_profile(
        &self,
        market_id: u32,
    ) -> Result<Vec<Ts<MarketProductionLocationSummary>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        vec_into_ts(self.localized().presenter().market_locations_profile(id))
    }

    /// Locations section for a specific entity's full territory.
    #[wasm_bindgen]
    pub fn get_locations_section_for(
        &self,
        anchor_location_idx: u32,
    ) -> Result<Option<Ts<LocationsSection>>, JsError> {
        let idx = eu5save::models::LocationIdx::new(anchor_location_idx);
        option_into_ts(self.localized().presenter().locations_section_for(idx))
    }

    /// Diplomacy section for a specific country entity.
    /// Returns None for market entities.
    #[wasm_bindgen]
    pub fn get_diplomacy_section_for(
        &self,
        anchor_location_idx: u32,
    ) -> Result<Option<Ts<DiplomacySection>>, JsError> {
        let idx = eu5save::models::LocationIdx::new(anchor_location_idx);
        option_into_ts(self.localized().presenter().diplomacy_section_for(idx))
    }
}

#[wasm_bindgen]
pub fn setup_eu5_wasm(level: Ts<wasm_pdx_core::log_level::LogLevel>) -> Result<(), JsError> {
    let level = level.to_rust()?;
    wasm_pdx_core::console_error_panic_hook::set_once();
    wasm_pdx_core::console_writer::init_with_level(level.into());
    Ok(())
}

/// The buffers of a snapshot for the map overlay, in the format of the live
/// buffers.
#[wasm_bindgen]
#[derive(Debug)]
pub struct ProjectionPaintData {
    colors: js_sys::Uint32Array,
    flags: js_sys::Uint32Array,
    groups: js_sys::Uint32Array,
    change: MapChangeData,
}

#[wasm_bindgen]
impl ProjectionPaintData {
    #[wasm_bindgen(getter)]
    pub fn colors(&self) -> js_sys::Uint32Array {
        self.colors.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn flags(&self) -> js_sys::Uint32Array {
        self.flags.clone()
    }

    #[wasm_bindgen(getter)]
    pub fn groups(&self) -> js_sys::Uint32Array {
        self.groups.clone()
    }

    /// The legend of the painted mode.
    #[wasm_bindgen(getter)]
    pub fn change(&self) -> Result<Ts<MapChangeData>, JsError> {
        into_ts(self.change.clone())
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct BufferParts {
    ptr: *const u8,
    len: usize,
}

#[wasm_bindgen]
impl BufferParts {
    #[wasm_bindgen]
    pub fn ptr(&self) -> *const u8 {
        self.ptr
    }

    #[wasm_bindgen]
    pub fn len(&self) -> usize {
        self.len
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
}

fn _melt(data: &[u8]) -> Result<Vec<u8>, eu5save::Eu5Error> {
    let mut out = Cursor::new(Vec::new());

    // A Zstd stream holds an uncompressed text save, and a text save melts
    // to itself, so the decoded stream is the melted save.
    if pdx_zstd::is_zstd_compressed(data) {
        pdx_zstd::copy_decode(data, &mut out).map_err(|error| {
            eu5save::Eu5Error::from(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                error.to_string(),
            ))
        })?;
        return Ok(out.into_inner());
    }

    let file = eu5save::Eu5File::from_slice(data).map_err(Eu5ErrorKind::from)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    (&file).melt(options, tokens::get_tokens(), &mut out)?;
    Ok(out.into_inner())
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<js_sys::Uint8Array, JsError> {
    _melt(data)
        .map(|x| js_sys::Uint8Array::from(x.as_slice()))
        .map_err(JsError::from)
}
