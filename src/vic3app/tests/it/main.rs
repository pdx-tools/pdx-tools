//! The expected values are from the text of the saves, not from this crate.

use arena_serde::Arena;
use pdx_game_data::{ProvinceId, ProvinceKind};
use pdx_map::{GpuColor, LocationFlags, R16};
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::{Arc, LazyLock};
use vic3app::{
    CountryIdx, GameBundle, GameData, MapFit, MapMode, MapSubject, MapView, Measure, START_DAY,
    SaveLoader, Sector, World, read_topology,
};
use vic3save::BasicTokenResolver;
use vic3save::models::{Gamestate, SlotDatabase};

/// The first month of a game without a player, in the version of the newest game files
const OBSERVER_SAVE: &str = "observer-1.15.3.v3";
/// The second year of a game of version 1.1.2
const CHILE_SAVE: &str = "chile-debug.v3";

static OBSERVED: LazyLock<Option<World>> = LazyLock::new(|| world(OBSERVER_SAVE, "1.15"));

/// `None` for contributors, who lack the tokens and the compiled game files, so that they skip the
/// test. `PDX_REQUIRE_TEST_ASSETS=1` turns the skip into a failure.
fn asset(path: &str) -> Option<Vec<u8>> {
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    let data = std::fs::read(assets.join(path)).ok();
    if data.is_none() {
        let message = format!(
            "needs assets/{path} (maintainers: mise run admin:assets:sync, then admin:assets:compile:all)"
        );
        let is_required = std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1");
        assert!(!is_required, "{message}");
        eprintln!("skipped: {message}");
    }
    data
}

fn game(version: &str) -> Option<Arc<GameBundle>> {
    let zip = asset(&format!("game/vic3/{version}/game.zip"))?;
    Some(Arc::new(GameBundle {
        data: GameData::read(&zip).unwrap(),
        topology: read_topology(&zip).unwrap(),
    }))
}

fn parse<T>(save: &str, read: impl FnOnce(Gamestate<'_>) -> T) -> Option<T> {
    let tokens = BasicTokenResolver::from_text_lines(&*asset("tokens/vic3.txt")?).unwrap();
    let save = std::fs::read(pdx_fixtures::request("vic3", save)).unwrap();
    let loader = SaveLoader::open(&*save, save.len() as u64, &tokens).unwrap();
    let arena = Arena::new();
    Some(read(loader.parse(&tokens, &arena).unwrap()))
}

fn world(save: &str, version: &str) -> Option<World> {
    let game = game(version)?;
    parse(save, |x| World::new(&x, game))
}

fn country(world: &World, tag: &str) -> CountryIdx {
    let mut countries = world.countries();
    countries.find(|(_, x)| x.tag == tag).unwrap().0
}

fn province(id: u32) -> R16 {
    ProvinceId::new(id).unwrap().location()
}

fn owner(world: &World, id: u32) -> Option<&str> {
    let hover = world.hover(province(id))?;
    Some(&world.country(hover.country).tag)
}

#[test]
fn a_country_has_its_name_rank_and_overlord() {
    let Some(world) = &*OBSERVED else { return };
    let row = |tag| {
        let row = world.country(country(world, tag));
        let overlord = row.overlord.as_ref();
        let overlord = overlord.map(|x| (&*world.country(x.country).tag, &*x.subject));
        (&*row.name, &*row.rank_name, row.battalions, overlord)
    };
    assert_eq!(row("GBR"), ("Great Britain", "Great power", 156, None));
    // Only some subjects have the adjective of their overlord in their name.
    let company = Some(("GBR", "Chartered company"));
    let expected = ("British East India Company", "Minor power", 331, company);
    assert_eq!(row("BIC"), expected);
    let colony = Some(("SPA", "Colony"));
    assert_eq!(row("CUB"), ("Cuba", "Minor power", 15, colony));
    assert_eq!(row("SPC"), ("Carlist Spain", "Minor power", 61, None));

    let name = |id| {
        let state = world.state(world.state_on_map(province(id)).unwrap());
        (&*state.name, &*state.region)
    };
    assert_eq!(name(19247), ("Castilla la Nueva", "New Castile"));
    assert_eq!(name(18923), ("Île-de-France", "Île-de-France"));
}

#[test]
fn a_country_has_the_figures_of_a_day() {
    let Some(world) = &*OBSERVED else { return };
    let on = |tag, measure, day| world.value(country(world, tag), measure, day);
    let today = |tag, measure| on(tag, measure, world.day());
    // The last sample is of 13 January, and the prestige is also known for the day of the save.
    assert_eq!(on("FRA", Measure::Prestige, START_DAY), Some(426.0));
    assert_eq!(today("FRA", Measure::Prestige), Some(410.0));
    assert_eq!(today("FRA", Measure::Gdp), Some(22238263.00956));
    let per_head = today("FRA", Measure::GdpPerHead).unwrap();
    assert!((per_head - 22238263.00956 / 34618768.0).abs() < 1e-9);
    assert_eq!(today("FRA", Measure::StandardOfLiving), Some(11.03879));
    assert_eq!(today("FRA", Measure::Literacy), Some(0.482));
    // The game has not yet worked out the literacy of Sweden, and writes 0.
    assert_eq!(today("SWE", Measure::Literacy), None);
}

#[test]
fn an_economy_is_compared_with_the_world() {
    let Some(world) = &*OBSERVED else { return };
    let near = |x: f64, y: f64| (x - y).abs() < 1e-4;
    let economy = world.economy(country(world, "FRA"));
    assert_eq!(
        (economy.workers, economy.world_workers),
        (9864446, 260284801)
    );
    assert_eq!(economy.sectors.len(), Sector::ALL.len());
    let subsistence = economy.sectors[0];
    assert_eq!(subsistence.sector, Some(Sector::Subsistence));
    assert!(near(subsistence.share, 0.69739) && near(subsistence.world, 0.82600));

    let good = |name| economy.goods.iter().find(|x| x.name == name).unwrap();
    let steel = good("Steel");
    let made = steel.made.unwrap();
    assert!(near(made.output, 131.90385) && near(made.share, 0.10192));
    assert_eq!((made.rank, steel.world_price), (5, Some(46.5)));
    assert!(near(steel.price.unwrap(), 55.0763));
    // Its railways earn 49 pounds for a unit, but each state has a market of its own for it.
    assert_eq!(good("Transportation").price, None);
    assert_eq!(good("Copper").made, None);
}

#[test]
fn a_running_war_has_its_demand_and_casualties() {
    let Some(world) = &*OBSERVED else { return };
    let wars = world.running_wars();
    let casualties: Vec<_> = wars.iter().map(|x| x.casualties).collect();
    assert_eq!(casualties, [6746, 6489, 5876, 4292, 3430, 3184]);
    let war = &wars[3];
    let (jammu, ladakh) = (country(world, "KAS"), country(world, "LAD"));
    assert_eq!(war.demand, "Return State, Kashmir");
    assert_eq!((war.initiator, war.target), (jammu, ladakh));
    assert_eq!(war.start_day, START_DAY);
    assert_eq!(war.sides, [(jammu, 1324), (ladakh, 2968)]);
}

#[test]
fn the_map_shows_each_country_and_the_band_of_its_overlord() {
    let Some(world) = &*OBSERVED else { return };
    assert_eq!(world.map_fit(), MapFit::Same);
    let neutral = GpuColor::from_rgb(9, 9, 9);
    let paint = |mode| {
        world.paint(&MapView {
            mode,
            day: world.day(),
            neutral,
            picked: Some(MapSubject::Country(country(world, "CUB"))),
            lit: None,
        })
    };
    let [spain, cuba, japan, sweden, queensland] =
        [19328, 32251, 9281, 20059, 17408].map(|x| usize::from(province(x).value()));

    let political = paint(MapMode::Political);
    assert!(political.has_band && !political.has_neutral);
    let map = political.locations.buffers();
    let at = |x: usize| [map.primary_colors()[x], map.secondary_colors()[x]];
    let yellow = GpuColor::from_rgb(212, 136, 6);
    assert_eq!(at(spain), [yellow; 2]);
    assert_eq!(at(cuba), [GpuColor::from_rgb(87, 192, 204), yellow]);
    // The save has another color for Japan than the game files.
    assert_eq!(at(japan), [GpuColor::from_rgb(45, 91, 79); 2]);
    let marks = LocationFlags::BANDED.union(LocationFlags::PICKED);
    assert!(map.state_flags()[cuba].contains(marks));
    let Some(game) = game("1.15") else { return };
    let sea = game.data.provinces().iter();
    let sea = sea.map(|x| x.kind).position(|x| x == ProvinceKind::Sea);
    assert_eq!(at(sea.unwrap()), [GpuColor::WATER; 2]);

    let literacy = paint(MapMode::Literacy);
    assert!(literacy.has_neutral && !literacy.has_band);
    let colors = literacy.locations.buffers().primary_colors();
    assert!(colors[sweden] == neutral && colors[spain] != neutral);
    // The people there have a standard of living of 1, which is below the scale.
    let living = paint(MapMode::StandardOfLiving);
    let lowest = MapMode::StandardOfLiving.scale().unwrap().colors[0];
    let colors = living.locations.buffers().primary_colors();
    assert_eq!(colors[queensland], lowest);
}

/// A strait joins Ireland to Great Britain. A lake does not join Newfoundland, although the map has
/// one lake with parts in both.
#[test]
fn the_focus_of_great_britain_is_its_home_islands() {
    let Some(world) = &*OBSERVED else { return };
    let britain = MapSubject::Country(country(world, "GBR"));
    let land = world.focus(britain);
    let states = land.iter().map(|x| world.state_on_map(*x).unwrap());
    let names: BTreeSet<_> = states.map(|x| &*world.state(x).region).collect();
    assert_eq!(
        Vec::from_iter(names).join(", "),
        "Connaught, East Anglia, Highlands, Home Counties, Lancashire, Leinster, Lowlands, \
         Midlands, Munster, Ulster, Wales, West Country, Yorkshire"
    );
}

#[test]
fn a_save_that_is_newer_than_the_game_files_keeps_the_names_that_are_sure() {
    let Some(world) = world(OBSERVER_SAVE, "1.14") else {
        return;
    };
    assert_eq!(world.map_fit(), MapFit::Numbers);
    assert_eq!(owner(&world, 32251), Some("CUB"));
    // Version 1.15 put Copper between Lead and Hardwood.
    let economy = world.economy(country(&world, "FRA"));
    let names: Vec<_> = economy.goods.iter().map(|x| &*x.name).collect();
    let lead = names.iter().position(|x| *x == "Lead").unwrap();
    let expected = ["Lead", "Good 27", "Good 28", "Engines", "Steel", "Glass"];
    assert_eq!(names[lead..lead + 6], expected);
    // Some of its kinds of buildings are new too.
    assert_eq!(economy.sectors.last().unwrap().sector, None);
}

#[test]
fn an_older_save_fits_the_new_game_files() {
    let Some(game) = game("1.15") else { return };
    let Some(world) = parse(CHILE_SAVE, |save| {
        let mut buildings = save.buildings.values();
        assert!(buildings.all(|x| game.data.sector(x.kind).is_some()));
        World::new(&save, game)
    }) else {
        return;
    };
    assert_eq!(world.map_fit(), MapFit::Regions);
    // Guyana has other numbers in 1.1.2, but the same borders inside it.
    let guyana = [35502, 35507, 35509].map(|x| owner(&world, x));
    assert_eq!(guyana, [Some("GBR"), Some("NET"), Some("FRA")]);
    // Provence has another number of provinces, so the country with the most of it has all.
    assert_eq!(owner(&world, 19077), Some("FRA"));
    // The save has no Bukovina.
    assert_eq!(owner(&world, 19714), None);

    // The only player
    let chile = country(&world, "CHL");
    assert!(world.is_played(chile) && !world.is_multiplayer());
    let opening = world.hover(world.opening_location().unwrap()).unwrap();
    assert_eq!(world.state(opening.state).name, "Santiago");

    // It has no Merchant Marine and no Copper.
    let economy = world.economy(country(&world, "GBR"));
    let made = |name| {
        let good = economy.goods.iter().find(|x| x.name == name);
        format!("{:.2}", good.unwrap().made.unwrap().output)
    };
    let outputs = ["Clippers", "Hardwood", "Glass", "Porcelain"].map(made);
    assert_eq!(outputs, ["520.65", "30.60", "230.00", "287.50"]);

    // A revolt has the tag of the country it rose in, and more people.
    let [war] = world.running_wars() else {
        panic!("expected one running war");
    };
    assert_eq!((&*war.demand, war.casualties), ("Revolution", 22517));
    // 23 June 1837, as a year has 365 days
    assert_eq!(war.start_day, START_DAY + 365 + 173);
    let sides = war.sides.iter();
    let mut sides: Vec<_> = sides.map(|(x, y)| (&*world.country(*x).name, *y)).collect();
    sides.sort_unstable();
    let expected = [
        ("East India", 0),
        ("Great Britain", 6079),
        ("Travancore", 15614),
        ("Travancore (Malabar)", 824),
    ];
    assert_eq!(sides, expected);
}

/// Without land that the game files know, a tag can be another country, as in a mod with a world of
/// its own.
#[test]
fn a_save_of_another_world_keeps_its_tags() {
    let Some(game) = game("1.15") else { return };
    let Some(world) = parse(OBSERVER_SAVE, |mut save| {
        save.states = SlotDatabase::default();
        World::new(&save, game)
    }) else {
        return;
    };
    assert_eq!(world.map_fit(), MapFit::None);
    assert!(world.map_names().is_empty());
    let cuba = world.country(country(&world, "CUB"));
    let subject = &cuba.overlord.as_ref().unwrap().subject;
    assert_eq!((&*cuba.name, &**subject), ("CUB", "Colony"));
}
