use std::fmt::Write;
use std::path::{Path, PathBuf};
use std::{env, fs};

fn main() {
    let assets = Path::new("../../assets/game/eu4");
    // Rerun when a release is added or removed, or its files change.
    println!("cargo:rerun-if-changed={}", assets.display());

    let names = fs::read_dir(assets).unwrap();
    let names = names.filter_map(|x| x.ok()?.file_name().into_string().ok());
    let mut releases: Vec<(u16, String)> = names
        .filter_map(|name| Some((name.strip_prefix("1.")?.parse().ok()?, name)))
        .collect();
    releases.sort_unstable();

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let mut out = String::from("pub const RELEASES: &[Release] = &[\n");
    for (minor, name) in &releases {
        let _ = writeln!(out, "Release {{ name: {name:?}, minor: {minor},");
        for (feature, field, file) in [
            ("EMBEDDED", "game_data", "data-raw.bin"),
            ("EMBEDDED_SCREENSHOT", "color_index", "map/color-index.bin"),
            (
                "EMBEDDED_SCREENSHOT",
                "tiles_zst",
                "map/provinces.tiles.zst",
            ),
        ] {
            if env::var_os(format!("CARGO_FEATURE_{feature}")).is_none() {
                continue;
            }
            let path = assets.join(name).join(file);
            // A minimal compile leaves out the map files.
            if field != "game_data" && !path.exists() {
                let _ = writeln!(out, "{field}: &[],");
                continue;
            }
            // Copied so that the build output names no path of this checkout
            let copy = format!("{name}-{field}");
            fs::copy(&path, out_dir.join(&copy))
                .unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let _ = writeln!(
                out,
                r#"{field}: include_bytes!(concat!(env!("OUT_DIR"), "/{copy}")),"#
            );
        }
        out.push_str("},\n");
    }
    out.push_str("];\n");
    fs::write(out_dir.join("releases.rs"), out).unwrap();
}
