//! Time the stages of loading an EU5 save as the web app does, and count the
//! allocations of each stage.
//!
//! ```text
//! cargo run --profile bench -p eu5app --example load_profile -- <save> [stages]
//! ```
//!
//! `stages` is a comma separated list of `decompress`, `hash`, `analysis`,
//! `workspace`, `interact`, and `search`, or `all` (the default). The save is
//! always parsed and the game and localization bundles of its version always
//! load, from `assets/game/eu5/<major>.<minor>`. The binary tokens come from
//! `assets/tokens/eu5.txt`.
//!
//! Each stage prints its wall time, allocation count and bytes, and the peak
//! of live heap bytes. A stage starts with a call to the `stage` function, so
//! callgrind can split the instruction counts by stage:
//!
//! ```text
//! valgrind --tool=callgrind --dump-before='*load_profile::stage*' \
//!     target/release/examples/load_profile <save>
//! ```
//!
//! The `digest` lines fingerprint the outputs with HighwayHash, so that two
//! builds can be checked to produce the same snapshot, map buffers, and search
//! entries. The timeline and map mode digests cover the map buffers after
//! every step, not only the last one.
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::Read;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

use eu5app::game_data::{OptimizedGameBundle, OptimizedLocalizationBundle};
use eu5app::{Eu5AnySaveLoader, Eu5Workspace, MapMode};
use eu5save::BasicTokenResolver;
use highway::{HighwayHash, HighwayHasher, Key};
use jomini::common::PdsDate;

struct Counting;
static ALLOCS: AtomicUsize = AtomicUsize::new(0);
static BYTES: AtomicUsize = AtomicUsize::new(0);
static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

fn grow(size: usize) {
    ALLOCS.fetch_add(1, Relaxed);
    BYTES.fetch_add(size, Relaxed);
    let live = LIVE.fetch_add(size, Relaxed) + size;
    PEAK.fetch_max(live, Relaxed);
}

// SAFETY: forwards every call to the system allocator.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        grow(layout.size());
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        LIVE.fetch_sub(layout.size(), Relaxed);
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        grow(new_size);
        LIVE.fetch_sub(layout.size(), Relaxed);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: Counting = Counting;

struct Stage {
    name: &'static str,
    start: Instant,
    allocs: usize,
    bytes: usize,
}

/// Start a stage. Not inlined, so that callgrind can dump before each call.
#[inline(never)]
fn stage(name: &'static str) -> Stage {
    PEAK.store(LIVE.load(Relaxed), Relaxed);
    Stage {
        name,
        start: Instant::now(),
        allocs: ALLOCS.load(Relaxed),
        bytes: BYTES.load(Relaxed),
    }
}

impl Stage {
    fn end(self) {
        let elapsed = self.start.elapsed();
        eprintln!(
            "{:<28} {:>9.2}ms allocs={:>9} alloc_bytes={:>12} peak_live={:>12}",
            self.name,
            elapsed.as_secs_f64() * 1000.0,
            ALLOCS.load(Relaxed) - self.allocs,
            BYTES.load(Relaxed) - self.bytes,
            PEAK.load(Relaxed),
        );
    }
}

/// The capacity that the web app gives the arena of a gamestate.
const ARENA_CAPACITY: usize = 100 * 1024 * 1024;

fn digest(data: &[u8]) -> u64 {
    HighwayHasher::new(Key::default()).hash64(data)
}

fn root() -> &'static Path {
    Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
}

fn read(path: &Path, hint: &str) -> Vec<u8> {
    std::fs::read(path).unwrap_or_else(|e| panic!("{}: {e}{hint}", path.display()))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let Some(path) = args.get(1) else {
        eprintln!("usage: load_profile <save> [stages]");
        std::process::exit(2);
    };
    let stages = args.get(2).map(String::as_str).unwrap_or("all");
    let on = |s: &str| stages == "all" || stages.split(',').any(|x| x == s);

    let tokens_data = read(
        &root().join("assets/tokens/eu5.txt"),
        "; binary saves need the EU5 tokens there",
    );
    let tokens = BasicTokenResolver::from_text_lines(tokens_data.as_slice()).unwrap();

    let s = stage("read file");
    let data = read(Path::new(path), "");
    s.end();

    let s = stage("open+meta");
    let loader =
        Eu5AnySaveLoader::open(data.as_slice(), &tokens).unwrap_or_else(|e| panic!("{path}: {e}"));
    let meta = loader.meta();
    s.end();
    let version = format!("{}.{}", meta.version.major, meta.version.minor);

    if on("decompress") {
        let s = stage("decompress only");
        let file = eu5save::Eu5File::from_slice(&data).unwrap();
        let mut out = Vec::new();
        match file.gamestate().unwrap() {
            eu5save::SaveContentKind::Text(x) => x.into_inner().read_to_end(&mut out),
            eu5save::SaveContentKind::Binary(x) => x.into_inner().read_to_end(&mut out),
        }
        .unwrap();
        s.end();
        eprintln!("  decompressed gamestate bytes={}", out.len());
    }

    if on("hash") {
        // The campaign import parses with a checksum of the content.
        let s = stage("open+parse w/ checksum");
        let loader =
            Eu5AnySaveLoader::open_with(data.as_slice(), &tokens, eu5app::SaveCheckSummer::new())
                .unwrap();
        let arena = bumpalo::Bump::with_capacity(ARENA_CAPACITY);
        let hash = loader.parse(&arena).unwrap().observer.finish();
        s.end();
        eprintln!("  hash={hash}");
    }

    let s = stage("parse gamestate");
    let arena = bumpalo::Bump::with_capacity(ARENA_CAPACITY);
    let game = loader
        .parse(&arena)
        .unwrap_or_else(|e| panic!("{path}: {e}"))
        .gamestate;
    s.end();
    eprintln!(
        "  arena allocated={} used={}",
        arena.allocated_bytes(),
        arena.allocated_bytes() - arena.chunk_capacity()
    );

    let bundle_dir = root().join("assets/game/eu5").join(&version);
    let hint = "; compile the game files of this version with `mise run assets:compile`";
    let game_zip = read(&bundle_dir.join("game.zip"), hint);
    let loc_zip = read(&bundle_dir.join("loc-en.zip"), hint);

    let s = stage("game bundle");
    let game_data = OptimizedGameBundle::open(game_zip.as_slice())
        .unwrap()
        .into_game_data()
        .unwrap();
    s.end();

    let s = stage("localization bundle");
    let localization = OptimizedLocalizationBundle::open(loc_zip.as_slice())
        .unwrap()
        .into_localization()
        .unwrap();
    s.end();

    if on("analysis") {
        // The campaign snapshot of a save, as `ImportLoader::parse_import`
        // builds it.
        let s = stage("analysis: projection");
        let projection = eu5app::map_projection::extract(&game).unwrap();
        s.end();
        let s = stage("analysis: world_summary");
        let world = eu5app::map_projection::world_summary(&game);
        s.end();
        let s = stage("analysis: analytics");
        let analytics = eu5app::analysis::Analytics::extract(&game).unwrap();
        s.end();
        let s = stage("analysis: observation");
        let source = campaign_analysis::SnapshotSource {
            campaign_id: meta.playthrough_id.clone(),
            content_hash: String::from("profile"),
            date: jomini::common::Date::from_ymd(meta.date.year, meta.date.month, meta.date.day),
            game_version: version.clone(),
        };
        let extracted = eu5app::analysis::Extracted {
            projection,
            world,
            analytics,
        };
        let observation = extracted.observation(source).unwrap();
        s.end();
        let s = stage("analysis: encode");
        let encoded = observation.encode();
        s.end();
        eprintln!(
            "  encoded bytes={} digest={:016x}",
            encoded.len(),
            digest(&encoded)
        );
    }

    if !(on("workspace") || on("interact") || on("search")) {
        return;
    }

    let s = stage("workspace new");
    let mut ws = Eu5Workspace::new(game, Arc::new(game_data));
    s.end();
    let s = stage("grouping table");
    let table = ws.build_grouping_table();
    s.end();
    let groups: Vec<u32> = table.iter().map(|(_, g)| g.raw()).collect();
    let arrays: &[u32] = ws.location_arrays().as_data();
    eprintln!(
        "  grouping digest={:016x} location arrays digest={:016x}",
        digest(bytemuck::cast_slice(&groups)),
        digest(bytemuck::cast_slice(arrays))
    );

    if on("interact") {
        let s = stage("timeline summary");
        let summary = ws.timeline_summary();
        s.end();

        let (start, end) = (summary.start.year(), summary.end.year());
        let s = stage("timeline scrub x10");
        let mut painted = Vec::new();
        for step in 0..10 {
            let year = start + ((end - start) as i32 * step / 10) as i16;
            let date = eu5save::Eu5Date::from_ymd_opt(year, 1, 1).unwrap();
            ws.set_timeline_date(date);
            painted.push(digest(bytemuck::cast_slice(ws.location_arrays().as_data())));
        }
        ws.set_timeline_date(summary.end);
        s.end();
        painted.push(digest(bytemuck::cast_slice(ws.location_arrays().as_data())));
        eprintln!(
            "  scrub digest={:016x}",
            digest(bytemuck::cast_slice(&painted))
        );

        let s = stage("map modes x6");
        let mut painted = Vec::new();
        for mode in [
            MapMode::Control,
            MapMode::Development,
            MapMode::Markets,
            MapMode::Religion,
            MapMode::Population,
            MapMode::Political,
        ] {
            ws.set_map_mode(mode);
            painted.push(digest(bytemuck::cast_slice(ws.location_arrays().as_data())));
        }
        s.end();
        eprintln!(
            "  modes digest={:016x}",
            digest(bytemuck::cast_slice(&painted))
        );
    }

    if on("search") {
        // The game worker builds the search indexes right after a load.
        let presenter = ws.presenter(&localization);
        let s = stage("country search entries");
        let countries = presenter.country_search_entries();
        s.end();
        let json = serde_json::to_vec(&countries).unwrap();
        eprintln!(
            "  countries json bytes={} digest={:016x}",
            json.len(),
            digest(&json)
        );

        let s = stage("location search entries");
        let locations = presenter.location_search_entries();
        s.end();
        let json = serde_json::to_vec(&locations).unwrap();
        eprintln!(
            "  locations json bytes={} digest={:016x}",
            json.len(),
            digest(&json)
        );

        let s = stage("political scoreboard");
        let scoreboard = presenter.political_world_scoreboard();
        s.end();
        let json = serde_json::to_vec(&scoreboard).unwrap();
        eprintln!("  scoreboard digest={:016x}", digest(&json));
    }
}
