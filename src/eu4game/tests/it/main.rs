use eu4game::shared::{Eu4Parser, Eu4SaveOutput};

mod achievements;
mod analysis;
mod playthrough_id;
mod shared;

fn request(name: &str) -> Vec<u8> {
    std::fs::read(pdx_fixtures::request("eu4", name)).unwrap()
}

fn parse(name: &str) -> Eu4SaveOutput {
    Eu4Parser::new().parse(&request(name)).unwrap()
}
