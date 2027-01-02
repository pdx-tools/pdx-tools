use anyhow::{Context, ensure};
use eu4save::ProvinceId;
use jomini::Scalar;
use rawbmp::{Bmp, Pixels, Rgb};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    io::Cursor,
};

#[derive(Deserialize, Debug, Clone)]
pub struct Terrain {
    #[serde(default, deserialize_with = "super::vec_pair::deserialize_vec_pair")]
    pub(crate) categories: Vec<(String, TerrainCategory)>,
    pub(crate) terrain: HashMap<String, GraphicalTerrain>,
    pub(crate) tree: HashMap<String, TreeTerrain>,
}

/// A terrain category, as its position in the categories of terrain.txt
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct TerrainId(u8);

impl TerrainId {
    pub(crate) fn index(self) -> u8 {
        self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TerrainOverridePrecedence {
    /// Keep the first category for a province.
    First,
    /// Keep the last category for a province.
    Last,
}

impl TerrainOverridePrecedence {
    /// The duplicate override rule of an EU4 1.x minor version: releases
    /// before 1.30 keep the last duplicate entry, and later ones the first.
    pub fn for_minor(minor: u16) -> Self {
        if minor < 30 { Self::Last } else { Self::First }
    }
}

#[derive(Deserialize, Debug, Clone)]
pub(crate) struct TerrainCategory {
    #[serde(default)]
    pub terrain_override: Vec<u16>,
    #[serde(default)]
    pub is_water: bool,
}

#[derive(Deserialize, Debug, Clone)]
pub(crate) struct GraphicalTerrain {
    #[serde(alias = "type")]
    pub ty: String,
    pub color: Vec<u8>,
}

#[derive(Deserialize, Debug, Clone)]
pub(crate) struct TreeTerrain {
    pub terrain: String,
    pub color: Vec<u8>,
}

#[derive(Deserialize, Debug, Clone)]
pub(crate) struct DefaultMap {
    /// One more than the highest province id
    pub max_provinces: usize,
    pub sea_starts: Vec<ProvinceId>,
    pub lakes: Vec<ProvinceId>,
}

/// The province lists of map/climate.txt
#[derive(Deserialize, Default, Debug)]
pub(crate) struct ClimateData {
    #[serde(default)]
    pub impassable: Vec<ProvinceId>,
    #[serde(default)]
    pub tropical: Vec<ProvinceId>,
    #[serde(default)]
    pub arid: Vec<ProvinceId>,
    #[serde(default)]
    pub arctic: Vec<ProvinceId>,
}

impl ClimateData {
    pub(crate) fn climates(&self) -> HashMap<ProvinceId, crate::game_data::Climate> {
        use crate::game_data::Climate;
        [
            (&self.tropical, Climate::Tropical),
            (&self.arid, Climate::Arid),
            (&self.arctic, Climate::Arctic),
        ]
        .into_iter()
        .flat_map(|(ids, climate)| ids.iter().map(move |&id| (id, climate)))
        .collect()
    }
}

impl Terrain {
    /// The key of a terrain category, like `coastal_desert`
    pub fn key(&self, id: TerrainId) -> &str {
        &self.categories[usize::from(id.0)].0
    }

    fn category(&self, name: &str) -> Option<TerrainId> {
        let index = self.categories.iter().position(|(key, _)| key == name)?;
        Some(TerrainId(index as u8))
    }

    /// The terrain category that terrain.txt sets for a province
    pub(crate) fn province_terrain_overrides(
        &self,
        precedence: TerrainOverridePrecedence,
    ) -> HashMap<u16, TerrainId> {
        let mut result = HashMap::new();
        for (terrain, (_, category)) in self.categories.iter().enumerate() {
            let terrain = TerrainId(terrain as u8);
            for &province_id in &category.terrain_override {
                match precedence {
                    TerrainOverridePrecedence::First => {
                        result.entry(province_id).or_insert(terrain);
                    }
                    TerrainOverridePrecedence::Last => {
                        result.insert(province_id, terrain);
                    }
                }
            }
        }

        result
    }

    /// The terrain category of each terrain.bmp palette index
    fn terrain_indices(&self) -> HashMap<u8, TerrainId> {
        let mut result = HashMap::new();
        for graphical in self.terrain.values() {
            let Some(terrain) = self.category(&graphical.ty) else {
                continue;
            };

            for &index in &graphical.color {
                result.insert(index, terrain);
            }
        }

        result
    }

    /// The lowest terrain.bmp palette index of each terrain category
    fn terrain_representatives(&self) -> HashMap<TerrainId, u8> {
        let mut result: HashMap<TerrainId, u8> = HashMap::new();
        for graphical in self.terrain.values() {
            let Some(terrain) = self.category(&graphical.ty) else {
                continue;
            };

            for &index in &graphical.color {
                result
                    .entry(terrain)
                    .and_modify(|current| *current = (*current).min(index))
                    .or_insert(index);
            }
        }

        result
    }

    fn tree_indices(&self) -> HashMap<u8, u8> {
        let mut result = HashMap::new();
        let representatives = self.terrain_representatives();
        for tree in self.tree.values() {
            let Some(terrain) = self.category(&tree.terrain) else {
                continue;
            };
            let Some(&representative) = representatives.get(&terrain) else {
                continue;
            };

            for &index in &tree.color {
                result.insert(index, representative);
            }
        }

        result
    }
}

pub fn parse_terrain_txt(data: &[u8]) -> anyhow::Result<Terrain> {
    let terrain: Terrain = super::deserialize(data).context("unable to parse terrain.txt")?;
    // A TerrainId is a byte
    ensure!(
        terrain.categories.len() <= 256,
        "terrain.txt has more than 256 categories"
    );
    Ok(terrain)
}

pub(crate) fn parse_default_map(data: &[u8]) -> anyhow::Result<DefaultMap> {
    Ok(super::deserialize(data)?)
}

/// The color of each province of definition.csv
pub(crate) fn parse_definition(data: &[u8]) -> anyhow::Result<HashMap<ProvinceId, Rgb>> {
    let mut result = HashMap::new();
    let mut record = csv::ByteRecord::new();
    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(b';')
        .has_headers(true)
        .flexible(true)
        .from_reader(Cursor::new(data));

    while rdr
        .read_byte_record(&mut record)
        .context("unable to read definition.csv")?
    {
        let line = record.position().map_or(0, |x| x.line());
        let number = |column: usize| -> anyhow::Result<u64> {
            let field = record.get(column);
            let number = field.and_then(|x| Scalar::new(x).to_u64().ok());
            number.with_context(|| format!("definition.csv:{line} lacks number {}", column + 1))
        };
        let province_id = u16::try_from(number(0)?)
            .with_context(|| format!("definition.csv:{line} has a province id out of range"))?;
        let color = |column: usize| -> anyhow::Result<u8> {
            let color = u8::try_from(number(column)?);
            color.with_context(|| format!("definition.csv:{line} has a color out of range"))
        };
        let rgb = Rgb {
            r: color(1)?,
            g: color(2)?,
            b: color(3)?,
        };
        result.insert(ProvinceId::new(province_id), rgb);
    }

    Ok(result)
}

pub(crate) fn parse_climate(data: &[u8]) -> anyhow::Result<ClimateData> {
    super::deserialize(data).context("unable to parse climate")
}

/// Parse the island size limit from common/defines.lua.
///
/// The limit is mandatory. A defines.lua that does not have it is out of
/// date or incomplete.
pub(crate) fn parse_island_size_limit(data: &[u8]) -> anyhow::Result<usize> {
    let text = std::str::from_utf8(data).context("defines.lua is not valid UTF-8")?;
    let value = text
        .lines()
        .filter_map(|line| {
            let line = line.split("--").next()?.trim();
            let (name, value) = line.split_once('=')?;
            let name = name.trim().rsplit('.').next()?;
            (name == "SIZE_LIMIT_FOR_ISLANDS").then_some(value.trim())
        })
        .next()
        .context("SIZE_LIMIT_FOR_ISLANDS is missing from defines.lua")?;
    value
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .trim_end_matches(',')
        .parse()
        .context("SIZE_LIMIT_FOR_ISLANDS is not a valid integer")
}

/// The province ID of each pixel in provinces.bmp.
///
/// Decode once and share between the terrain and island calculations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProvinceRaster {
    ids: Vec<u16>,
    width: usize,
    height: usize,
}

impl ProvinceRaster {
    /// Decode provinces.bmp with the colors from definition.csv
    pub fn decode(definition_csv: &[u8], provinces_bmp: &[u8]) -> anyhow::Result<Self> {
        Self::from_definitions(&parse_definition(definition_csv)?, provinces_bmp, Err)
    }

    /// Decode provinces.bmp with the color of each province. Of provinces
    /// that share a color, a pixel of it is the one with the largest id.
    ///
    /// Pixels of a color that no province has go to `on_strays`, and are 0 if
    /// it lets them pass.
    fn from_definitions(
        definitions: &HashMap<ProvinceId, Rgb>,
        provinces_bmp: &[u8],
        on_strays: impl FnOnce(anyhow::Error) -> anyhow::Result<()>,
    ) -> anyhow::Result<Self> {
        let mut colors: Vec<_> = definitions.iter().map(|(&id, &rgb)| (rgb, id)).collect();
        colors.sort_unstable();
        let definitions: HashMap<Rgb, u16> = colors
            .into_iter()
            .map(|(color, id)| (color, id.as_u16()))
            .collect();

        let bmp = Bmp::parse(provinces_bmp).context("unable to parse provinces.bmp")?;
        let width = bmp.dib_header.width.unsigned_abs() as usize;
        let height = bmp.dib_header.height.unsigned_abs() as usize;
        ensure!(width > 0 && height > 0, "provinces.bmp has no pixels");
        validate_bitmap("provinces.bmp", &bmp, width, height, 24)?;

        let Pixels::Rgb(pixels) = bmp.pixels();
        let mut strays = 0;
        let ids = pixels
            .map(|color| {
                definitions.get(&color).copied().unwrap_or_else(|| {
                    strays += 1;
                    0
                })
            })
            .collect();
        if strays > 0 {
            on_strays(anyhow::anyhow!(
                "{strays} pixels of provinces.bmp have a color that definition.csv lacks"
            ))?;
        }

        Ok(Self { ids, width, height })
    }

    pub fn ids(&self) -> &[u16] {
        &self.ids
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }
}

/// The provinces of definition.csv and the province of each pixel of
/// provinces.bmp
#[derive(Debug)]
pub(crate) struct ProvinceMap {
    colors: Vec<(Rgb, ProvinceId)>,
    raster: ProvinceRaster,
}

impl ProvinceMap {
    /// See [`ProvinceRaster::from_definitions`] for `on_strays`.
    pub(crate) fn decode(
        definition_csv: &[u8],
        provinces_bmp: &[u8],
        on_strays: impl FnOnce(anyhow::Error) -> anyhow::Result<()>,
    ) -> anyhow::Result<Self> {
        let mut definitions = parse_definition(definition_csv)?;
        let raster = ProvinceRaster::from_definitions(&definitions, provinces_bmp, on_strays)?;

        definitions.insert(ProvinceId::new(0), Rgb::from((0, 0, 0)));
        let mut colors: Vec<_> = definitions.into_iter().map(|(id, rgb)| (rgb, id)).collect();
        colors.sort_unstable();
        Ok(Self { colors, raster })
    }

    /// The color of each province, and black for province 0, sorted by color
    /// and then id
    pub(crate) fn into_colors(self) -> Vec<(Rgb, ProvinceId)> {
        self.colors
    }

    pub(crate) fn raster(&self) -> &ProvinceRaster {
        &self.raster
    }

    /// The mean position of each province's pixels, rounded down, with rows
    /// counted from 1 at the top
    pub(crate) fn centers(&self) -> HashMap<u16, (u16, u16)> {
        let ProvinceRaster { ids, width, height } = &self.raster;
        let max_id = ids.iter().copied().max().unwrap_or_default();
        let mut sums = vec![(0u64, 0u64, 0u64); usize::from(max_id) + 1];
        for (i, &id) in ids.iter().enumerate() {
            let sum = &mut sums[usize::from(id)];
            sum.0 += (i % width) as u64;
            sum.1 += (height - i / width) as u64;
            sum.2 += 1;
        }

        let sums = sums.into_iter().enumerate().filter(|(_, sum)| sum.2 > 0);
        sums.map(|(id, (x, y, n))| (id as u16, ((x / n) as u16, (y / n) as u16)))
            .collect()
    }
}

/// Return the provinces on landmasses that are not larger than the size limit.
///
/// A landmass is a group of 4-connected non-water pixels. The map wraps
/// east to west. Impassable provinces join landmasses and count toward
/// their size, but are never islands themselves.
pub(crate) fn calculate_island_provinces(
    provinces: &ProvinceRaster,
    water: &HashSet<u16>,
    impassable: &HashSet<u16>,
    size_limit: usize,
) -> HashSet<u16> {
    let ids = provinces.ids();
    let width = provinces.width();
    let height = provinces.height();
    let mut visited = vec![false; ids.len()];
    let mut largest_landmass: HashMap<u16, usize> = HashMap::new();
    let mut stack = Vec::new();
    let mut landmass = Vec::new();

    for start in 0..ids.len() {
        if visited[start] || water.contains(&ids[start]) {
            continue;
        }

        visited[start] = true;
        stack.push(start);
        landmass.clear();

        while let Some(index) = stack.pop() {
            landmass.push(ids[index]);

            let row = index / width;
            let column = index % width;
            let left = if column == 0 {
                index + width - 1
            } else {
                index - 1
            };
            let right = if column + 1 == width {
                row * width
            } else {
                index + 1
            };

            let mut visit = |neighbor: usize| {
                if !visited[neighbor] && !water.contains(&ids[neighbor]) {
                    visited[neighbor] = true;
                    stack.push(neighbor);
                }
            };
            visit(left);
            visit(right);
            if row > 0 {
                visit(index - width);
            }
            if row + 1 < height {
                visit(index + width);
            }
        }

        let size = landmass.len();
        for &province_id in &landmass {
            let largest = largest_landmass.entry(province_id).or_default();
            *largest = (*largest).max(size);
        }
    }

    largest_landmass
        .into_iter()
        .filter(|&(province_id, size)| size <= size_limit && !impassable.contains(&province_id))
        .map(|(province_id, _)| province_id)
        .collect()
}

/// Return the terrain category of each province, as an index into the
/// categories of terrain.txt.
///
/// A province gets its terrain from the most common terrain of its pixels,
/// unless terrain.txt overrides it.
pub fn calculate_province_terrains(
    provinces: &ProvinceRaster,
    terrain: &Terrain,
    terrain_bmp: &[u8],
    trees_bmp: Option<&[u8]>,
    override_precedence: TerrainOverridePrecedence,
) -> anyhow::Result<HashMap<u16, TerrainId>> {
    let counts = terrain_counts(terrain, provinces, terrain_bmp, trees_bmp)?;

    // Ties go to the terrain that is first in the terrain.bmp palette
    let representatives = terrain.terrain_representatives();
    let palette_order = |terrain: &TerrainId| representatives[terrain];

    let mut result = terrain.province_terrain_overrides(override_precedence);
    for (province_id, province_counts) in counts {
        let Some((terrain, _)) =
            province_counts
                .into_iter()
                .max_by(|(terrain_a, count_a), (terrain_b, count_b)| {
                    count_a
                        .cmp(count_b)
                        .then_with(|| palette_order(terrain_b).cmp(&palette_order(terrain_a)))
                })
        else {
            continue;
        };
        result.entry(province_id).or_insert(terrain);
    }

    Ok(result)
}

fn terrain_counts(
    terrain: &Terrain,
    provinces: &ProvinceRaster,
    terrain_bmp: &[u8],
    trees_bmp: Option<&[u8]>,
) -> anyhow::Result<HashMap<u16, HashMap<TerrainId, usize>>> {
    let width = provinces.width();
    let height = provinces.height();
    let terrain_bmp = Bmp::parse(terrain_bmp).context("unable to parse terrain.bmp")?;
    validate_bitmap("terrain.bmp", &terrain_bmp, width, height, 8)?;
    let terrain_indices = terrain_bmp.data().flatten().copied().collect::<Vec<_>>();
    ensure!(
        terrain_indices.len() == width * height,
        "terrain.bmp has an invalid pixel count"
    );

    let terrain_indices_by_type = terrain.terrain_indices();
    let mut canonical_terrain = terrain_indices;
    if let Some(trees_bmp) = trees_bmp {
        let trees_bmp = Bmp::parse(trees_bmp).context("unable to parse trees.bmp")?;
        ensure!(
            trees_bmp.dib_header.bpp == 8,
            "trees.bmp must be an 8-bit indexed bitmap"
        );
        let tree_indices = terrain.tree_indices();
        apply_tree_overrides(
            &mut canonical_terrain,
            &trees_bmp,
            &tree_indices,
            width,
            height,
        )?;
    }

    // Water pixels do not count, and wooded pixels count twice
    let pixel_weights: Vec<usize> = terrain
        .categories
        .iter()
        .map(|(key, category)| match key.as_str() {
            _ if category.is_water => 0,
            "forest" | "jungle" | "woods" => 2,
            _ => 1,
        })
        .collect();

    let mut counts: HashMap<u16, HashMap<TerrainId, usize>> = HashMap::new();
    for (&province_id, &terrain_index) in provinces.ids().iter().zip(canonical_terrain.iter()) {
        let Some(terrain) = terrain_indices_by_type.get(&terrain_index).copied() else {
            continue;
        };
        let weight = pixel_weights[usize::from(terrain.0)];
        if weight == 0 {
            continue;
        }

        *counts
            .entry(province_id)
            .or_default()
            .entry(terrain)
            .or_insert(0) += weight;
    }

    Ok(counts)
}

fn validate_bitmap(
    name: &str,
    bmp: &Bmp<'_>,
    width: usize,
    height: usize,
    bpp: u16,
) -> anyhow::Result<()> {
    ensure!(
        bmp.dib_header.width.unsigned_abs() as usize == width
            && bmp.dib_header.height.unsigned_abs() as usize == height,
        "{name} dimensions do not match the other map bitmaps"
    );
    ensure!(
        bmp.dib_header.bpp == bpp,
        "{name} must be a {bpp}-bit bitmap"
    );
    ensure!(
        bmp.pixels_len() == width * height,
        "{name} has an invalid pixel count"
    );
    Ok(())
}

fn apply_tree_overrides(
    canonical_terrain: &mut [u8],
    trees_bmp: &Bmp<'_>,
    tree_indices: &HashMap<u8, u8>,
    map_width: usize,
    map_height: usize,
) -> anyhow::Result<()> {
    let tree_width = trees_bmp.dib_header.width.unsigned_abs() as usize;
    let tree_height = trees_bmp.dib_header.height.unsigned_abs() as usize;
    ensure!(tree_width > 0 && tree_height > 0, "trees.bmp has no pixels");

    let tree_pixels = trees_bmp.data().flatten().copied().collect::<Vec<_>>();
    ensure!(
        tree_pixels.len() == tree_width * tree_height,
        "trees.bmp has an invalid pixel count"
    );

    apply_tree_overrides_to_pixels(
        canonical_terrain,
        &tree_pixels,
        tree_width,
        tree_height,
        tree_indices,
        map_width,
        map_height,
    )
}

fn apply_tree_overrides_to_pixels(
    canonical_terrain: &mut [u8],
    tree_pixels: &[u8],
    tree_width: usize,
    tree_height: usize,
    tree_indices: &HashMap<u8, u8>,
    map_width: usize,
    map_height: usize,
) -> anyhow::Result<()> {
    ensure!(map_width > 0 && map_height > 0, "map has no pixels");
    ensure!(
        canonical_terrain.len() == map_width * map_height,
        "map has an invalid pixel count"
    );
    ensure!(tree_width > 0 && tree_height > 0, "trees.bmp has no pixels");
    ensure!(
        tree_pixels.len() == tree_width * tree_height,
        "trees.bmp has an invalid pixel count"
    );

    let x_scale = map_width as f32 / tree_width as f32;
    let y_scale = map_height as f32 / tree_height as f32;
    let half_x_scale = x_scale * 0.5;
    let half_y_scale = y_scale * 0.5;
    for logical_row in 0..tree_height {
        let row = tree_height - logical_row - 1;
        for col in 0..tree_width {
            let tree_pixel = tree_pixels[row * tree_width + col];
            let Some(&terrain_index) = tree_indices.get(&tree_pixel) else {
                continue;
            };
            let mut center_x = col as f32 * x_scale;
            if logical_row % 2 == 1 {
                center_x += half_x_scale;
            }
            let center_y = row as f32 * y_scale;
            let lower_x = (center_x - half_x_scale).max(0.0);
            let upper_x = (center_x + half_x_scale).min(map_width as f32 - 1.0);
            let lower_y = (center_y - half_y_scale).max(0.0);
            let upper_y = (center_y + half_y_scale).min(map_height as f32 - 1.0);

            let start_x = lower_x as usize;
            let start_y = lower_y as usize;
            let mut x = start_x;
            while (x as f32) < upper_x {
                let mut y = start_y;
                while (y as f32) < upper_y {
                    canonical_terrain[y * map_width + x] = terrain_index;
                    y += 2;
                }
                x += 1;
            }
        }
    }

    Ok(())
}

/// Return the provinces that border a sea, as those that border a lake have
/// no port. The map wraps east to west.
pub(crate) fn calculate_port_provinces(
    provinces: &ProvinceRaster,
    sea: &HashSet<u16>,
) -> HashSet<u16> {
    let ids = provinces.ids();
    let width = provinces.width();
    let mut ports = HashSet::new();
    for (index, &id) in ids.iter().enumerate() {
        let column = index % width;
        let right = ids[index - column + (column + 1) % width];
        let below = ids.get(index + width).copied().unwrap_or(id);
        for neighbor in [right, below] {
            if neighbor == id {
                continue;
            }
            let (id_is_sea, neighbor_is_sea) = (sea.contains(&id), sea.contains(&neighbor));
            if id_is_sea != neighbor_is_sea {
                ports.insert(if id_is_sea { neighbor } else { id });
            }
        }
    }
    ports
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct GameProvince {
    pub id: ProvinceId,
    pub kind: crate::game_data::ProvinceKind,
    /// Only a land province has a terrain
    pub terrain: Option<TerrainId>,
    pub province_is_on_an_island: bool,
    pub has_port: bool,
    pub climate: crate::game_data::Climate,
    /// The mean position of its pixels on the map
    pub center: (u16, u16),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_definition() {
        let data = "province;red;green;blue;x;x
1;128;34;64;Stockholm;x
2;0;36;128;Östergötland;x
3;128;38;192;Småland;x
3004;189;110;220;Unused1
";

        let actual = parse_definition(data.as_bytes()).unwrap();
        let expected = HashMap::from([
            (ProvinceId::new(1), Rgb::from((128, 34, 64))),
            (ProvinceId::new(2), Rgb::from((0, 36, 128))),
            (ProvinceId::new(3), Rgb::from((128, 38, 192))),
            (ProvinceId::new(3004), Rgb::from((189, 110, 220))),
        ]);
        assert_eq!(actual, expected);

        let error = parse_definition(b"province;red;green;blue\n1;128;x;64\n").unwrap_err();
        assert_eq!(error.to_string(), "definition.csv:2 lacks number 3");
        let error = parse_definition(b"province;red;green;blue\n1;128;256;64\n").unwrap_err();
        assert_eq!(
            error.to_string(),
            "definition.csv:2 has a color out of range"
        );
    }

    #[test]
    fn test_parse_terrain() {
        let data = "categories = {
            grasslands = {
                terrain_override = { 104 109  }
            }
            hills = {
                terrain_override = { 70 104 }
            }        
        }
        terrain = {
            grasslands = { type = grasslands color = {   0    } }
            hills  = { type = hills color = {   1    } }
        }
        tree = {
            forest = { terrain = forest color = { 3 4 6 7 19 20 } }
            jungle  = { terrain = jungle color = { 13 14 15 } }
        }     
        ";

        let terrain = parse_terrain_txt(data.as_bytes()).unwrap();
        assert_eq!(terrain.terrain.get("grasslands").unwrap().color[0], 0);
        assert_eq!(terrain.terrain.get("hills").unwrap().color[0], 1);

        let first = terrain.province_terrain_overrides(TerrainOverridePrecedence::First);
        let key = |id: u16| first.get(&id).map(|x| terrain.key(*x));
        assert_eq!(key(1), None);
        assert_eq!(key(70), Some("hills"));
        assert_eq!(key(104), Some("grasslands"));
        assert_eq!(key(109), Some("grasslands"));

        let last = terrain.province_terrain_overrides(TerrainOverridePrecedence::Last);
        assert_eq!(last.get(&104).map(|x| terrain.key(*x)), Some("hills"));
    }

    #[test]
    fn test_terrain_override_precedence_by_version() {
        let precedence = TerrainOverridePrecedence::for_minor;
        assert_eq!(precedence(29), TerrainOverridePrecedence::Last);
        assert_eq!(precedence(30), TerrainOverridePrecedence::First);
    }

    #[test]
    fn test_tree_overlay_uses_native_raster_geometry() {
        let map_width = 8;
        let map_height = 16;
        let tree_width = 2;
        let tree_height = 4;
        let mut canonical_terrain = vec![0; map_width * map_height];
        let tree_pixels = vec![0, 0, 0, 0, 1, 0, 0, 2];
        let tree_indices = HashMap::from([(1, 7), (2, 9)]);

        apply_tree_overrides_to_pixels(
            &mut canonical_terrain,
            &tree_pixels,
            tree_width,
            tree_height,
            &tree_indices,
            map_width,
            map_height,
        )
        .unwrap();

        for y in [6, 8] {
            for x in 0..4 {
                assert_eq!(canonical_terrain[y * map_width + x], 7);
            }
            for x in 4..8 {
                assert_eq!(canonical_terrain[y * map_width + x], 0);
            }
        }
        for y in [10, 12] {
            for x in 0..2 {
                assert_eq!(canonical_terrain[y * map_width + x], 0);
            }
            for x in 2..6 {
                assert_eq!(canonical_terrain[y * map_width + x], 9);
            }
            for x in 6..8 {
                assert_eq!(canonical_terrain[y * map_width + x], 0);
            }
        }
        for y in [0, 1, 2, 3, 4, 5, 7, 9, 11, 13, 14, 15] {
            assert!(
                canonical_terrain[y * map_width..(y + 1) * map_width]
                    .iter()
                    .all(|&terrain| terrain == 0)
            );
        }
    }

    #[test]
    fn test_tree_overlay_clips_cell_boundaries() {
        let map_width = 8;
        let map_height = 8;
        let mut canonical_terrain = vec![0; map_width * map_height];
        let tree_indices = HashMap::from([(1, 7)]);

        apply_tree_overrides_to_pixels(
            &mut canonical_terrain,
            &[0, 1, 0, 0],
            2,
            2,
            &tree_indices,
            map_width,
            map_height,
        )
        .unwrap();

        for &terrain in &canonical_terrain[4..7] {
            assert_eq!(terrain, 7);
        }
        assert_eq!(canonical_terrain[7], 0);
        assert_eq!(canonical_terrain[map_width], 0);
        assert_eq!(
            canonical_terrain
                .iter()
                .filter(|&&terrain| terrain == 7)
                .count(),
            3
        );
    }

    #[test]
    fn test_parse_map_province_lists() {
        let climate = b"tropical = { 1 2 } impassable = { 3 4 } equator_y_on_province_image = 656";
        let climate = parse_climate(climate).unwrap();
        assert_eq!(
            climate.impassable,
            vec![ProvinceId::from(3), ProvinceId::from(4)]
        );
        assert_eq!(
            climate.climates().get(&ProvinceId::from(2)),
            Some(&crate::game_data::Climate::Tropical)
        );

        let default_map = b"max_provinces = 4942 sea_starts = { 1252 } lakes = { 1326 }";
        assert_eq!(parse_default_map(default_map).unwrap().max_provinces, 4942);

        assert_eq!(
            parse_island_size_limit(b"NGame = {\nSIZE_LIMIT_FOR_ISLANDS = 25000\n}").unwrap(),
            25_000
        );
    }

    #[test]
    fn test_islands() {
        // Province 1 wraps east to west into a landmass of four pixels.
        // Province 2 is a landmass of two pixels. Province 3 is a one pixel
        // impassable landmass.
        let provinces = ProvinceRaster {
            ids: vec![1, 0, 2, 0, 1, 1, 0, 2, 0, 0, 0, 0, 0, 3, 0],
            width: 5,
            height: 3,
        };
        let islands =
            calculate_island_provinces(&provinces, &HashSet::from([0]), &HashSet::from([3]), 2);
        assert_eq!(islands, HashSet::from([2]));
    }

    #[test]
    fn test_islands_split_province_uses_largest_landmass() {
        // Province 2 has one pixel on the mainland and one pixel offshore.
        // Province 4 is joined to the mainland only through impassable 3.
        let provinces = ProvinceRaster {
            ids: vec![
                1, 1, 0, 0, 2, 0, //
                1, 2, 0, 0, 0, 0, //
                3, 4, 0, 0, 0, 0, //
            ],
            width: 6,
            height: 3,
        };
        let islands =
            calculate_island_provinces(&provinces, &HashSet::from([0]), &HashSet::from([3]), 3);
        assert_eq!(islands, HashSet::new());
    }

    #[test]
    fn test_ports() {
        // Provinces 1, 2, 5, and 7 border the sea, 9, the first across the
        // edge of the map. Province 3 is only diagonal to it, and 4 borders
        // the lake, 8.
        let provinces = ProvinceRaster {
            ids: vec![
                2, 3, 3, 3, //
                9, 5, 3, 1, //
                7, 3, 8, 4, //
            ],
            width: 4,
            height: 3,
        };
        let ports = calculate_port_provinces(&provinces, &HashSet::from([9]));
        assert_eq!(ports, HashSet::from([1, 2, 5, 7]));
    }

    #[test]
    fn test_parse_island_size_limit_variants() {
        assert_eq!(
            parse_island_size_limit(b"NDefines.NGame.SIZE_LIMIT_FOR_ISLANDS = 45000,").unwrap(),
            45_000
        );
        assert_eq!(
            parse_island_size_limit(b"SIZE_LIMIT_FOR_ISLANDS = 25000, -- pixels").unwrap(),
            25_000
        );
        parse_island_size_limit(b"NGame = {}").unwrap_err();
    }
}
