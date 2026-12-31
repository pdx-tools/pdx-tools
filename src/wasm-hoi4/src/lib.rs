use hoi4app::{
    CountryPage, FactoryChart, GameDate, Hover, LegendEntry, MapName, MapView, SaveSummary,
    ScriptValue, SearchEntry, World, WorldMap,
};
use hoi4save::file::Hoi4FsFile;
use hoi4save::{
    Encoding, FailedResolveStrategy, Hoi4Date, Hoi4Error, Hoi4File, MeltOptions, models::Hoi4Save,
};
use rawzip::RangeReader;
use std::io::Write;
use std::sync::Arc;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::{BlobReader, BlobWriter};
use wasm_pdx_core::buffer::BufferParts;

/// Which campaign a save is of, and when
#[derive(Debug, serde::Serialize, Tsify)]
#[tsify(missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct Hoi4SaveIdentity {
    /// The same in all saves of a campaign
    pub campaign_id: Option<String>,
    pub date: GameDate,
}

/// Read only what names the save. HOI4 has no part for that, so this still
/// goes through the whole file.
#[wasm_bindgen]
pub fn read_identity(save: web_sys::Blob) -> Result<Ts<Hoi4SaveIdentity>, JsError> {
    #[derive(serde::Deserialize)]
    struct Identity {
        date: Hoi4Date,
        game_unique_id: Option<String>,
    }

    let identity: Identity = open_blob(save)?.parse(wasm_tokens::get_tokens())?;
    into_ts(Hoi4SaveIdentity {
        campaign_id: identity.game_unique_id,
        date: identity.date.into(),
    })
}

/// The variables that scripts set for a country. They are only read when asked
/// for, as those of a mod can take more memory than the rest of the save.
/// Works only in a web worker.
#[wasm_bindgen]
pub fn read_script_values(save: web_sys::Blob, tag: &str) -> Result<Vec<Ts<ScriptValue>>, JsError> {
    let variables = open_blob(save)?.parse_variables(tag.parse()?, wasm_tokens::get_tokens())?;
    let values = hoi4app::script_values(variables.unwrap_or_default());
    values.into_iter().map(into_ts).collect()
}

/// A save that is read, but not yet joined to the game files of its version
#[wasm_bindgen]
#[derive(Debug)]
pub struct Hoi4ParsedSave {
    save: Hoi4Save,
    is_meltable: bool,
}

#[wasm_bindgen]
impl Hoi4ParsedSave {
    /// Read the save in parts, so that it is never in memory as a whole.
    /// Works only in a web worker.
    pub fn read(save: web_sys::Blob) -> Result<Hoi4ParsedSave, JsError> {
        wasm_pdx_core::console_error_panic_hook::set_once();
        let mut file = open_blob(save)?;
        Ok(Self {
            is_meltable: file.encoding() == Encoding::Binary,
            save: file.parse_save(wasm_tokens::get_tokens())?,
        })
    }

    /// Such as "1.20.2"
    pub fn version(&self) -> Option<String> {
        let version = hoi4app::version_number(self.save.version.as_deref()?)?;
        Some(version.to_owned())
    }

    /// Whether the save is binary
    pub fn is_meltable(&self) -> bool {
        self.is_meltable
    }

    pub fn open(self, game: &Hoi4GameFiles) -> Hoi4World {
        Hoi4World::new(self.save, Some(Arc::clone(&game.0)))
    }

    /// Names are then keys, and there is no map.
    pub fn open_without_game(self) -> Hoi4World {
        Hoi4World::new(self.save, None)
    }
}

/// The `game.zip` of a game version. The saves of a campaign can share it.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Hoi4GameFiles(Arc<hoi4app::GameFiles>);

#[wasm_bindgen]
impl Hoi4GameFiles {
    pub fn read(zip: &[u8]) -> Result<Hoi4GameFiles, JsError> {
        Ok(Self(Arc::new(hoi4app::GameFiles::read(zip)?)))
    }
}

/// An open save. A row is the place of a country, or of a war, in the summary.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Hoi4World {
    world: World,
    map: Option<WorldMap>,
}

impl Hoi4World {
    fn new(save: Hoi4Save, game: Option<Arc<hoi4app::GameFiles>>) -> Self {
        let world = World::new(save, game);
        Self {
            map: world.map(),
            world,
        }
    }
}

#[wasm_bindgen]
impl Hoi4World {
    pub fn summary(&self) -> Result<Ts<SaveSummary>, JsError> {
        into_ts(self.world.summary())
    }

    pub fn country_page(&self, row: u32) -> Result<Option<Ts<CountryPage>>, JsError> {
        self.world.country_page(row).map(into_ts).transpose()
    }

    /// Without a war, one line for each side on the map
    pub fn side_factories(&self, war: Option<u32>) -> Result<Ts<FactoryChart>, JsError> {
        into_ts(self.world.side_factories(war))
    }

    pub fn country_factories(&self, rows: &[u32]) -> Result<Ts<FactoryChart>, JsError> {
        into_ts(self.world.country_factories(rows))
    }

    pub fn search_entries(&self) -> Result<Vec<Ts<SearchEntry>>, JsError> {
        self.world
            .search_entries()
            .into_iter()
            .map(into_ts)
            .collect()
    }

    /// Paint the location arrays for a view. Does nothing without a map.
    pub fn show(&mut self, view: Ts<MapView>) -> Result<(), JsError> {
        let view = view.to_rust()?;
        if let Some(map) = &mut self.map {
            map.show(&self.world, &view);
        }
        Ok(())
    }

    /// Light the land of a country, or of none.
    pub fn highlight(&mut self, row: Option<u32>) {
        if let Some(map) = &mut self.map {
            map.highlight(&self.world, row);
        }
    }

    /// The data of the map's locations. Empty without a map.
    pub fn location_arrays(&self) -> BufferParts {
        BufferParts::new(self.map.as_ref().map_or(&[], |x| x.arrays().as_data()))
    }

    pub fn location_color_data(&self) -> BufferParts {
        BufferParts::new(self.map.as_ref().map_or(&[], |x| x.arrays().color_data()))
    }

    pub fn location_flag_data(&self) -> BufferParts {
        let flags = self
            .map
            .as_ref()
            .map(|x| x.arrays().buffers().state_flags());
        BufferParts::new(flags.unwrap_or(&[]))
    }

    /// The row of the holder of each location, or the largest number for none
    pub fn grouping_table(&self) -> js_sys::Uint32Array {
        let groups = self.map.as_ref().map(|x| x.groups(&self.world));
        js_sys::Uint32Array::from(bytemuck::cast_slice::<_, u32>(&groups.unwrap_or_default()))
    }

    /// `undefined` without a map
    pub fn front(&self, view: Ts<MapView>) -> Result<Option<Hoi4Front>, JsError> {
        Ok(self.world.front(&view.to_rust()?).map(Hoi4Front))
    }

    pub fn legend(&self, view: Ts<MapView>) -> Result<Vec<Ts<LegendEntry>>, JsError> {
        let legend = self.world.legend(&view.to_rust()?);
        legend.into_iter().map(into_ts).collect()
    }

    /// `undefined` on water and on land that nobody holds
    pub fn hover(&self, location: u16, view: Ts<MapView>) -> Result<Option<Ts<Hover>>, JsError> {
        let hover = self.world.hover(location, &view.to_rust()?);
        hover.map(into_ts).transpose()
    }

    pub fn map_names(&self, view: Ts<MapView>) -> Result<Hoi4MapNames, JsError> {
        Ok(Hoi4MapNames(self.world.map_names(&view.to_rust()?)))
    }

    /// The locations to bring into view for a war, in one piece on a small map
    pub fn war_land(&self, row: u32, is_one_piece: bool) -> Vec<u16> {
        self.world.war_land(row, is_one_piece)
    }

    /// The locations that a country holds or owns
    pub fn country_land(&self, row: u32) -> Vec<u16> {
        self.world.country_land(row)
    }
}

/// Where enemies stand next to each other
#[wasm_bindgen]
#[derive(Debug)]
pub struct Hoi4Front(hoi4app::Front);

#[wasm_bindgen]
impl Hoi4Front {
    /// The number of the holder of each location, and 0 for none
    pub fn sides(&self) -> Vec<u16> {
        self.0.holders.clone()
    }

    /// The two numbers of each pair at war, one pair after another
    pub fn facing(&self) -> Vec<u16> {
        self.0.enemies.clone()
    }
}

/// The names on the map. Their land is one buffer, which is quick to copy.
#[wasm_bindgen]
#[derive(Debug)]
pub struct Hoi4MapNames(hoi4app::MapNames);

#[wasm_bindgen]
impl Hoi4MapNames {
    pub fn names(&self) -> Result<Vec<Ts<MapName>>, JsError> {
        self.0.names.iter().cloned().map(into_ts).collect()
    }

    /// The map locations of each name, in the order of the names
    pub fn locations(&self) -> Vec<u16> {
        self.0.locations.clone()
    }
}

fn open_blob(save: web_sys::Blob) -> Result<Hoi4FsFile<RangeReader<BlobReader>>, JsError> {
    let reader = BlobReader::streaming(save)?;
    let size = reader.size();
    Ok(Hoi4File::from_reader(RangeReader::new(reader, 0..size))?)
}

fn into_ts<T>(value: T) -> Result<Ts<T>, JsError>
where
    T: serde::Serialize + Tsify,
{
    Ok(value.into_ts()?)
}

fn _melt(data: &[u8], out: &mut impl Write) -> Result<(), Hoi4Error> {
    let file = Hoi4File::from_slice(data)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    file.melt(options, wasm_tokens::get_tokens(), out)?;
    Ok(())
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<web_sys::Blob, JsError> {
    let mut out = BlobWriter::new();
    _melt(data, &mut out)?;
    Ok(out.finish()?)
}
