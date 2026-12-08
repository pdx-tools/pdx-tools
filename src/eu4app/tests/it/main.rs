use eu4app::Eu4Workspace;
use eu4game::shared::{Eu4Parser, Eu4SaveOutput};

mod analysis;
mod country;
mod modifiers;
mod regency;
mod regressions;
mod tag_filter;
mod timeline;
mod war;
mod workspace;

fn read(name: &str) -> Vec<u8> {
    std::fs::read(pdx_fixtures::request("eu4", name)).unwrap()
}

fn parse(name: &str) -> Eu4SaveOutput {
    Eu4Parser::new().parse(&read(name)).unwrap()
}

fn workspace(name: &str) -> Eu4Workspace<'static> {
    let out = parse(name);
    Eu4Workspace::embedded(out.save, out.encoding)
}

fn color_index(ws: &Eu4Workspace) -> Vec<usize> {
    let minor = ws.meta().savegame_version.second;
    eu4game_data::screenshot_assets(minor)
        .color_index
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&x| usize::from(u16::from_le_bytes(x)))
        .collect()
}
