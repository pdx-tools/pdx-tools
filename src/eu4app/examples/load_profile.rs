//! Time the stages of loading an EU4 save as the web app does, and count the
//! allocations of each stage.
//!
//! ```text
//! cargo run --profile bench -p eu4app --example load_profile -- [--stages a,b] <save>
//! ```
//!
//! `--stages` takes a comma separated list of `paint`, `timeline`, `modes`,
//! and `reparse`, or `all` (the default). The save is always read and parsed,
//! and the game data of its version, `assets/game/eu4/<major>.<minor>`, is
//! always decoded from its zstd form, as the browser does. The binary tokens
//! are compiled in from `assets/tokens/eu4-raw.bin`.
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
//! builds for the same target can be checked to produce the same map buffers
//! and answers. The timelapse and map mode digests cover the map buffers
//! after every step, not only the last one. Outputs that come from a std
//! `HashMap` or `HashSet` change order between runs and are not digested.
use std::alloc::{GlobalAlloc, Layout, System};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

use eu4app::{
    AiTagsState, Eu4Workspace, MapPayload, MapPayloadKind, Reparse, TagFilter, TagsState,
    TimelineKind,
};
use eu4game::game::Game;
use eu4game::shared::Eu4Parser;
use highway::{HighwayHash, HighwayHasher, Key};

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

fn digest(data: &[u8]) -> u64 {
    HighwayHasher::new(Key::default()).hash64(data)
}

fn digest_all(digests: &[u64]) -> u64 {
    let bytes: Vec<u8> = digests.iter().flat_map(|x| x.to_le_bytes()).collect();
    digest(&bytes)
}

fn json_digest(value: &impl serde::Serialize) -> u64 {
    digest(&serde_json::to_vec(value).unwrap())
}

fn read(path: &Path, hint: &str) -> Vec<u8> {
    std::fs::read(path).unwrap_or_else(|e| panic!("{}: {e}{hint}", path.display()))
}

/// The game data directory of a minor version, or of the latest version when
/// the assets do not have it, as the web app picks.
fn game_dir(minor: u16) -> PathBuf {
    let root = Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../assets/game/eu4"
    ));
    let exact = root.join(format!("1.{minor}"));
    if exact.join("data.bin").exists() {
        return exact;
    }
    std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|x| x.path()))
        .filter(|path| path.join("data.bin").exists())
        .max_by_key(|path| {
            let name = path.file_name().unwrap().to_string_lossy();
            name.strip_prefix("1.").and_then(|x| x.parse::<u16>().ok())
        })
        .unwrap_or_else(|| {
            panic!(
                "{}: no game data; compile it with `mise run assets:compile`",
                root.display()
            )
        })
}

fn main() {
    let mut args = std::env::args().skip(1).peekable();
    let stages = match args.next_if(|x| x == "--stages") {
        Some(_) => args.next().unwrap_or_default(),
        None => String::from("all"),
    };
    let Some(path) = args.next() else {
        eprintln!("usage: load_profile [--stages a,b] <save>");
        std::process::exit(2);
    };
    let on = |s: &str| stages == "all" || stages.split(',').any(|x| x == s);

    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let tokens = tokens.resolver();

    let s = stage("read file");
    let data = read(Path::new(&path), "");
    s.end();

    let s = stage("meta");
    let meta = eu4game::shared::parse_meta(&data, tokens).unwrap_or_else(|e| panic!("{path}: {e}"));
    s.end();

    let s = stage("parse");
    let parsed = Eu4Parser::new()
        .parse_with(&data, tokens)
        .unwrap_or_else(|e| panic!("{path}: {e}"));
    s.end();

    if !(on("paint") || on("timeline") || on("modes") || on("reparse")) {
        return;
    }

    let dir = game_dir(meta.savegame_version.second);
    let game_zst = read(&dir.join("data.bin"), "");
    let color_index: Vec<u16> = read(&dir.join("map/color-index.bin"), "")
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&x| u16::from_le_bytes(x))
        .collect();

    let s = stage("game data decode");
    let game_data = pdx_zstd::decode_all(&game_zst).unwrap();
    s.end();
    eprintln!(
        "  game data {} decoded bytes={}",
        dir.file_name().unwrap().display(),
        game_data.len()
    );

    let s = stage("workspace new");
    let game = Game::from_flatbuffer(&game_data);
    let mut ws = Eu4Workspace::new(parsed.save, parsed.encoding, game, color_index);
    s.end();

    let filter = TagFilter {
        players: TagsState::All,
        ai: AiTagsState::Alive,
        include: Vec::new(),
        exclude: Vec::new(),
        include_subjects: false,
    };
    let colors = |kind| {
        ws.map_colors(&MapPayload {
            kind,
            tag_filter: filter.clone(),
            paint_subject_in_overlord_hue: false,
            date: None,
        })
    };

    if on("paint") {
        let s = stage("first paint");
        let achievements = ws.achievements();
        let countries = ws.countries();
        let position = ws.initial_map_position();
        let political = colors(MapPayloadKind::Political);
        s.end();
        eprintln!(
            "  achievements digest={:016x} countries digest={:016x} position={position:?} political digest={:016x}",
            json_digest(&achievements),
            json_digest(&countries),
            digest(&political)
        );
    }

    if on("timeline") {
        let s = stage("timeline political");
        let timeline = ws.timeline(TimelineKind::Political);
        s.end();
        eprintln!("  timeline digest={:016x}", json_digest(&timeline));

        let total_days = ws.total_days();
        for (name, kind) in [
            ("timelapse political x100", TimelineKind::Political),
            ("timelapse religion x100", TimelineKind::Religion),
            ("timelapse battles x100", TimelineKind::Battles),
        ] {
            let s = stage(name);
            let mut cursor = ws.timeline_cursor(kind);
            let painted: Vec<u64> = (0..=100)
                .map(|step| digest(&cursor.advance_to(total_days * step / 100).data))
                .collect();
            s.end();
            eprintln!("  timelapse digest={:016x}", digest_all(&painted));
        }
    }

    if on("modes") {
        let s = stage("map modes x6");
        let painted: Vec<u64> = [
            MapPayloadKind::Religion,
            MapPayloadKind::Development,
            MapPayloadKind::Battles,
            MapPayloadKind::Technology,
            MapPayloadKind::Terrain,
            MapPayloadKind::Political,
        ]
        .into_iter()
        .map(|kind| digest(&colors(kind)))
        .collect();
        s.end();
        eprintln!("  modes digest={:016x}", digest_all(&painted));
    }

    if on("reparse") {
        let playthrough = eu4game::shared::playthrough_id(ws.query());
        let s = stage("reparse");
        let outcome = ws.reparse(&playthrough, &data, tokens).unwrap();
        s.end();
        assert!(matches!(outcome, Reparse::Updated));
    }
}
