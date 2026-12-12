//! Parse the files of an EU4 installation into its [game data](super::Game).

mod area;
mod continents;
mod cultures;
pub mod map;
mod modifiers;
mod personalities;
mod regions;
mod religion;
pub mod sprites;
mod superregion;
mod vec_pair;

use crate::game_data as model;
use anyhow::Context;
use eu4save::{CountryTag, ProvinceId};
use jomini::{Windows1252Encoding, text::syntax};
use map::GameProvince;
use rawbmp::{Pixels, Rgb};
use regex::Regex;
use serde::{Deserialize, de::IgnoredAny};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

fn deserialize<'a, T: Deserialize<'a>>(data: &'a [u8]) -> Result<T, syntax::de::Error> {
    syntax::parse(data).deserialize(Windows1252Encoding::new())
}

/// The files of a game installation, by their path relative to its root
pub trait GameFileSource {
    fn read_file(&self, path: &str) -> anyhow::Result<Vec<u8>>;
    fn file_exists(&self, path: &str) -> bool;

    /// The files under a directory whose names end with one of `ends_with`,
    /// in the order of their paths. Where two files define the same thing,
    /// the parser keeps what the later file has.
    fn walk_directory(&self, path: &str, ends_with: &[&str]) -> anyhow::Result<Vec<String>>;
}

/// The game data of an installation, before it is compiled into the model
#[derive(Debug)]
#[cfg_attr(test, derive(Default))]
pub struct RawGameData {
    localization: HashMap<String, String>,
    countries: Vec<Country>,
    trade_companies: HashMap<String, String>,
    personalities: HashMap<String, String>,
    advisors: HashMap<String, String>,
    total_provinces: usize,
    provinces: Vec<GameProvince>,
    areas: Vec<(String, Vec<ProvinceId>)>,
    regions: Vec<(String, Vec<String>)>,
    superregions: Vec<(String, Vec<String>)>,
    continents: Vec<(String, Vec<ProvinceId>)>,
    culture_groups: Vec<(String, Vec<String>)>,
    terrain: Vec<String>,
    religions: Vec<religion::Religion>,
    religious_rebels: HashMap<String, religion::ReligiousRebels>,
    units: Vec<(String, UnitFile)>,
    modifiers: modifiers::ModifierCatalog,

    /// Each trade company investment and the texture of its sprite, sorted
    pub trade_company_investment_images: Vec<(String, String)>,
    /// Each ruler personality and the texture of its icon, sorted
    pub ruler_personality_images: Vec<(String, String)>,
    /// Each advisor type and the texture of its portrait, sorted
    pub advisor_images: Vec<(String, String)>,
}

impl RawGameData {
    /// Parse the files of an installation of a version, like `1.37`, whose
    /// terrain rules differ from those of other versions
    pub fn from_source<S: GameFileSource + ?Sized>(
        fs: &S,
        game_version: &str,
    ) -> anyhow::Result<Self> {
        let localization = english_localization(fs)?;

        let countries = generate_countries(fs, &localization)?;
        let (trade_companies, trade_company_investment_images) =
            generate_trade_company_investments(fs, &localization)?;
        let (personalities, ruler_personality_images) =
            generate_ruler_personalities(fs, &localization)?;
        let (advisors, advisor_images) = generate_advisors(fs, &localization)?;
        let center_locations = process_province_definitions(fs)?;
        let terrain_txt = map::parse_terrain_txt(&fs.read_file("map/terrain.txt")?)?;
        let (total_provinces, provinces) =
            generate_provinces(fs, game_version, &terrain_txt, &center_locations)?;
        let terrain = terrain_txt.categories.into_iter().map(|x| x.0).collect();

        let areas = generate_areas(fs)?;
        let regions = generate_regions(fs)?;
        let superregions = generate_superregions(fs)?;
        let continents = generate_continents(fs)?;
        let culture_groups = generate_culture_groups(fs)?;
        let (religions, religious_rebels) = generate_religions(fs, &localization)?;
        let units = extract_units(fs)?;
        let modifiers = modifiers::extract(fs, &localization).context("modifier catalog error")?;

        Ok(Self {
            localization,
            countries,
            trade_companies,
            personalities,
            advisors,
            total_provinces,
            provinces,
            areas,
            regions,
            superregions,
            continents,
            culture_groups,
            terrain,
            religions,
            religious_rebels,
            units,
            modifiers,
            trade_company_investment_images,
            ruler_personality_images,
            advisor_images,
        })
    }

    /// The game data model, which borrows its strings from here
    pub fn game(&self) -> model::Game<'_> {
        let countries = self
            .countries
            .iter()
            .map(|country| model::Country {
                tag: country.tag.as_str(),
                name: country.name.as_str(),
                adjective: country.adjective.as_str(),
                culturegfx: country.culturegfx.as_str(),
            })
            .collect();

        fn province_lists(lists: &[(String, Vec<ProvinceId>)]) -> Vec<model::EntryU16List<'_>> {
            lists
                .iter()
                .map(|(key, provinces)| model::EntryU16List {
                    key: key.as_str(),
                    value: provinces.iter().map(|id| id.as_u16()).collect(),
                })
                .collect()
        }
        fn string_lists(lists: &[(String, Vec<String>)]) -> Vec<model::EntryStringList<'_>> {
            lists
                .iter()
                .map(|(key, values)| model::EntryStringList {
                    key: key.as_str(),
                    value: values.iter().map(String::as_str).collect(),
                })
                .collect()
        }
        fn sorted_strings(map: &HashMap<String, String>) -> Vec<model::EntryString<'_>> {
            let mut entries: Vec<_> = map
                .iter()
                .map(|(key, value)| model::EntryString {
                    key: key.as_str(),
                    value: value.as_str(),
                })
                .collect();
            entries.sort_unstable_by_key(|x| x.key);
            entries
        }

        let provinces = self
            .provinces
            .iter()
            .map(|province| model::Province {
                id: province.id.as_u16(),
                terrain: province.terrain.map(map::TerrainId::index),
                province_is_on_an_island: province.province_is_on_an_island,
                center_x: province.center.0,
                center_y: province.center.1,
                climate: province.climate,
                has_port: province.has_port,
                kind: province.kind,
            })
            .collect();

        // Keep culture and terrain names, and area names that lack the _area
        // suffix, like basque_country.
        let keys: HashSet<&str> = self
            .areas
            .iter()
            .map(|(area, _)| area.as_str())
            .chain(
                self.culture_groups
                    .iter()
                    .flat_map(|(_, cultures)| cultures.iter().map(String::as_str)),
            )
            .chain(self.terrain.iter().map(String::as_str))
            .collect();
        let mut localization: Vec<_> = self
            .localization
            .iter()
            .filter(|(k, _v)| {
                k.starts_with("building_")
                    || k.ends_with("_area")
                    || k.ends_with("_superregion")
                    || k.ends_with("_region")
                    || keys.contains(k.as_str())
            })
            .map(|(key, value)| model::EntryString {
                key: key.as_str(),
                value: value.as_str(),
            })
            .collect();
        localization.sort_unstable_by_key(|x| x.key);

        let religions = self
            .religions
            .iter()
            .map(|religion| {
                let rebels = self.religious_rebels.get(&religion.id);
                model::Religion {
                    key: religion.id.as_str(),
                    group: religion.group.as_str(),
                    name: religion.name.as_str(),
                    allowed_conversion: religion
                        .allowed_conversions
                        .iter()
                        .map(String::as_str)
                        .collect(),
                    negotiate_convert_on_dominant_religion: rebels
                        .is_some_and(|x| x.negotiate_convert_on_dominant_religion),
                    force_convert_on_break: rebels.is_some_and(|x| x.force_convert_on_break),
                    color: religion.colors,
                }
            })
            .collect();

        let mut land_units = Vec::new();
        let mut naval_units = Vec::new();
        for (name, unit) in &self.units {
            let land = |kind| model::LandUnit {
                name: name.as_str(),
                kind,
                maneuver: unit.maneuver,
                offensive_morale: unit.offensive_morale,
                defensive_morale: unit.defensive_morale,
                offensive_fire: unit.offensive_fire,
                defensive_fire: unit.defensive_fire,
                offensive_shock: unit.offensive_shock,
                defensive_shock: unit.defensive_shock,
            };
            let naval = |kind| model::NavalUnit {
                name: name.as_str(),
                kind,
                hull_size: unit.hull_size,
                base_cannons: unit.base_cannons,
                blockade: unit.blockade,
                sail_speed: unit.sail_speed,
                sailors: unit.sailors,
            };
            match unit._type {
                UnitKind::Infantry => land_units.push(land(model::LandUnitKind::Infantry)),
                UnitKind::Cavalry => land_units.push(land(model::LandUnitKind::Cavalry)),
                UnitKind::Artillery => land_units.push(land(model::LandUnitKind::Artillery)),
                UnitKind::HeavyShip => naval_units.push(naval(model::NavalUnitKind::HeavyShip)),
                UnitKind::LightShip => naval_units.push(naval(model::NavalUnitKind::LightShip)),
                UnitKind::Galley => naval_units.push(naval(model::NavalUnitKind::Galley)),
                UnitKind::Transport => naval_units.push(naval(model::NavalUnitKind::Transport)),
            }
        }

        model::Game {
            countries,
            total_provinces: self.total_provinces as u32,
            provinces,
            localization,
            areas: province_lists(&self.areas),
            regions: string_lists(&self.regions),
            superregions: string_lists(&self.superregions),
            continents: province_lists(&self.continents),
            culture_groups: string_lists(&self.culture_groups),
            trade_companies: sorted_strings(&self.trade_companies),
            personalities: sorted_strings(&self.personalities),
            advisors: sorted_strings(&self.advisors),
            religions,
            land_units,
            naval_units,
            terrain: self.terrain.iter().map(String::as_str).collect(),
            modifiers: self.modifiers.to_model(),
        }
    }
}

fn english_localization<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<HashMap<String, String>> {
    let mut result = HashMap::new();

    // Walk the localisation directory to find all english.yml files
    let localization_files = fs.walk_directory("localisation", &["english.yml"])?;

    for file_path in localization_files {
        let data = String::from_utf8(fs.read_file(&file_path)?)
            .with_context(|| format!("{file_path} is not UTF-8"))?;
        let locals = parse_localization(&data);
        result.extend(locals);
    }

    Ok(result)
}

fn parse_localization(data: &str) -> HashMap<String, String> {
    let quote_container = Regex::new("\"(.*)\"").unwrap();
    let mut result = HashMap::new();
    for line in data.lines().skip(1) {
        let mut splits = line.split(':');
        if let Some(field) = splits.next() {
            let key = field.trim();

            // skip comments and blanks
            if key.starts_with('#') || key.is_empty() {
                continue;
            }

            if let Some(field2) = splits.next() {
                let rest = splits.collect::<Vec<_>>().join(":");
                let value = format!("{}:{}", field2, rest);
                if let Some(caps) = quote_container.captures(&value) {
                    result.insert(key.to_string(), caps.get(1).unwrap().as_str().to_string());
                }
            }
        }
    }
    result
}

#[derive(Debug)]
struct Country {
    tag: CountryTag,
    name: String,
    adjective: String,
    culturegfx: String,
}

fn generate_countries<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &HashMap<String, String>,
) -> anyhow::Result<Vec<Country>> {
    let mut tags = BTreeSet::new();
    for file in fs.walk_directory("common/country_tags", &[".txt"])? {
        let data = fs.read_file(&file)?;
        let file_tags: HashMap<CountryTag, IgnoredAny> =
            deserialize(&data).with_context(|| format!("unable to parse {file}"))?;
        tags.extend(file_tags.into_keys());
    }

    let mut countries = Vec::new();
    for tag in tags {
        let name = localization
            .get(tag.as_str())
            .with_context(|| format!("country {tag} lacks a name"))?;
        let adjective = localization
            .get(&format!("{tag}_ADJ"))
            .with_context(|| format!("country {tag} lacks an adjective"))?;
        countries.push(Country {
            tag,
            name: name.clone(),
            adjective: adjective.clone(),
            culturegfx: String::from("westerngfx"),
        });
    }

    Ok(countries)
}

/// Localized names by key, and the texture of each key's image sorted by key
type NamesAndImages = (HashMap<String, String>, Vec<(String, String)>);

/// The names of the trade company investments, and the texture of each
fn generate_trade_company_investments<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &HashMap<String, String>,
) -> anyhow::Result<NamesAndImages> {
    #[derive(Debug, Deserialize)]
    struct InvestmentData {
        pub sprite: String,
    }

    let mut data: HashMap<String, InvestmentData> = HashMap::new();
    for file in fs.walk_directory("common/tradecompany_investments", &[".txt"])? {
        let file_data = fs.read_file(&file)?;
        let investments: HashMap<String, InvestmentData> =
            deserialize(&file_data).with_context(|| format!("unable to parse {file}"))?;
        data.extend(investments);
    }

    let gfx_data = fs.read_file("interface/trade_company_investments_view.gfx")?;
    let gfx = sprites::parse_sprites(gfx_data.as_slice());
    let sprites: HashMap<String, PathBuf> =
        gfx.into_iter().map(|x| (x.name, x.texturefile)).collect();
    let mut sprite_images = data
        .iter()
        .map(|(name, investment)| {
            let sprite_path = sprites.get(&investment.sprite).unwrap();
            (name.clone(), sprite_path.display().to_string())
        })
        .collect::<Vec<_>>();

    // Sort for a deterministic montage: the source is a hash map, whose
    // iteration order otherwise reshuffles the atlas on every build.
    sprite_images.sort_by(|a, b| a.0.cmp(&b.0));

    let name_ids: HashSet<_> = data.keys().map(|name_id| name_id.as_str()).collect();

    let translate: HashMap<_, _> = localization
        .iter()
        .filter_map(|(k, v)| {
            if name_ids.contains(k.as_str()) {
                Some((k.clone(), v.replace("[Root.GetAdjective] ", "")))
            } else {
                None
            }
        })
        .collect();

    Ok((translate, sprite_images))
}

/// The names of the ruler personalities, and the texture of each
fn generate_ruler_personalities<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &HashMap<String, String>,
) -> anyhow::Result<NamesAndImages> {
    let personality_files = fs.walk_directory("common/ruler_personalities", &[".txt"])?;

    let mut personalities_map: HashMap<String, PathBuf> = HashMap::new();
    for person_file in personality_files {
        let data = fs.read_file(&person_file)?;
        let parsed_persons = personalities::personalities(data.as_slice());

        for (personality, possible_traits) in parsed_persons.into_iter() {
            let actual_trait = possible_traits
                .iter()
                .find_map(|possible| {
                    let p = format!("gfx/interface/ideas_EU4/{}.dds", possible);
                    let backup = format!(
                        "gfx/interface/ideas_EU4/{}.dds",
                        possible.replace("_opposite", "")
                    );

                    if fs.file_exists(&p) {
                        Some(p)
                    } else if fs.file_exists(&backup) {
                        Some(backup)
                    } else {
                        None
                    }
                })
                .ok_or_else(|| {
                    anyhow::anyhow!("unable to find personality imaging for {}", personality)
                })?;

            personalities_map.insert(personality, PathBuf::from(actual_trait));
        }
    }

    let mut personalities_order = personalities_map
        .iter()
        .map(|(name, path)| (name.clone(), path.display().to_string()))
        .collect::<Vec<_>>();
    personalities_order.sort_unstable();

    let translate: HashMap<_, _> = localization
        .iter()
        .filter(|(k, _v)| personalities_map.contains_key(*k))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();

    Ok((translate, personalities_order))
}

/// The names of the advisor types, and the texture of each
fn generate_advisors<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &HashMap<String, String>,
) -> anyhow::Result<NamesAndImages> {
    let advisor_files = fs.walk_directory("common/advisortypes", &[".txt"])?;

    let mut advisors = Vec::new();
    for advisor_file in advisor_files {
        let data = fs.read_file(&advisor_file)?;
        let advise: HashMap<String, IgnoredAny> = deserialize(&data)?;

        for advisor in advise.keys() {
            advisors.push((advisor.clone(), localization.get(advisor).unwrap().clone()));
        }
    }

    let mut advisors_montage = advisors
        .iter()
        .map(|(advisor, _)| {
            let advisor_path = format!("gfx/interface/advisors/{}.dds", advisor);
            (advisor.clone(), advisor_path)
        })
        .collect::<Vec<_>>();

    // Sort for a deterministic montage: the source is a hash map, whose
    // iteration order otherwise reshuffles the atlas on every build.
    advisors_montage.sort_by(|a, b| a.0.cmp(&b.0));

    let translate = advisors.into_iter().collect::<HashMap<_, _>>();

    Ok((translate, advisors_montage))
}

fn generate_provinces<S: GameFileSource + ?Sized>(
    fs: &S,
    game_version: &str,
    terrain: &map::Terrain,
    center_locations: &HashMap<u16, (u16, u16)>,
) -> anyhow::Result<(usize, Vec<GameProvince>)> {
    let default_map = map::parse_default_map(&fs.read_file("map/default.map")?)
        .context("unable to parse map/default.map")?;
    let ocean_provs: HashSet<_> = default_map.sea_starts.iter().copied().collect();
    let lake_provs: HashSet<_> = default_map.lakes.iter().copied().collect();
    let water_provs: HashSet<_> = ocean_provs
        .iter()
        .chain(lake_provs.iter())
        .map(|id| id.as_u16())
        .collect();

    let climate = if fs.file_exists("map/climate.txt") {
        map::parse_climate(&fs.read_file("map/climate.txt")?)?
    } else {
        map::ClimateData::default()
    };
    let impassable_provs: HashSet<_> = climate.impassable.iter().map(|id| id.as_u16()).collect();
    let climates = climate.climates();

    // A save has a province for each id that the map allows, and
    // definition.csv need not define each of them
    let total_provs = default_map.max_provinces.checked_sub(1);
    let total_provs = total_provs.context("default.map allows no provinces")?;
    let definitions = fs.read_file("map/definition.csv")?;
    let provinces = map::ProvinceRaster::decode(&definitions, &fs.read_file("map/provinces.bmp")?)?;

    let island_size_limit = map::parse_island_size_limit(&fs.read_file("common/defines.lua")?)?;
    let island_provs = map::calculate_island_provinces(
        &provinces,
        &water_provs,
        &impassable_provs,
        island_size_limit,
    );

    let sea_provs = ocean_provs.iter().map(|id| id.as_u16()).collect();
    let port_provs = map::calculate_port_provinces(&provinces, &sea_provs);

    let trees = fs
        .file_exists("map/trees.bmp")
        .then(|| fs.read_file("map/trees.bmp"))
        .transpose()?;
    let calculated_terrains = map::calculate_province_terrains(
        &provinces,
        terrain,
        &fs.read_file("map/terrain.bmp")?,
        trees.as_deref(),
        map::TerrainOverridePrecedence::for_game_version(game_version),
    )?;

    use model::ProvinceKind;
    let mut result = Vec::new();
    for (&id, &center) in center_locations.iter().filter(|&(&id, _)| id != 0) {
        let kind = if ocean_provs.contains(&ProvinceId::new(id)) {
            ProvinceKind::Ocean
        } else if lake_provs.contains(&ProvinceId::new(id)) {
            ProvinceKind::Lake
        } else if impassable_provs.contains(&id) {
            ProvinceKind::Wasteland
        } else {
            ProvinceKind::Land
        };
        let terrain = match kind {
            ProvinceKind::Land => Some(
                calculated_terrains
                    .get(&id)
                    .copied()
                    .with_context(|| format!("terrain is missing for province {id}"))?,
            ),
            _ => None,
        };

        let id = ProvinceId::new(id);
        result.push(GameProvince {
            id,
            kind,
            terrain,
            province_is_on_an_island: island_provs.contains(&id.as_u16()),
            has_port: port_provs.contains(&id.as_u16()),
            climate: climates
                .get(&id)
                .copied()
                .unwrap_or(model::Climate::Temperate),
            center,
        });
    }

    result.sort_by_key(|x| x.id);
    result.dedup();

    let mapped_water = ocean_provs
        .iter()
        .chain(lake_provs.iter())
        .filter(|id| center_locations.contains_key(&id.as_u16()))
        .collect::<HashSet<_>>();
    let emitted_water = result
        .iter()
        .filter(|province| matches!(province.kind, ProvinceKind::Ocean | ProvinceKind::Lake))
        .map(|province| &province.id)
        .collect::<HashSet<_>>();
    anyhow::ensure!(
        mapped_water == emitted_water,
        "mapped water province mismatch: missing={:?}, unexpected={:?}",
        mapped_water.difference(&emitted_water),
        emitted_water.difference(&mapped_water),
    );

    Ok((total_provs, result))
}

fn generate_areas<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<Vec<(String, Vec<ProvinceId>)>> {
    let data = fs.read_file("map/area.txt")?;
    let mut data = area::parse_areas(&data).into_iter().collect::<Vec<_>>();
    data.sort_unstable_by(|(key1, _), (key2, _)| key1.cmp(key2));
    Ok(data)
}

fn generate_regions<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<Vec<(String, Vec<String>)>> {
    let data = fs.read_file("map/region.txt")?;
    let mut data = regions::parse_regions(&data)
        .into_iter()
        .collect::<Vec<_>>();
    data.sort_unstable_by(|(key1, _), (key2, _)| key1.cmp(key2));
    Ok(data)
}

fn generate_superregions<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<Vec<(String, Vec<String>)>> {
    let data = fs.read_file("map/superregion.txt")?;
    let mut data = superregion::parse_superregions(&data)
        .into_iter()
        .collect::<Vec<_>>();
    data.sort_unstable_by(|(key1, _), (key2, _)| key1.cmp(key2));
    Ok(data)
}

fn generate_continents<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<Vec<(String, Vec<ProvinceId>)>> {
    let data = fs.read_file("map/continent.txt")?;
    let mut data = continents::parse_continents(&data)
        .into_iter()
        .collect::<Vec<_>>();
    data.sort_unstable_by(|(key1, _), (key2, _)| key1.cmp(key2));
    Ok(data)
}

fn generate_culture_groups<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<Vec<(String, Vec<String>)>> {
    let mut groups = HashMap::new();
    for file in fs.walk_directory("common/cultures", &[".txt"])? {
        let file_groups = cultures::parse_cultures(&fs.read_file(&file)?)
            .with_context(|| format!("unable to parse {file}"))?;
        groups.extend(file_groups);
    }
    let mut data = groups
        .into_iter()
        .map(|(key, group)| (key, group.cultures))
        .collect::<Vec<_>>();
    data.sort_unstable_by(|(key1, _), (key2, _)| key1.cmp(key2));
    Ok(data)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum UnitKind {
    Infantry,
    Cavalry,
    Artillery,
    HeavyShip,
    LightShip,
    Galley,
    Transport,
}

#[derive(Debug, Deserialize)]
struct UnitFile {
    #[serde(alias = "type")]
    _type: UnitKind,
    #[serde(default)]
    maneuver: u8,
    #[serde(default)]
    offensive_morale: u8,
    #[serde(default)]
    defensive_morale: u8,
    #[serde(default)]
    offensive_fire: u8,
    #[serde(default)]
    defensive_fire: u8,
    #[serde(default)]
    offensive_shock: u8,
    #[serde(default)]
    defensive_shock: u8,

    #[serde(default)]
    hull_size: u8,
    #[serde(default)]
    base_cannons: u8,
    #[serde(default)]
    blockade: u8,
    #[serde(default)]
    sail_speed: f32,
    #[serde(default)]
    sailors: u16,
}

fn extract_units<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<Vec<(String, UnitFile)>> {
    let unit_files = fs.walk_directory("common/units", &[".txt"])?;

    let mut units = Vec::new();
    for unit_file in unit_files {
        let data = fs.read_file(&unit_file)?;
        let unit: UnitFile = deserialize(&data)?;

        // Extract filename without extension
        let filename = Path::new(&unit_file)
            .file_stem()
            .context("unable to get file prefix")?
            .to_str()
            .context("unable to convert file name")?;

        units.push((String::from(filename), unit));
    }

    Ok(units)
}

fn generate_religions<S: GameFileSource + ?Sized>(
    fs: &S,
    localization: &HashMap<String, String>,
) -> anyhow::Result<(
    Vec<religion::Religion>,
    HashMap<String, religion::ReligiousRebels>,
)> {
    let mut religions = BTreeMap::new();
    for file in fs.walk_directory("common/religions", &[".txt"])? {
        let file_religions =
            religion::parse_enhanced_religions(&fs.read_file(&file)?, localization)
                .with_context(|| format!("unable to read {file}"))?;
        religions.extend(file_religions.into_iter().map(|x| (x.id.clone(), x)));
    }
    let data: Vec<_> = religions.into_values().collect();

    // Get religious rebels data
    let rebel_files = fs.walk_directory("common/rebel_types", &[".txt"])?;
    let mut religious_rebels: HashMap<String, religion::ReligiousRebels> = HashMap::new();

    for rebel_file in rebel_files {
        let rebel_data = fs.read_file(&rebel_file)?;
        if let Some(rebels) = religion::religion_rebels(&rebel_data) {
            religious_rebels.insert(rebels.religion.clone(), rebels);
        }
    }

    Ok((data, religious_rebels))
}

/// The center of each province on the map, by its id
fn process_province_definitions<S: GameFileSource + ?Sized>(
    fs: &S,
) -> anyhow::Result<HashMap<u16, (u16, u16)>> {
    // Read and parse province definitions
    let definitions = fs.read_file("map/definition.csv")?;
    let mut definitions = map::parse_definition(&definitions);
    definitions.insert(0, Rgb::from((0, 0, 0)));

    // Sorted so that of provinces that share a color, the last id wins
    let mut definitions: Vec<(_, _)> = definitions.iter().map(|(id, rgb)| (rgb, id)).collect();
    definitions.sort_unstable();
    let definitions: HashMap<_, _> = definitions.into_iter().collect();

    // Calculate pixel location of center of province
    let provinces_file_data = fs.read_file("map/provinces.bmp")?;
    let mut pixel_locations: HashMap<u16, Vec<(u16, u16)>> = HashMap::new();

    let provinces_bmp =
        rawbmp::Bmp::parse(provinces_file_data.as_slice()).context("unable to parse bmp")?;
    let Pixels::Rgb(pixs) = provinces_bmp.pixels();
    let width = provinces_bmp.dib_header.width.unsigned_abs() as usize;
    let height = provinces_bmp.dib_header.height.unsigned_abs() as u16;

    for (i, pix) in pixs.enumerate() {
        let id = definitions.get(&pix).copied().unwrap();
        let x = (i % width) as u16;
        let y = height - (i / width) as u16;
        let coord = pixel_locations.entry(*id).or_default();
        coord.push((x, y));
    }

    let center_locations: HashMap<u16, (u16, u16)> = pixel_locations
        .iter()
        .map(|(id, coords)| {
            let x = coords.iter().map(|(x, _)| *x as u32).sum::<u32>() / coords.len() as u32;
            let y = coords.iter().map(|(_, y)| *y as u32).sum::<u32>() / coords.len() as u32;
            (*id, (x as u16, y as u16))
        })
        .collect();

    Ok(center_locations)
}

/// Files in memory for tests, by their path
#[cfg(test)]
pub(crate) struct TestFiles(BTreeMap<String, Vec<u8>>);

#[cfg(test)]
impl TestFiles {
    pub(crate) fn new<D: AsRef<[u8]>>(files: &[(&str, D)]) -> Self {
        let files = files
            .iter()
            .map(|(path, data)| (path.to_string(), data.as_ref().to_vec()));
        Self(files.collect())
    }
}

#[cfg(test)]
impl GameFileSource for TestFiles {
    fn read_file(&self, path: &str) -> anyhow::Result<Vec<u8>> {
        let data = self
            .0
            .get(path)
            .with_context(|| format!("no file {path}"))?;
        Ok(data.clone())
    }

    fn file_exists(&self, path: &str) -> bool {
        self.0.contains_key(path)
    }

    fn walk_directory(&self, path: &str, ends_with: &[&str]) -> anyhow::Result<Vec<String>> {
        let prefix = format!("{path}/");
        let files = self.0.keys().filter(|file| {
            file.starts_with(&prefix) && ends_with.iter().any(|suffix| file.ends_with(suffix))
        });
        Ok(files.cloned().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn countries_come_from_each_tag_file() {
        let fs = TestFiles::new(&[
            (
                "common/country_tags/00_countries.txt",
                "SWE = \"countries/Sweden.txt\"",
            ),
            (
                "common/country_tags/01_more.txt",
                "A01 = \"countries/Lorent.txt\"",
            ),
        ]);
        let mut localization: HashMap<String, String> = [
            ("SWE", "Sweden"),
            ("SWE_ADJ", "Swedish"),
            ("A01", "Lorent"),
            ("A01_ADJ", "Lorentish"),
        ]
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .into();

        let countries = generate_countries(&fs, &localization).unwrap();
        let countries: Vec<_> = countries
            .iter()
            .map(|x| (x.tag.as_str(), x.name.as_str(), x.adjective.as_str()))
            .collect();
        let expected = [("A01", "Lorent", "Lorentish"), ("SWE", "Sweden", "Swedish")];
        assert_eq!(countries, expected);

        localization.remove("A01_ADJ");
        let error = generate_countries(&fs, &localization).err().unwrap();
        assert_eq!(error.to_string(), "country A01 lacks an adjective");
    }

    /// A 24-bit BMP of rows of pixels, top row first
    fn bmp(rows: &[&[(u8, u8, u8)]]) -> Vec<u8> {
        let (width, height) = (rows[0].len(), rows.len());
        let stride = (width * 3).div_ceil(4) * 4;
        let size = 54 + stride * height;
        let mut data = Vec::with_capacity(size);
        data.extend_from_slice(b"BM");
        data.extend_from_slice(&(size as u32).to_le_bytes());
        data.extend_from_slice(&0u32.to_le_bytes());
        data.extend_from_slice(&54u32.to_le_bytes());
        data.extend_from_slice(&40u32.to_le_bytes());
        data.extend_from_slice(&(width as i32).to_le_bytes());
        data.extend_from_slice(&(height as i32).to_le_bytes());
        data.extend_from_slice(&1u16.to_le_bytes());
        data.extend_from_slice(&24u16.to_le_bytes());
        data.extend_from_slice(&[0; 24]);
        for row in rows.iter().rev() {
            for &(r, g, b) in *row {
                data.extend_from_slice(&[b, g, r]);
            }
            data.resize(data.len() + stride - width * 3, 0);
        }
        data
    }

    #[test]
    fn a_province_center_is_the_mean_of_its_pixels() {
        let (a, b, black) = ((255, 0, 0), (0, 0, 255), (0, 0, 0));
        let definitions = "province;red;green;blue;x;x\n1;255;0;0;A;x\n2;0;0;255;B;x\n";
        let fs = TestFiles::new(&[
            ("map/definition.csv", definitions.as_bytes().to_vec()),
            ("map/provinces.bmp", bmp(&[&[b, b, black], &[a, b, b]])),
        ]);
        let centers = process_province_definitions(&fs).unwrap();

        // Rows count from 1 at the top, and a mean rounds down
        assert_eq!(centers[&1], (0, 2));
        assert_eq!(centers[&2], (1, 1));
    }

    #[test]
    fn the_game_keeps_what_the_app_reads() {
        let strings = |pairs: &[(&str, &str)]| -> HashMap<String, String> {
            let pairs = pairs.iter();
            pairs.map(|(k, v)| (k.to_string(), v.to_string())).collect()
        };
        let raw = RawGameData {
            localization: strings(&[
                ("basque_country", "Basque Country"),
                ("castilian", "Castilian"),
                ("grasslands", "Grasslands"),
                ("iberian", "Iberian"),
            ]),
            areas: vec![("basque_country".into(), vec![ProvinceId::new(1)])],
            culture_groups: vec![("iberian".into(), vec!["castilian".into()])],
            terrain: vec!["grasslands".into()],
            religions: vec![religion::Religion {
                group: "christian".into(),
                id: "catholic".into(),
                name: "Catholic".into(),
                colors: [204, 204, 0],
                allowed_conversions: vec![],
            }],
            religious_rebels: HashMap::from([(
                "catholic".into(),
                religion::ReligiousRebels {
                    religion: "catholic".into(),
                    negotiate_convert_on_dominant_religion: false,
                    force_convert_on_break: true,
                },
            )]),
            units: vec![(
                "dutch_galleon".into(),
                deserialize(b"type = heavy_ship hull_size = 40").unwrap(),
            )],
            ..RawGameData::default()
        };
        let game = raw.game();

        // Culture group names are not kept, unlike area names without the
        // _area suffix
        let keys: Vec<_> = game.localization.iter().map(|x| x.key).collect();
        assert_eq!(keys, ["basque_country", "castilian", "grasslands"]);
        assert!(game.religions[0].force_convert_on_break);
        assert!(game.land_units.is_empty());
        assert_eq!(game.naval_units[0].kind, model::NavalUnitKind::HeavyShip);
        assert_eq!(game.naval_units[0].hull_size, 40);
    }

    #[test]
    fn localization_keeps_what_is_quoted() {
        let data = "l_english:\n # a comment\n andes_superregion:0 \"Andes\"\n ratio: \"1:2\"\n";
        let expected = HashMap::from([
            (String::from("andes_superregion"), String::from("Andes")),
            (String::from("ratio"), String::from("1:2")),
        ]);
        assert_eq!(parse_localization(data), expected);
    }
}
