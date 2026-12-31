//! Compile the game data and the map from the files of an installation

use crate::GameData;
use crate::game_data::{Province, State, StateId};
use anyhow::{Context, bail, ensure};
use pdx_game_data::install::{
    Fields, GameFileSource, Localization, ScriptColor, build_world, read_script, read_scripts,
};
use pdx_game_data::{Names, ProvinceId, ProvinceKind, readable_key};
use pdx_map::{HemisphereSize, Rgb, World};
use serde::Deserialize;
use serde::de::IgnoredAny;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Half of the map, which is what [`pdx_map::MapBundle::open`] asks for
const HEMISPHERE: HemisphereSize<u32> = HemisphereSize::new(2816, 2048);

const FLAGS_DIR: &str = "gfx/flags";

#[derive(Debug)]
pub struct CompiledGame {
    pub data: GameData,
    pub world: World,
}

pub fn compile<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<CompiledGame> {
    let definitions = parse_definitions(&fs.read_file("map/definition.csv")?)?;
    let (image, width) = read_bitmap(&fs.read_file("map/provinces.bmp")?)?;
    let world = build_world(&image, width, |color| Some(definitions.get(&color)?.0))?;
    ensure!(
        world.west().size() == HEMISPHERE,
        "the map has another size than the app expects"
    );

    let mut provinces = vec![
        Province {
            kind: ProvinceKind::Land,
            state: None,
        };
        world.location_capacity()
    ];
    let index = |id: u32| {
        ProvinceId::new(id)
            .map(|id| usize::from(id.location().value()))
            .filter(|index| *index < world.location_capacity())
            .with_context(|| format!("the map has no province {id}"))
    };
    for (id, kind) in definitions.values() {
        provinces[index(id.value().into())?].kind = *kind;
    }

    let localization = Localization::read(fs, "localisation/english")?;
    let name = |key: &str| {
        let name = localization.name(key);
        name.unwrap_or_else(|| readable_key(key))
    };

    let mut states = Vec::new();
    for StateFile { state } in read_scripts(fs, "history/states")? {
        let id = StateId::new(state.id);
        for province in state.provinces {
            provinces[index(province)?].state = Some(id);
        }
        states.push(State {
            id,
            name: name(&state.name),
        });
    }
    states.sort_by_key(|x| x.id);

    let cities = (1..=provinces.len() as u32)
        .filter_map(|id| {
            let name = localization.name(&format!("VICTORY_POINTS_{id}"))?;
            Some((ProvinceId::new(id)?, name))
        })
        .collect();

    let colors = country_colors(fs)?;
    let ideologies: IdeologyFile = read_script(fs, "common/ideologies/00_ideologies.txt")?;
    let ideologies: Vec<_> = (ideologies.ideologies.0.into_iter())
        .map(|(key, _)| key)
        .collect();

    let mut resources = Vec::new();
    for file in read_scripts::<ResourceFile, _>(fs, "common/resources")? {
        resources.extend(file.resources.0.into_iter().map(|(key, _)| key));
    }

    let resource_names = resources.iter().map(|key| {
        let name = localization.name(&format!("state_resource_{key}"));
        Some((key.clone(), name?))
    });

    Ok(CompiledGame {
        data: GameData {
            provinces,
            states,
            cities,
            country_names: country_names(fs, &localization, &colors, &ideologies)?,
            colors: colors.into_iter().collect(),
            flags: flag_keys(fs)?,
            ideologies,
            resource_names: resource_names.flatten().collect(),
        },
        world,
    })
}

/// The keys of the flags, sorted. The same directory holds smaller versions of
/// each in directories of their own.
fn flag_keys<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<Vec<String>> {
    let mut keys: Vec<_> = fs
        .walk_directory(FLAGS_DIR, &[".tga"])?
        .iter()
        .filter_map(|path| {
            path.strip_prefix(FLAGS_DIR)?
                .strip_prefix('/')?
                .strip_suffix(".tga")
        })
        .filter(|key| !key.contains('/'))
        .map(str::to_owned)
        .collect();
    keys.sort_unstable();
    Ok(keys)
}

/// The key and the file of each flag, in the order of the atlases
pub fn flag_files(data: &GameData) -> Vec<(String, String)> {
    let file = |key: &String| (key.clone(), format!("{FLAGS_DIR}/{key}.tga"));
    data.flags.iter().map(file).collect()
}

/// The names of the tags and cosmetic tags, including those that depend on the
/// ideology, the overlord, or the autonomy
fn country_names<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &Localization,
    colors: &BTreeMap<String, [u8; 3]>,
    ideologies: &[String],
) -> anyhow::Result<Names> {
    let mut keys = BTreeSet::new();
    // Other files have a few names as well
    for tag in colors.keys() {
        keys.insert(tag.clone());
        keys.extend(ideologies.iter().map(|x| format!("{tag}_{x}")));
    }
    let mut countries = Localization::default();
    for file in ["countries", "countries_cosmetic"] {
        let path = format!("localisation/english/{file}_l_english.yml");
        countries.add_file(&String::from_utf8(fs.read_file(&path)?)?);
    }
    // `ENG_DEF` is "the United Kingdom", and `ENG_ADJ` is "British"
    let is_name = |key: &&str| {
        let key = key.to_ascii_lowercase();
        !key.ends_with("_def") && !key.ends_with("_adj")
    };
    keys.extend(countries.keys().filter(is_name).map(str::to_owned));

    let name = |key: String| Some((localization.name(&key)?, key));
    let names = keys.into_iter().filter_map(name);
    Ok(names.map(|(name, key)| (key, name)).collect())
}

/// The colors of the tags and the cosmetic tags. The file of a tag has one,
/// which `colors.txt` can replace.
fn country_colors<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<BTreeMap<String, [u8; 3]>> {
    let mut colors = BTreeMap::new();
    for file in read_scripts::<Fields<String>, _>(fs, "common/country_tags")? {
        for (tag, path) in file.0 {
            // `dynamic_tags = yes` is not a tag, and some tags have no file
            let path = format!("common/{path}");
            if fs.file_exists(&path) {
                let country: ColorScript = read_script(fs, &path)?;
                colors.extend(country.color.map(|color| (tag, bytes(color))));
            }
        }
    }
    for file in ["colors.txt", "cosmetic.txt"] {
        let countries: Fields<ColorScript> = read_script(fs, &format!("common/countries/{file}"))?;
        for (key, country) in countries.0 {
            colors.extend(country.color.map(|color| (key, bytes(color))));
        }
    }
    Ok(colors)
}

fn bytes(color: ScriptColor) -> [u8; 3] {
    [color.0.r(), color.0.g(), color.0.b()]
}

/// Read `map/definition.csv`: the number and the kind of a province by its
/// color on the map
fn parse_definitions(data: &[u8]) -> anyhow::Result<HashMap<Rgb, (ProvinceId, ProvinceKind)>> {
    let mut result = HashMap::new();
    for line in String::from_utf8_lossy(data).lines() {
        let fields: Vec<_> = line.split(';').collect();
        let [id, r, g, b, kind, ..] = fields[..] else {
            bail!("definition.csv has a line without a province: {line}");
        };
        let kind = match kind {
            "sea" => ProvinceKind::Sea,
            "lake" => ProvinceKind::Lake,
            "land" => ProvinceKind::Land,
            _ => bail!("province {id} has the unknown kind {kind}"),
        };
        // Province 0 stands for none
        if let Some(id) = ProvinceId::new(id.parse()?) {
            result.insert(Rgb::new(r.parse()?, g.parse()?, b.parse()?), (id, kind));
        }
    }
    Ok(result)
}

/// Decode a 24-bit bitmap into RGB rows from top to bottom, and its width
fn read_bitmap(data: &[u8]) -> anyhow::Result<(Vec<u8>, u32)> {
    let bmp = rawbmp::Bmp::parse(data).context("unable to read provinces.bmp")?;
    let header = &bmp.dib_header;
    ensure!(
        header.bpp == 24 && header.height > 0,
        "provinces.bmp has another format than the app expects"
    );

    let mut rows: Vec<_> = bmp.data().collect();
    rows.reverse();
    let mut image = Vec::with_capacity(data.len());
    for row in rows {
        for [b, g, r] in row.as_chunks::<3>().0 {
            image.extend([r, g, b]);
        }
    }
    Ok((image, header.width.unsigned_abs()))
}

#[derive(Debug, Deserialize)]
struct StateFile {
    state: StateScript,
}

#[derive(Debug, Deserialize)]
struct StateScript {
    id: u16,
    name: String,
    provinces: Vec<u32>,
}

#[derive(Debug, Deserialize)]
struct ColorScript {
    color: Option<ScriptColor>,
}

#[derive(Debug, Deserialize)]
struct IdeologyFile {
    ideologies: Fields<IgnoredAny>,
}

#[derive(Debug, Deserialize)]
struct ResourceFile {
    resources: Fields<IgnoredAny>,
}
