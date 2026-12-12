use clap::Args;
use eu4game::game_data::game_install::map;
use std::{collections::HashMap, path::PathBuf, process::ExitCode};

/// Finds the smallest province on the map
#[derive(Args)]
pub struct SmallestProvinceArgs {
    #[clap(value_parser)]
    map_dir: PathBuf,
}

impl SmallestProvinceArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        let raster = map::ProvinceRaster::decode(
            &std::fs::read(self.map_dir.join("definition.csv"))?,
            &std::fs::read(self.map_dir.join("provinces.bmp"))?,
        )?;
        let provinces = raster.ids();

        let mut prov_count: HashMap<u16, usize> = HashMap::new();
        for &prov in provinces {
            let entry = prov_count.entry(prov).or_default();
            *entry += 1;
        }

        let mut counts: Vec<_> = prov_count.into_iter().map(|(k, v)| (v, k)).collect();
        counts.sort_unstable();

        println!("{:?}", &counts[0..2]);

        Ok(ExitCode::SUCCESS)
    }
}
