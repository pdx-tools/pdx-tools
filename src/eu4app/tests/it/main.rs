use eu4app::Eu4Workspace;
use eu4game::shared::{Eu4Parser, Eu4SaveOutput};
use jomini::binary::TokenResolver;
use std::io::Write;
use std::path::Path;
use std::sync::LazyLock;

mod analysis;
mod country;
mod health;
mod modifiers;
mod regency;
mod regressions;
mod tag_filter;
mod timeline;
mod war;
mod workspace;

/// Skip a test without the private EU4 tokens, which the binary fixtures
/// need, or without the EU4 game data that the build embeds. Contributors
/// without them skip; `PDX_REQUIRE_TEST_ASSETS=1`, as CI sets, fails.
fn skip_without_assets() -> bool {
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    // The tokens that the build compiled in: a build from before the token
    // file came has none, though the file has them now.
    let tokens = !pdx_tokens::Eu4FlatTokens::new().resolver().is_empty();
    let game_data = std::fs::read_dir(assets.join("game/eu4"))
        .into_iter()
        .flatten()
        .flatten()
        .any(|entry| entry.path().join("data-raw.bin").exists());
    if tokens && game_data {
        return false;
    }
    let missing = "the private EU4 tokens and game data";
    if std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1") {
        panic!("PDX_REQUIRE_TEST_ASSETS=1, but the test needs {missing}");
    }
    // The test harness captures eprintln! from passing tests.
    let _ = writeln!(std::io::stderr(), "skipped: needs {missing}");
    true
}

fn read(name: &str) -> Vec<u8> {
    std::fs::read(pdx_fixtures::request("eu4", name)).unwrap()
}

fn parse(name: &str) -> Eu4SaveOutput {
    Eu4Parser::new().parse(&read(name)).unwrap()
}

/// PREMADE2.eu4, which several tests read, parsed once.
static PREMADE2: LazyLock<Eu4SaveOutput> = LazyLock::new(|| parse("PREMADE2.eu4"));

fn premade2_workspace() -> Eu4Workspace<'static> {
    Eu4Workspace::embedded(PREMADE2.save.clone(), PREMADE2.encoding)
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
