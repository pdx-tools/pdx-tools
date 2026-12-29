use anyhow::Context;
use clap::Args;
use eu4game::ProvinceKind;
use eu4game::game_data::game_install::map;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    process::ExitCode,
};

/// Shows which provinces borders which
#[derive(Args)]
pub struct ProvinceBordersArgs {
    #[clap(value_parser)]
    map_dir: PathBuf,
}

impl ProvinceBordersArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        let game = eu4game::game::Game::embedded(
            eu4game_data::release(30).context("compiled EU4 assets")?,
        );
        let mut province_terrains: HashSet<u16> = HashSet::new();
        let mut ocean_provs: HashSet<u16> = HashSet::new();
        for province in game.provinces() {
            let id = province.id.as_u16();
            province_terrains.insert(id);
            if matches!(province.kind, ProvinceKind::Ocean | ProvinceKind::Lake) {
                ocean_provs.insert(id);
            }
        }

        let raster = map::ProvinceRaster::decode(
            &std::fs::read(self.map_dir.join("definition.csv"))?,
            &std::fs::read(self.map_dir.join("provinces.bmp"))?,
        )?;
        let provinces = raster.ids();

        let prev_row = provinces.chunks_exact(raster.width());
        let province_rows = provinces.chunks_exact(raster.width()).skip(1);
        let next_row = provinces.chunks_exact(raster.width()).skip(2);

        let mut adjacencies: HashMap<u16, HashSet<u16>> = HashMap::new();

        for ((row, prev), next) in province_rows.zip(prev_row).zip(next_row) {
            for (i, window) in row.windows(3).enumerate() {
                let left = window[0];
                let current = window[1];
                let right = window[2];
                let up = prev[i];
                let down = next[i];

                let neighbors = adjacencies.entry(current).or_default();
                neighbors.insert(left);
                neighbors.insert(right);
                neighbors.insert(up);
                neighbors.insert(down);
            }
        }

        let mut out = Vec::new();
        for (prov_id, neighbors) in adjacencies
            .iter_mut()
            .filter(|(prov, _)| !ocean_provs.contains(prov) && province_terrains.contains(prov))
        {
            // remove itself
            neighbors.remove(prov_id);

            // remove ocean tiles
            let neighs = neighbors.difference(&ocean_provs);

            let mut sorted_neighbors = neighs
                .filter(|x| province_terrains.contains(x))
                .collect::<Vec<_>>();
            sorted_neighbors.sort_unstable();
            out.push((*prov_id, sorted_neighbors));
        }

        out.sort_unstable();
        for (prov_id, neighbors) in out.iter_mut() {
            print!("{} ", prov_id);
            if let Some(last) = neighbors.pop() {
                for neighbor in neighbors {
                    print!("{} ", neighbor)
                }
                print!("{}", last);
            }
            println!();
        }

        Ok(ExitCode::SUCCESS)
    }
}
