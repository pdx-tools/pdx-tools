//! Compile the game data and the map from the files of an installation

use crate::{Country, GameData, Good, HEMISPHERE, Province, RegionId, Sector, StateRegion};
use anyhow::{Context, ensure};
use pdx_game_data::install::{
    Fields, GameFileSource, Localization, ScriptColor, build_world, read_script, read_scripts,
};
use pdx_game_data::{Names, ProvinceId, ProvinceKind};
use pdx_map::{Rgb, World};
use serde::{Deserialize, Deserializer, de};
use std::collections::{HashMap, HashSet};

#[derive(Debug)]
pub struct CompiledGame {
    pub data: GameData,
    pub world: World,
}

pub fn compile<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<CompiledGame> {
    let png = fs.read_file("game/map_data/provinces.png")?;
    let image = image::load_from_memory_with_format(&png, image::ImageFormat::Png)
        .context("unable to read the province image")?
        .into_rgb8();
    let width = image.width();
    let image = image.into_raw();

    let regions: Vec<_> =
        read_scripts::<Fields<RegionScript>, _>(fs, "game/map_data/state_regions")?
            .into_iter()
            .flat_map(|x| x.0)
            .collect();
    let strategic_regions: Vec<_> =
        read_scripts::<Fields<StrategicRegionScript>, _>(fs, "game/common/strategic_regions")?
            .into_iter()
            .flat_map(|x| x.0)
            .map(|(_, region)| region.states)
            .collect();
    let province_ids =
        assign_province_ids(&regions, &strategic_regions, &scan_order(&image, width));
    let world = build_world(&image, width, |color| province_ids.get(&color).copied())?;
    ensure!(
        world.west().size() == HEMISPHERE,
        "the map has another size than the app expects"
    );

    let water: WaterScript = read_script(fs, "game/map_data/default.map")?;
    let mut provinces = vec![
        Province {
            kind: ProvinceKind::Land,
            region: None,
        };
        world.location_capacity()
    ];
    let mut update = |color: &ProvinceColor, change: &dyn Fn(&mut Province)| {
        // The files list a few colors that the map does not have
        if let Some(id) = province_ids.get(&color.0) {
            change(&mut provinces[usize::from(id.location().value())]);
        }
    };
    for (index, (_, region)) in regions.iter().enumerate() {
        let region_id = RegionId(index as u16);
        for color in &region.provinces {
            update(color, &|x| x.region = Some(region_id));
        }
    }
    for color in &water.sea_starts {
        update(color, &|x| x.kind = ProvinceKind::Sea);
    }
    for color in &water.lakes {
        update(color, &|x| x.kind = ProvinceKind::Lake);
    }

    let localization = Localization::read(fs, "game/localization/english")?;
    let regions: Vec<_> = regions
        .into_iter()
        .map(|(key, _)| StateRegion {
            name: localization
                .name(&key)
                .unwrap_or_else(|| pdx_game_data::readable_key(&key)),
            key,
        })
        .collect();

    let mut state_names = Localization::default();
    let path = "game/localization/english/dynamic_state_and_hub_names_l_english.yml";
    state_names.add_file(&String::from_utf8(fs.read_file(path)?)?);
    let state_names = state_names
        .keys()
        .filter(|key| key.starts_with("STATE_"))
        .filter_map(|key| Some((key.to_owned(), localization.name(key)?)))
        .collect();

    let mut countries: Vec<_> =
        read_scripts::<Fields<CountryScript>, _>(fs, "game/common/country_definitions")?
            .into_iter()
            .flat_map(|x| x.0)
            // The game gives these out during play, and each has only this
            .filter(|(_, country)| !country.dynamic_country_definition)
            .map(|(tag, country)| {
                let color = country.color;
                let color = color.with_context(|| format!("{tag} has no color"))?.0;
                Ok(Country {
                    color: [color.r(), color.g(), color.b()],
                    tag,
                })
            })
            .collect::<anyhow::Result<_>>()?;
    countries.sort_by(|a, b| a.tag.cmp(&b.tag));

    let country_names = country_names(fs, &countries, &localization)?;
    let ranks = read_scripts::<Fields<de::IgnoredAny>, _>(fs, "game/common/country_ranks")?
        .into_iter()
        .flat_map(|x| x.0)
        .filter_map(|(rank, _)| {
            let name = localization.name(&format!("concept_{rank}"))?;
            Some((rank, name))
        })
        .collect();
    let subjects = read_scripts::<Fields<SubjectScript>, _>(fs, "game/common/subject_types")?
        .into_iter()
        .flat_map(|x| x.0)
        .map(|(key, subject)| {
            let action = subject.diplomatic_action;
            let name = localization
                .name(&action)
                .with_context(|| format!("{key} has no name"))?;
            Ok((action, name))
        })
        .collect::<anyhow::Result<Names>>()?;
    let goods = read_scripts::<Fields<GoodScript>, _>(fs, "game/common/goods")?
        .into_iter()
        .flat_map(|x| x.0)
        .map(|(key, good)| {
            let name = localization
                .name(&key)
                .with_context(|| format!("{key} has no name"))?;
            let is_local = good.local;
            Ok(Good { name, is_local })
        })
        .collect::<anyhow::Result<_>>()?;
    let dir = "game/common/diplomatic_plays";
    let demands = read_scripts::<Fields<de::IgnoredAny>, _>(fs, dir)?
        .into_iter()
        .flat_map(|x| x.0)
        .filter_map(|(key, _)| {
            let name = localization.name(&key)?;
            Some((key, name))
        })
        .collect();

    Ok(CompiledGame {
        data: GameData {
            provinces,
            regions,
            state_names,
            countries,
            country_names,
            ranks,
            subjects,
            goods,
            sectors: sectors(fs)?,
            demands,
        },
        world,
    })
}

/// The sector of each kind of building, sorted by kind
fn sectors<S: GameFileSource + ?Sized>(fs: &S) -> anyhow::Result<Vec<(String, Sector)>> {
    let dir = "game/common/building_groups";
    let parents: HashMap<_, _> = read_scripts::<Fields<BuildingGroupScript>, _>(fs, dir)?
        .into_iter()
        .flat_map(|x| x.0)
        .filter_map(|(key, group)| Some((key, group.parent_group?)))
        .collect();
    let mut sectors: Vec<_> =
        read_scripts::<Fields<BuildingScript>, _>(fs, "game/common/buildings")?
            .into_iter()
            .flat_map(|x| x.0)
            .map(|(key, building)| {
                let first = Some(&building.building_group);
                let sector = std::iter::successors(first, |group| parents.get(*group))
                    .find_map(|group| sector_of_group(group))
                    .with_context(|| format!("{key} is in no known group"))?;
                Ok((key, sector))
            })
            .collect::<anyhow::Result<_>>()?;
    sectors.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(sectors)
}

/// `None` for a group whose parent decides
fn sector_of_group(group: &str) -> Option<Sector> {
    Some(match group {
        "bg_subsistence_agriculture" | "bg_subsistence_ranching" => Sector::Subsistence,
        "bg_agriculture" | "bg_ranching" | "bg_plantations" => Sector::Farms,
        "bg_extraction" => Sector::Extraction,
        "bg_manufacturing" | "bg_power" => Sector::Manufacturing,
        "bg_service" | "bg_arts" | "bg_infrastructure" | "bg_trade" => Sector::Services,
        "bg_government" | "bg_monuments_hidden" | "bg_construction" => Sector::Government,
        "bg_military" => Sector::Military,
        "bg_owner_buildings" => Sector::Owners,
        _ => return None,
    })
}

/// The names and adjectives of tags, and those that a country can take during
/// play
fn country_names<S: GameFileSource + ?Sized>(
    fs: &S,
    countries: &[Country],
    localization: &Localization,
) -> anyhow::Result<Names> {
    let mut keys = HashSet::new();
    for country in countries {
        keys.insert(country.tag.clone());
        keys.insert(format!("{}_ADJ", country.tag));
    }
    let dir = "game/common/dynamic_country_names";
    for file in read_scripts::<Fields<Fields<DynamicNameScript>>, _>(fs, dir)? {
        for (_, name) in file.0.into_iter().flat_map(|(_, names)| names.0) {
            keys.extend(name.name);
            keys.extend(name.adjective);
        }
    }
    // Revolts and events give more names, without a list of them. A name comes
    // with an adjective, or has the prefix of names that are given in play.
    for key in localization.keys() {
        if let Some(name) = key.strip_suffix("_adj") {
            keys.extend([name.to_owned(), key.to_owned()]);
        } else if key.starts_with("dyn_c_") && !key.ends_with("_def") {
            keys.insert(key.to_owned());
        }
    }

    Ok(keys
        .into_iter()
        .filter_map(|key| {
            let name = localization.name_keeping(&key, &["NAME", "ADJECTIVE"])?;
            Some((key, name))
        })
        .collect())
}

/// The place of each color in a scan of the image from its bottom row up
fn scan_order(image: &[u8], width: u32) -> HashMap<Rgb, usize> {
    let mut order = HashMap::new();
    let mut previous = None;
    for row in image.chunks_exact(width as usize * 3).rev() {
        for pixel in row.as_chunks::<3>().0 {
            if previous != Some(pixel) {
                previous = Some(pixel);
                let next = order.len();
                order.entry(Rgb::from(*pixel)).or_insert(next);
            }
        }
    }
    order
}

/// Number the provinces like the game does. The game files name a province by
/// its color, and the save by a number that is in no file.
///
/// The numbers start at one and follow the strategic regions, given as the
/// keys of their state regions. Within a strategic region the state regions
/// have the order of their own files, and within a state region the provinces
/// have the order of the scan. Provinces in no region, which are lakes, come
/// last.
fn assign_province_ids(
    regions: &[(String, RegionScript)],
    strategic_regions: &[Vec<String>],
    scan_order: &HashMap<Rgb, usize>,
) -> HashMap<Rgb, ProvinceId> {
    let mut region_group = HashMap::new();
    for (group, states) in strategic_regions.iter().enumerate() {
        for state in states {
            region_group.entry(state.as_str()).or_insert(group);
        }
    }

    let mut place: HashMap<Rgb, (usize, usize)> = HashMap::new();
    for (index, (key, region)) in regions.iter().enumerate() {
        if let Some(group) = region_group.get(key.as_str()) {
            let colors = region.provinces.iter().map(|x| (x.0, (*group, index)));
            place.extend(colors);
        }
    }

    let last = (usize::MAX, 0);
    let mut colors: Vec<_> = scan_order
        .iter()
        .map(|(color, order)| (place.get(color).copied().unwrap_or(last), *order, *color))
        .collect();
    colors.sort_unstable();
    colors
        .into_iter()
        .zip(1..)
        .filter_map(|((_, _, color), id)| Some((color, ProvinceId::new(id)?)))
        .collect()
}

/// A province in the game files, by its color on the map: `x0974E5`
#[derive(Debug, Clone, Copy)]
struct ProvinceColor(Rgb);

impl<'de> Deserialize<'de> for ProvinceColor {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        text.strip_prefix(['x', 'X'])
            .filter(|hex| hex.len() == 6)
            .and_then(|hex| u32::from_str_radix(hex, 16).ok())
            .map(|x| Self(Rgb::new((x >> 16) as u8, (x >> 8) as u8, x as u8)))
            .ok_or_else(|| de::Error::custom(format!("{text} is not a province")))
    }
}

#[derive(Debug, Deserialize)]
struct RegionScript {
    provinces: Vec<ProvinceColor>,
}

#[derive(Debug, Deserialize)]
struct StrategicRegionScript {
    states: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct WaterScript {
    sea_starts: Vec<ProvinceColor>,
    lakes: Vec<ProvinceColor>,
}

#[derive(Debug, Deserialize)]
struct CountryScript {
    #[serde(default)]
    dynamic_country_definition: bool,
    color: Option<ScriptColor>,
}

#[derive(Debug, Deserialize)]
struct DynamicNameScript {
    name: Option<String>,
    adjective: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SubjectScript {
    diplomatic_action: String,
}

#[derive(Debug, Deserialize)]
struct GoodScript {
    #[serde(default)]
    local: bool,
}

#[derive(Debug, Deserialize)]
struct BuildingGroupScript {
    parent_group: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BuildingScript {
    building_group: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use pdx_game_data::install::parse_script;

    #[test]
    fn provinces_are_numbered_by_region_and_then_from_the_bottom_of_the_map() {
        let regions: Fields<RegionScript> = parse_script(
            b"STATE_A = { provinces = { x010000 x020000 } }
              STATE_B = { provinces = { \"x030000\" } }
              STATE_C = { provinces = { x040000 } }",
        )
        .unwrap();
        // STATE_B is listed before STATE_A here, but the order of the state
        // files decides
        let strategic = [
            vec!["STATE_C".into()],
            vec!["STATE_B".into(), "STATE_A".into()],
        ];
        // 5 is a lake
        let image = [
            [1, 0, 0],
            [4, 0, 0],
            [5, 0, 0],
            [2, 0, 0],
            [3, 0, 0],
            [2, 0, 0],
        ]
        .concat();

        let ids = assign_province_ids(&regions.0, &strategic, &scan_order(&image, 2));
        let mut ids: Vec<_> = ids.iter().map(|(x, id)| (id.value(), x.r())).collect();
        ids.sort_unstable();
        assert_eq!(ids, [(1, 4), (2, 2), (3, 1), (4, 3), (5, 5)]);
    }
}
