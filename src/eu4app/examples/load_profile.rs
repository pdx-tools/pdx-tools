//! Time the stages of loading an EU4 save as the web app does, and of
//! charting the saves of its campaign, and count the allocations of each
//! stage.
//!
//! ```text
//! cargo run --profile bench -p eu4app --example load_profile -- [--stages a,b] <save>...
//! ```
//!
//! `--stages` takes a comma separated list of `paint`, `timeline`, `modes`,
//! `campaign`, and `reparse`, or `all` (the default). The viewer stages run
//! on the last save. Its file is always read and parsed, and the game data of
//! its version, `assets/game/eu4/<major>.<minor>`, is always decoded from its
//! zstd form, as the browser does. The binary tokens are compiled in from
//! `assets/tokens/eu4-raw.bin`.
//!
//! The `campaign` stages import every save given, which must be of one
//! campaign, append their snapshots to a session, and answer each chart query
//! over all of them for the countries that the viewer charts. `reparse` reads
//! the last save again as a watched write, and takes its snapshot.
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
use std::time::{Duration, Instant};

use campaign_analysis::{Query, Selection, Session, View};
use eu4app::{
    AiTagsState, Eu4Workspace, MapPayload, MapPayloadKind, Reparse, TagFilter, TagsState,
    TimelineKind,
};
use eu4game::analysis::{
    self, CountryDimension, CountryMetric, Eu4Analysis, Eu4Query, ManaFigure, ManaType, ManaUse,
};
use eu4game::game::Game;
use eu4game::shared::Eu4Parser;
use eu4save::CountryTag;
use highway::{HighwayHash, HighwayHasher, Key};
use pdx_tokens::FlatResolver;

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

/// Import the saves as the analysis worker does, append their snapshots as
/// a campaign opens, and answer each chart query for the tags.
fn campaign(paths: &[String], tokens: &FlatResolver, tags: &[CountryTag], player: CountryTag) {
    let files: Vec<_> = paths.iter().map(|path| read(Path::new(path), "")).collect();
    eprintln!("  saves={}", files.len());

    let s = stage("import xN");
    let mut times = [Duration::ZERO; 3];
    let mut campaign_id = String::new();
    let snapshots: Vec<Vec<u8>> = files
        .iter()
        .zip(paths)
        .map(|(data, path)| {
            let start = Instant::now();
            let out = Eu4Parser::new()
                .with_hash(true)
                .parse_with(data, tokens)
                .unwrap_or_else(|e| panic!("{path}: {e}"));
            let parsed = Instant::now();
            let query = eu4save::query::Query::from_save(out.save);
            let observation = analysis::extract(&query, out.hash.unwrap()).unwrap();
            let extracted = Instant::now();
            let encoded = observation.encode();
            times[0] += parsed - start;
            times[1] += extracted - parsed;
            times[2] += extracted.elapsed();
            campaign_id = observation.descriptor.campaign_id;
            encoded
        })
        .collect();
    s.end();
    drop(files);
    let [parse, extract, encode] = times.map(|x| x.as_secs_f64() * 1000.0);
    let digests: Vec<_> = snapshots.iter().map(|x| digest(x)).collect();
    eprintln!(
        "  parse={parse:.2}ms extract={extract:.2}ms encode={encode:.2}ms bytes={} digest={:016x}",
        snapshots.iter().map(Vec::len).sum::<usize>(),
        digest_all(&digests)
    );

    let s = stage("append xN");
    let mut session = Session::<Eu4Analysis>::new();
    for snapshot in &snapshots {
        session.append(0, snapshot, usize::MAX).unwrap();
    }
    s.end();
    eprintln!("  {:?}", session.memory());

    let view = View::select(session.store(), &campaign_id, &Selection::All);
    let tags = tags.to_vec();
    let types = vec![ManaType::Adm, ManaType::Dip, ManaType::Mil];
    let uses = vec![
        ManaUse::Tech,
        ManaUse::Ideas,
        ManaUse::Stability,
        ManaUse::Develop,
        ManaUse::Cores,
        ManaUse::Peace,
        ManaUse::Leaders,
        ManaUse::Other,
    ];
    let series = |metric| Eu4Query::CountrySeries {
        tags: tags.clone(),
        metric,
    };
    let mana = |figure| Eu4Query::ManaSeries {
        tags: tags.clone(),
        figure,
    };
    for (name, query) in [
        ("world development", Eu4Query::WorldDevelopment),
        (
            "world autonomy development",
            Eu4Query::WorldAutonomyDevelopment,
        ),
        ("played countries", Eu4Query::PlayedCountries),
        ("development", series(CountryMetric::ProvinceDevelopment)),
        (
            "autonomy development",
            series(CountryMetric::AutonomyDevelopment),
        ),
        ("army size", series(CountryMetric::ArmySize)),
        ("max manpower", series(CountryMetric::MaxManpower)),
        (
            "mana spent",
            mana(ManaFigure::Spent {
                types: types.clone(),
                uses,
            }),
        ),
        ("mana banked", mana(ManaFigure::Pool { ty: ManaType::Adm })),
        (
            "mana uses",
            Eu4Query::ManaUses {
                tags: tags.clone(),
                types,
            },
        ),
        ("rivals", Eu4Query::Rivals { tags: tags.clone() }),
        (
            "religion breakdown",
            Eu4Query::CountryBreakdown {
                tag: player,
                dimension: CountryDimension::Religion,
            },
        ),
    ] {
        let s = stage(name);
        let answer = query.answer(&view);
        s.end();
        eprintln!("  digest={:016x}", json_digest(&answer));
    }
}

fn main() {
    let mut args = std::env::args().skip(1).peekable();
    let stages = match args.next_if(|x| x == "--stages") {
        Some(_) => args.next().unwrap_or_default(),
        None => String::from("all"),
    };
    let paths: Vec<String> = args.collect();
    let Some(path) = paths.last() else {
        eprintln!("usage: load_profile [--stages a,b] <save>...");
        std::process::exit(2);
    };
    let on = |s: &str| stages == "all" || stages.split(',').any(|x| x == s);

    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let tokens = tokens.resolver();

    let s = stage("read file");
    let data = read(Path::new(path), "");
    s.end();

    let s = stage("meta");
    let meta = eu4game::shared::parse_meta(&data, tokens).unwrap_or_else(|e| panic!("{path}: {e}"));
    s.end();

    let s = stage("parse");
    let parsed = Eu4Parser::new()
        .parse_with(&data, tokens)
        .unwrap_or_else(|e| panic!("{path}: {e}"));
    s.end();

    if !["paint", "timeline", "modes", "campaign", "reparse"]
        .into_iter()
        .any(on)
    {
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

    if on("campaign") {
        let s = stage("chart countries");
        let chart = ws.chart_countries(&filter, 20);
        s.end();
        eprintln!("  chart countries digest={:016x}", json_digest(&chart));
        campaign(&paths, tokens, &chart.tags, meta.player);
    }

    if on("reparse") {
        let playthrough = eu4game::shared::playthrough_id(ws.query());
        let s = stage("reparse");
        let outcome = ws.reparse(&playthrough, &data, tokens).unwrap();
        s.end();
        assert!(matches!(outcome, Reparse::Updated));

        let s = stage("analysis snapshot");
        let hash = ws.content_hash().unwrap().to_owned();
        let snapshot = analysis::extract(ws.query(), hash).unwrap().encode();
        s.end();
        eprintln!("  snapshot digest={:016x}", digest(&snapshot));
    }
}
