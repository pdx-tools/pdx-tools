use eu5app::Eu5SaveMetadata;
use eu5app::TableCell as Eu5TableCell;
use eu5app::entity_profile::{
    ActiveProfileIdentity, CountryPopulationProfile, CountryProfile, LocationProfile, MarketProfile,
};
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
    GoodProductionData, ProductionGoodsData, ProductionInsightData,
};
use eu5app::insights::religion::presentation::ReligionInsightData;
use eu5app::insights::rgo::presentation::RgoInsightData;
use eu5app::insights::state_efficacy::presentation::StateEfficacyInsightData;
use eu5app::insights::tax::presentation::{UnrealizedTaxBaseInsightData, WealthInsightData};
use eu5app::insights::{UnrealizedTaxBaseScope, WealthScope, WorldSummary};
use eu5app::{
    CanvasDimensions, Eu5DateComponents, LandGroups, MapChange, MapDirty, MapMode as Eu5MapMode,
    OpeningView, UiCountryIdx,
};
use eu5app::{Eu5AnySaveLoader, Eu5LoadedSave};
use eu5app::{SelectionOp, SelectionSet, SelectionTarget};
use eu5save::models::Gamestate;
use eu5save::{Eu5ErrorKind, Eu5Melt};
use eu5save::{FailedResolveStrategy, MeltOptions};
use pdx_tokens::FlatResolver;
use serde::{Deserialize, Serialize};
use std::io::Write;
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
use wasm_pdx_core::blob::{BlobReader, BlobWriter, read_blob_start};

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

/// The arena of a parsed gamestate starts this large.
const GAMESTATE_ARENA_CAPACITY: usize = 100 * 1024 * 1024;

fn analysis_result(
    loaded: Eu5LoadedSave<'_, eu5app::SaveCheckSummer>,
) -> Result<Ts<analysis::AnalysisSnapshot>, JsError> {
    let (extracted, campaign_id, date, game_version) = {
        let game = &loaded.gamestate;
        let meta = game.metadata();
        if meta.playthrough_id.to_str().is_empty() {
            return Err(JsError::new("Save has no campaign ID"));
        }
        let date = Eu5DateComponents::from(meta.date);
        let version = format!(
            "{}.{}.{}",
            meta.version.major, meta.version.minor, meta.version.patch
        );
        (
            eu5app::analysis::extract(game).map_err(campaign_analysis::wasm::error)?,
            meta.playthrough_id.to_str().to_owned(),
            jomini::common::Date::from_ymd_opt(date.year, date.month, date.day)
                .ok_or_else(|| JsError::new("Save date is out of range"))?,
            version,
        )
    };
    let source = campaign_analysis::SnapshotSource {
        campaign_id,
        content_hash: loaded.observer.finish(),
        date,
        game_version,
    };
    let observation = extracted
        .observation(source)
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
            wasm_tokens::get_tokens(),
            eu5app::SaveCheckSummer::new(),
        )
        .map_err(|e| JsError::new(&format!("Failed to parse save file: {e}")))?;
        Ok(Self { parser })
    }
    pub fn meta(&self) -> Result<Ts<Eu5SaveMetadataHandle>, JsError> {
        into_ts(Eu5SaveMetadataHandle(self.parser.meta()))
    }
    pub fn parse_import(self) -> Result<Ts<analysis::AnalysisSnapshot>, JsError> {
        let arena = bumpalo::Bump::with_capacity(GAMESTATE_ARENA_CAPACITY);
        let loaded = self
            .parser
            .parse(&arena)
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
        let parser = Eu5AnySaveLoader::open_at(reader, size, wasm_tokens::get_tokens())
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
        Eu5WasmGamestate::parse(meta, |arena| self.parser.parse(arena))
            .map_err(|e| JsError::new(&format!("Failed to parse game state: {e}")))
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
        let parsed = Eu5WasmGamestate::parse(meta, |arena| loader.parse_with(arena, &mut reader));
        if let (Err(_), Some(message)) = (&parsed, reader.into_error()) {
            return Err(JsError::new(&format!(
                "Failed to read game state: {message}"
            )));
        }
        parsed.map_err(|e| JsError::new(&format!("Failed to parse game state: {e}")))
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
    let meta = eu5app::read_metadata_at(reader, size, wasm_tokens::get_tokens())?;
    Ok(Rc::new(meta))
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5WasmGamestate {
    meta: Eu5SaveMetadataHandle,
    gamestate: Gamestate<'static>,
    // Declared last so that it drops after the gamestate that borrows it
    arena: bumpalo::Bump,
}

impl Eu5WasmGamestate {
    fn parse(
        meta: Eu5SaveMetadataHandle,
        parse: impl FnOnce(&bumpalo::Bump) -> Result<Eu5LoadedSave<'_>, eu5app::Eu5LoadError>,
    ) -> Result<Self, eu5app::Eu5LoadError> {
        let arena = bumpalo::Bump::with_capacity(GAMESTATE_ARENA_CAPACITY);
        let gamestate = parse(&arena)?.gamestate;
        // SAFETY: the arena moves with the gamestate and is dropped after it
        let gamestate =
            unsafe { std::mem::transmute::<Gamestate<'_>, Gamestate<'static>>(gamestate) };
        Ok(Self {
            meta,
            gamestate,
            arena,
        })
    }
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
    app: eu5app::Eu5Workspace<'static>,
    meta: Eu5SaveMetadataHandle,
    // Declared last so that it drops after the gamestate that borrows it
    arena: bumpalo::Bump,
}

#[wasm_bindgen]
impl Eu5WasmWorkspace {
    #[wasm_bindgen]
    pub fn init(gamestate: Eu5WasmGamestate, game_bundle: &Eu5WasmGameBundle) -> Eu5WasmWorkspace {
        let Eu5WasmGamestate {
            meta,
            gamestate,
            arena,
        } = gamestate;
        Eu5WasmWorkspace {
            app: eu5app::Eu5Workspace::new(gamestate, Arc::clone(&game_bundle.game_data)),
            meta,
            arena,
        }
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
        let groups = self.app.build_grouping_table();
        js_sys::Uint32Array::from(bytemuck::cast_slice::<_, u32>(&groups))
    }

    /// The map color id of the capital that the map opens on for this save.
    /// None opens it on the whole world.
    #[wasm_bindgen]
    pub fn opening_location(&self) -> Option<u16> {
        match self.app.opening_view() {
            OpeningView::Capital { color_id } => Some(color_id.value()),
            OpeningView::World => None,
        }
    }

    /// Join a localization bundle to produce the final localized [`Eu5App`].
    #[wasm_bindgen]
    pub fn localize(self, localization: &Eu5WasmLocalizationBundle) -> Eu5App {
        Eu5App {
            app: self.app,
            localization: Arc::clone(&localization.localization),
            meta: self.meta,
            _arena: self.arena,
        }
    }
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5App {
    app: eu5app::Eu5Workspace<'static>,
    localization: Arc<Localization>,
    meta: Eu5SaveMetadataHandle,
    // Declared last so that it drops after the gamestate that borrows it
    _arena: bumpalo::Bump,
}

#[wasm_bindgen]
impl Eu5App {
    fn app(&self) -> &eu5app::Eu5Workspace<'_> {
        &self.app
    }

    fn presenter(&self) -> eu5app::Eu5Presenter<'_, 'static> {
        self.app.presenter(&self.localization)
    }

    fn location(&self, idx: u32) -> Result<eu5save::models::LocationIdx, JsError> {
        self.app
            .location_idx(idx)
            .ok_or_else(|| JsError::new(&format!("No location has index {idx}")))
    }

    fn country(&self, idx: u32) -> Result<eu5save::models::CountryIdx, JsError> {
        self.app
            .country_idx(idx)
            .ok_or_else(|| JsError::new(&format!("No country has index {idx}")))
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
    pub fn can_highlight_location(&self, location_idx: u32) -> Result<bool, JsError> {
        let location_idx = self.location(location_idx)?;
        Ok(self.app().can_highlight_location(location_idx))
    }

    #[wasm_bindgen]
    pub fn handle_location_hover(&mut self, location_idx: u32) -> Result<(), JsError> {
        let location_idx = self.location(location_idx)?;
        self.app.handle_location_hover(location_idx);
        Ok(())
    }

    #[wasm_bindgen]
    pub fn clear_highlights(&mut self) {
        self.app.clear_highlights();
    }

    #[wasm_bindgen]
    pub fn highlight_location(&mut self, location_idx: u32) -> Result<(), JsError> {
        let location_idx = self.location(location_idx)?;
        self.app.highlight_location(location_idx);
        Ok(())
    }

    #[wasm_bindgen]
    pub fn highlight_country(&mut self, country_idx: u32) -> Result<(), JsError> {
        let country_idx = self.country(country_idx)?;
        self.app.highlight_country(country_idx);
        Ok(())
    }

    #[wasm_bindgen]
    pub fn highlight_market(&mut self, market_id: u32) {
        let market_id = eu5save::models::MarketId::new(market_id);
        self.app.highlight_market(market_id);
    }

    /// Change the selection as a click at `location_idx` does. A click at an
    /// index that is not in the save changes nothing.
    #[wasm_bindgen]
    pub fn click(
        &mut self,
        op: Ts<SelectionOp>,
        location_idx: u32,
    ) -> Result<Ts<MapChangeData>, JsError> {
        let op = op.to_rust()?;
        let change = match self.app.location_idx(location_idx) {
            Some(idx) => self.app.click(op, idx),
            None => self.app.no_map_change(),
        };
        map_change_ts(change)
    }

    /// Add the whole country or market at `location_idx` to the selection, or
    /// take it out when it is in the selection.
    #[wasm_bindgen]
    pub fn toggle(&mut self, location_idx: u32) -> Result<Ts<MapChangeData>, JsError> {
        let change = match self.app.location_idx(location_idx) {
            Some(idx) => self.app.toggle(idx),
            None => self.app.no_map_change(),
        };
        map_change_ts(change)
    }

    /// Change the selection by whole countries, whole markets or single
    /// locations. Ids of countries and locations that are not in the save are
    /// left out.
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
                    .filter_map(|id| self.app.country_idx(id))
                    .collect(),
            ),
            SelectionKind::Markets => SelectionSet::Markets(
                ids.into_iter()
                    .map(eu5save::models::MarketId::new)
                    .collect(),
            ),
            SelectionKind::Locations => SelectionSet::Locations(
                ids.into_iter()
                    .filter_map(|id| self.app.location_idx(id))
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
        let idx = self.location(location_idx)?;
        map_change_ts(self.app.set_focused_location(idx))
    }

    /// Focus `location_idx` when it is in the selection. Otherwise, as for an
    /// index that is not in the save, nothing changes.
    #[wasm_bindgen]
    pub fn focus_in_selection(&mut self, location_idx: u32) -> Result<Ts<MapChangeData>, JsError> {
        let change = match self.app.location_idx(location_idx) {
            Some(idx) => self.app.focus_in_selection(idx),
            None => self.app.no_map_change(),
        };
        map_change_ts(change)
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
        self.presenter().focused_location_display_name()
    }

    /// Display name for the current derived entity scope.
    #[wasm_bindgen]
    pub fn scope_display_name(&self) -> Option<String> {
        self.presenter().scope_display_name()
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
            groups: js_sys::Uint32Array::from(bytemuck::cast_slice::<_, u32>(&paint.groups)),
            change: MapChange {
                dirty: MapDirty::ALL,
                legend: paint.legend,
            }
            .into(),
        })
    }

    /// The `GroupId` of each location for the current map mode, by GPU location
    /// index.
    #[wasm_bindgen]
    pub fn grouping_table(&self) -> js_sys::Uint32Array {
        let groups = self.app.build_grouping_table();
        js_sys::Uint32Array::from(bytemuck::cast_slice::<_, u32>(&groups))
    }

    /// Select the land of the countries that people play, without their subjects.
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
            focused_location_display_name: self.presenter().focused_location_display_name(),
            derived_entity_anchor,
            scope_display_name: self.presenter().scope_display_name(),
            first_location_idx,
            active_profile: self.presenter().active_profile_identity(),
        })
    }

    /// Get hover display data for a location based on the current interaction mode.
    /// Shows location-level detail when scoped and hovering an in-scope location.
    #[wasm_bindgen]
    pub fn get_hover_data(&self, location_id: u32) -> Result<Ts<HoverDisplayData>, JsError> {
        into_ts(self.presenter().hover_data(self.location(location_id)?))
    }

    /// Get screenshot overlay data for the current map mode
    #[wasm_bindgen]
    pub fn get_overlay_data(&self) -> Result<Ts<ScreenshotOverlayData>, JsError> {
        let map_mode_title = self.app().get_map_mode().name().to_string();
        let save_date = format!("{}", self.app().gamestate().metadata.date.date_fmt());
        let version = &self.app().gamestate().metadata.version;
        let patch_version = format!("{}.{}.{}", version.major, version.minor, version.patch);

        let overlay_data = self.presenter().get_overlay_data();
        into_ts(ScreenshotOverlayData {
            title: map_mode_title,
            save_date,
            patch_version,
            body: OverlayBodyConfig::from(overlay_data),
        })
    }

    /// The land of the subject, for the map to frame: the focused location,
    /// else the selected land by owner.
    #[wasm_bindgen]
    pub fn subject_land_groups(&self) -> Result<Ts<LandGroups>, JsError> {
        into_ts(self.app().subject_land_groups())
    }

    /// Return the GPU color ID needed to center the map at a given location.
    /// Returns None if the location has no map presence (e.g. impassable terrain).
    #[wasm_bindgen]
    pub fn center_at(&self, location_idx: u32) -> Result<Option<u32>, JsError> {
        let idx = self.location(location_idx)?;
        Ok(self.app().center_at(idx).map(|c| c.value() as u32))
    }

    /// Return all countries with their localized identity, tag, and capital location idx.
    #[wasm_bindgen]
    pub fn get_countries(&self) -> Result<Ts<CountriesData>, JsError> {
        into_ts(self.presenter().country_search_entries())
    }

    /// Return all named map-present locations for search.
    #[wasm_bindgen]
    pub fn get_locations(&self) -> Result<Ts<LocationsData>, JsError> {
        into_ts(self.presenter().location_search_entries())
    }

    /// Calculate effective development scores for all nations
    #[wasm_bindgen]
    pub fn get_state_efficacy(&self) -> Result<Ts<StateEfficacyInsightData>, JsError> {
        into_ts(self.presenter().calculate_state_efficacy_insight())
    }

    /// Returns the anchor location index for the best default political country,
    /// without mutating selection state.
    #[wasm_bindgen]
    pub fn political_default_country_anchor(&self) -> Option<u32> {
        self.app()
            .political_default_country_idx()
            .map(|idx| idx.value())
    }

    /// Whether the selection is a filter, which the names on the map follow.
    #[wasm_bindgen]
    pub fn is_filtered(&self) -> bool {
        self.app.selection_state().filter().is_some()
    }

    /// The names to set on the map, the most important first: those of the
    /// filter when there is one, or all of them.
    #[wasm_bindgen]
    pub fn map_names(&self, all: bool) -> Eu5MapNames {
        let presenter = self.presenter();
        Eu5MapNames(if all {
            presenter.unselected_map_names()
        } else {
            presenter.map_names()
        })
    }

    /// Political world scoreboard: top great powers in scope plus player
    /// countries outside the top tier.
    #[wasm_bindgen]
    pub fn get_political_world_scoreboard(&self) -> Result<Ts<PoliticalWorldScoreboard>, JsError> {
        into_ts(self.presenter().political_world_scoreboard())
    }

    // ── Entity Profile Endpoints ──────────────────────────────────────────

    /// Full country profile resolved from `country_idx`, independent of current map mode.
    #[wasm_bindgen]
    pub fn get_country_profile(
        &self,
        country_idx: u32,
    ) -> Result<Option<Ts<CountryProfile>>, JsError> {
        let idx = self.country(country_idx)?;
        option_into_ts(self.presenter().country_profile(idx))
    }

    /// Population profile resolved from `country_idx`, independent of current map mode.
    #[wasm_bindgen]
    pub fn get_country_population_profile(
        &self,
        country_idx: u32,
    ) -> Result<Option<Ts<CountryPopulationProfile>>, JsError> {
        let idx = self.country(country_idx)?;
        option_into_ts(self.presenter().country_population_profile(idx))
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
        option_into_ts(self.presenter().market_profile(id))
    }

    /// Full profile for a single location.
    #[wasm_bindgen]
    pub fn get_location_profile(
        &self,
        location_idx: u32,
    ) -> Result<Option<Ts<LocationProfile>>, JsError> {
        let idx = self.location(location_idx)?;
        option_into_ts(self.presenter().location_profile(idx))
    }

    /// Development insight data: per-country aggregates for scatter chart and
    /// top development locations for the table view.
    #[wasm_bindgen]
    pub fn get_development_insight(&self) -> Result<Ts<DevelopmentInsightData>, JsError> {
        into_ts(self.presenter().calculate_development_insight())
    }

    /// Wealth insight data: per-country realized vs ceiling aggregates
    /// and top locations by wealth.
    #[wasm_bindgen]
    pub fn get_wealth_insight(&self) -> Result<Ts<WealthInsightData>, JsError> {
        into_ts(self.presenter().calculate_wealth_insight())
    }

    /// Unrealized-tax-base insight data: per-country realized vs ceiling aggregates and
    /// top locations by signed gap.
    #[wasm_bindgen]
    pub fn get_unrealized_tax_base_insight(
        &self,
    ) -> Result<Ts<UnrealizedTaxBaseInsightData>, JsError> {
        into_ts(self.presenter().calculate_unrealized_tax_base_insight())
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
        into_ts(self.presenter().calculate_market_insight())
    }

    /// What the scope made last month, good by good: the world, the markets
    /// centered in the selection, or the selected countries' own output,
    /// with the markets or the countries in it.
    #[wasm_bindgen]
    pub fn get_production_insight(&self) -> Result<Ts<ProductionInsightData>, JsError> {
        into_ts(self.presenter().calculate_production_insight())
    }

    /// Who made one good last month: markets and countries. None when no
    /// market has the good.
    #[wasm_bindgen]
    pub fn get_good_production(
        &self,
        good: &str,
    ) -> Result<Option<Ts<GoodProductionData>>, JsError> {
        let presenter = self.presenter();
        let Some(good) = presenter.production_good(good) else {
            return Ok(None);
        };
        into_ts(presenter.calculate_good_production(good)).map(Some)
    }

    /// One country's production last month, good by good, with its ranks
    /// among the countries.
    #[wasm_bindgen]
    pub fn get_country_production(
        &self,
        country_idx: u32,
    ) -> Result<Ts<ProductionGoodsData>, JsError> {
        let idx = self.country(country_idx)?;
        into_ts(self.presenter().calculate_country_production(idx))
    }

    /// One market's production last month, good by good, with its ranks among
    /// the markets. None for an unknown market.
    #[wasm_bindgen]
    pub fn get_market_production(
        &self,
        market_id: u32,
    ) -> Result<Option<Ts<ProductionGoodsData>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        option_into_ts(self.presenter().calculate_market_production(id))
    }

    /// Population insight data: scoped country population, concentration curve,
    /// and top populated locations for the current filter.
    #[wasm_bindgen]
    pub fn get_population_insight(&self) -> Result<Ts<PopulationInsightData>, JsError> {
        into_ts(self.presenter().calculate_population_insight())
    }

    /// Population growth insight data: yearly births per country, the
    /// locations that add the most people, and the growth rate histogram.
    #[wasm_bindgen]
    pub fn get_population_growth_insight(
        &self,
    ) -> Result<Ts<PopulationGrowthInsightData>, JsError> {
        into_ts(self.presenter().calculate_population_growth_insight())
    }

    /// Building levels insight data: scoped building type aggregates, foreign owner
    /// summaries, heatmap cells, and top locations by total levels.
    #[wasm_bindgen]
    pub fn get_building_levels_insight(&self) -> Result<Ts<BuildingLevelsInsightData>, JsError> {
        into_ts(self.presenter().calculate_building_levels_insight())
    }

    /// Religion insight data: state religions by ruled population and per-religion
    /// follower/coverage breakdown for the current filter.
    #[wasm_bindgen]
    pub fn get_religion_insight(&self) -> Result<Ts<ReligionInsightData>, JsError> {
        into_ts(self.presenter().calculate_religion_insight())
    }

    /// RGO insight data: scoped raw-material capacity by material and location,
    /// profile deltas against global share, and owner-control breakdown.
    #[wasm_bindgen]
    pub fn get_rgo_insight(&self) -> Result<Ts<RgoInsightData>, JsError> {
        into_ts(self.presenter().calculate_rgo_insight())
    }

    /// Control insight data: per-country lost-development breakdown, concentration
    /// curve, and top locations by lost development for the current filter.
    #[wasm_bindgen]
    pub fn get_control_insight(&self) -> Result<Ts<ControlInsightData>, JsError> {
        into_ts(self.presenter().calculate_control_insight())
    }

    /// Goods pressure profile for a specific market entity's full territory.
    #[wasm_bindgen]
    pub fn get_market_goods_profile(
        &self,
        market_id: u32,
    ) -> Result<Vec<Ts<ScopedGoodSummary>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        vec_into_ts(self.presenter().market_goods_profile(id))
    }

    /// Production-opportunity locations for a specific market entity's full territory.
    #[wasm_bindgen]
    pub fn get_market_locations_profile(
        &self,
        market_id: u32,
    ) -> Result<Vec<Ts<MarketProductionLocationSummary>>, JsError> {
        let id = eu5save::models::MarketId::new(market_id);
        vec_into_ts(self.presenter().market_locations_profile(id))
    }
}

/// What the map needs to know of EU5 to draw it
#[derive(Debug, Clone, Copy, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu5MapSettings {
    pub width: u32,
    pub height: u32,
    pub zooms: Eu5MapZooms,
}

#[derive(Debug, Clone, Copy, Serialize, tsify::Tsify)]
#[serde(rename_all = "camelCase")]
pub struct Eu5MapZooms {
    pub borders: f32,
    pub jump_below: f32,
    pub jump: f32,
}

#[wasm_bindgen]
pub fn map_settings() -> Result<Ts<Eu5MapSettings>, JsError> {
    let world = eu5app::hemisphere_size().world();
    into_ts(Eu5MapSettings {
        width: world.width,
        height: world.height,
        zooms: Eu5MapZooms {
            borders: eu5app::LOCATION_BORDER_ZOOM,
            jump_below: eu5app::JUMP_BELOW_ZOOM,
            jump: eu5app::JUMP_ZOOM,
        },
    })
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

/// The names on the map. Their land is one buffer, which is quick to copy.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Eu5MapNames(eu5app::map_names::MapNames);

#[wasm_bindgen]
impl Eu5MapNames {
    #[wasm_bindgen]
    pub fn names(&self) -> Result<Vec<Ts<eu5app::map_names::MapName>>, JsError> {
        vec_into_ts(self.0.names().to_vec())
    }

    /// The map color ids of the land of each name, in the order of the names.
    #[wasm_bindgen]
    pub fn locations(&self) -> Vec<u16> {
        self.0
            .locations()
            .iter()
            .map(|color| color.value())
            .collect()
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

fn _melt(data: &[u8], out: &mut impl Write) -> Result<(), eu5save::Eu5Error> {
    // A Zstd stream holds an uncompressed text save, and a text save melts
    // to itself, so the decoded stream is the melted save.
    if pdx_zstd::is_zstd_compressed(data) {
        pdx_zstd::copy_decode(data, out).map_err(|error| {
            eu5save::Eu5Error::from(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                error.to_string(),
            ))
        })?;
        return Ok(());
    }

    let file = eu5save::Eu5File::from_slice(data).map_err(Eu5ErrorKind::from)?;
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
