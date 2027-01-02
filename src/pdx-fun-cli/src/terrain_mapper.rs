use anyhow::Context;
use clap::Args;
use eu4game::game_data::game_install::map;
use pdx_assets::{Source, eu4::game_version, launcher};
use std::{fs, path::PathBuf, process::ExitCode};

#[derive(Args)]
pub struct TerrainMapperArgs {
    /// EU4 map directory.
    #[clap(value_parser)]
    map_dir: PathBuf,

    /// Optional tree map when the source does not contain trees.bmp.
    #[clap(long, value_parser)]
    trees: Option<PathBuf>,

    /// EU4 game version when launcher-settings.json is not available.
    #[clap(long, value_parser)]
    game_version: Option<String>,
}

impl TerrainMapperArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        let source = Source::open(&self.map_dir)?;
        let prefix = if self.map_dir.join("terrain.txt").exists() {
            ""
        } else {
            "map/"
        };
        let game_version = match &self.game_version {
            Some(version) => Some(version.clone()),
            None => launcher::raw_version(&source)?,
        };
        let override_precedence = match game_version {
            Some(version) => {
                map::TerrainOverridePrecedence::for_minor(game_version::parse_minor(&version)?)
            }
            None => map::TerrainOverridePrecedence::First,
        };
        let trees = match &self.trees {
            Some(path) => fs::read(path).context("unable to read tree map")?,
            None => read_map_file(&source, prefix, "trees.bmp")?,
        };
        let provinces = map::ProvinceRaster::decode(
            &read_map_file(&source, prefix, "definition.csv")?,
            &read_map_file(&source, prefix, "provinces.bmp")?,
        )?;
        let terrain = map::parse_terrain_txt(&read_map_file(&source, prefix, "terrain.txt")?)?;
        let calculated = map::calculate_province_terrains(
            &provinces,
            &terrain,
            &read_map_file(&source, prefix, "terrain.bmp")?,
            Some(&trees),
            override_precedence,
        )?;

        let mut calculated: Vec<_> = calculated.into_iter().collect();
        calculated.sort_unstable_by_key(|(id, _)| *id);
        for (id, province_terrain) in calculated {
            println!("{id}\t{}", terrain.key(province_terrain));
        }

        Ok(ExitCode::SUCCESS)
    }
}

fn read_map_file(source: &Source, prefix: &str, name: &str) -> anyhow::Result<Vec<u8>> {
    source
        .read(&format!("{prefix}{name}"))
        .with_context(|| format!("unable to read map file {name}"))
}
