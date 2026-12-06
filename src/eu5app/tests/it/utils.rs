// Test helper for EU5 save fixtures.
// Keep downloaded fixtures outside source directories.

use std::io::{BufWriter, Write};
use std::path::Path;
use std::sync::LazyLock;

use eu5app::game_data::Localization;
use eu5app::game_data::game_install::Eu5GameInstall;
use eu5app::{Eu5SaveLoader, Eu5Workspace};
use eu5save::{BasicTokenResolver, Eu5File};
use highway::HighwayHash;
use jomini::binary::TokenResolver;
use pdx_map::LocationArrays;

pub fn request_file(name: &str) -> std::fs::File {
    std::fs::File::open(pdx_fixtures::request("eu5", name)).unwrap()
}

static TOKENS: LazyLock<BasicTokenResolver> = LazyLock::new(|| {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/tokens/eu5.txt");
    let data = std::fs::read(path).unwrap_or_default();
    BasicTokenResolver::from_text_lines(data.as_slice()).unwrap()
});

/// The EU5 binary token resolver.
pub fn tokens() -> &'static BasicTokenResolver {
    &TOKENS
}

/// Whether the private EU5 tokens and game bundles are present. Contributors
/// without them skip the tests that need them; `PDX_REQUIRE_TEST_ASSETS=1`
/// turns the skip into a failure.
pub fn has_private_assets() -> bool {
    let bundle =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/game-bundles/eu5-1.4.zip");
    if !TOKENS.is_empty() && bundle.exists() {
        return true;
    }
    let message =
        "needs the private EU5 tokens and game bundles (maintainers: mise run admin:assets:sync)";
    if std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1") {
        panic!("{message}");
    }
    let _ = writeln!(std::io::stderr(), "skipped: {message}");
    false
}

pub struct LoadedWorkspace<'bump> {
    pub workspace: Eu5Workspace<'bump>,
    pub localization: Localization,
}

pub fn build_workspace<'bump>(
    arena: &'bump bumpalo::Bump,
    save_name: &str,
) -> LoadedWorkspace<'bump> {
    let file = request_file(save_name);
    let file = Eu5File::from_file(file).unwrap_or_else(|e| panic!("{save_name}: {e}"));
    let loader = Eu5SaveLoader::open(file, tokens()).unwrap_or_else(|e| panic!("{save_name}: {e}"));
    let version = loader.meta().version;
    let bundle_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/game-bundles")
        .join(format!("eu5-{}.{}.zip", version.major, version.minor));
    let install = Eu5GameInstall::open(&bundle_path).unwrap_or_else(|e| {
        panic!(
            "{}: {e}; run mise run admin:assets:sync, or add the bundle with mise run admin:assets:publish",
            bundle_path.display()
        )
    });
    let (_textures, game_data, localization) = install.into_inner();

    let gamestate = loader
        .parse_tracked(arena)
        .unwrap_or_else(|e| panic!("{save_name}: {e}"))
        .gamestate;
    LoadedWorkspace {
        workspace: Eu5Workspace::new(gamestate, game_data),
        localization,
    }
}

/// Hash all four GPU color/flag buffers from `LocationArrays` into a single hex string.
pub fn hash_location_arrays(arrays: &LocationArrays) -> String {
    let hasher = highway::HighwayHasher::new(highway::Key::default());
    let mut writer = BufWriter::with_capacity(0x8000, hasher);
    let h = writer.get_mut();
    let buffers = arrays.buffers();
    h.append(bytemuck::cast_slice(buffers.primary_colors()));
    h.append(bytemuck::cast_slice(buffers.secondary_colors()));
    h.append(bytemuck::cast_slice(buffers.border_colors()));
    h.append(bytemuck::cast_slice(buffers.state_flags()));
    let result = writer.into_inner().unwrap().finalize256();
    format!(
        "0x{:016x}{:016x}{:016x}{:016x}",
        result[0], result[1], result[2], result[3]
    )
}

/// A short fingerprint of every column and table of a map projection.
pub fn hash_projection(projection: &eu5app::map_projection::MapProjection) -> String {
    let mut hasher = highway::HighwayHasher::new(highway::Key::default());
    hasher.append(projection.layout_key.as_bytes());
    for id in &projection.location_ids {
        hasher.append(&id.value().to_le_bytes());
    }
    let data = projection.as_data();
    for row in 0..projection.location_ids.len() {
        for fraction in eu5app::map_projection::Fraction::ALL {
            hasher.append(&data.fraction(fraction)[row].to_le_bytes());
        }
    }
    for row in 0..projection.location_ids.len() {
        for metric in eu5app::map_projection::Metric::ALL {
            hasher.append(&data.metric(metric)[row].to_le_bytes());
        }
    }
    for values in [
        &projection.owners,
        &projection.controllers,
        &projection.religions,
        &projection.markets,
    ] {
        hasher.append(bytemuck::cast_slice(values));
    }
    for values in [
        &projection.countries,
        &projection.religion_colors,
        &projection.market_colors,
    ] {
        hasher.append(bytemuck::cast_slice(values));
    }
    format!("0x{:016x}", hasher.finalize64())
}
