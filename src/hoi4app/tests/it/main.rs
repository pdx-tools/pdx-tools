mod utils;

use hoi4app::{EventKind, Figure, GameDate, MapMode, MapView, SearchKind, WarRow};
use hoi4save::Hoi4Date;
use hoi4save::models::{ProvinceId, StateId, SunkShip, War};
use utils::{Loaded, after_the_war, war_in_china, world_war, world_war_with};

/// Paris, which the Axis took and holds
const PARIS: u16 = 11505;
/// Karlsruhe, which the Allies took and Germany took back
const KARLSRUHE: u16 = 3529;
const LONDON: u16 = 6102;
const BERLIN: u16 = 6520;
const MOSCOW: u16 = 6379;

const VIEW: MapView = MapView {
    mode: MapMode::Factions,
    war: None,
    country: None,
    city: None,
    is_dark: false,
};
const WAR_IN_EUROPE: MapView = MapView {
    war: Some(1),
    ..VIEW
};

fn date(date: GameDate) -> (i16, u8, u8) {
    (date.year, date.month, date.day)
}

fn sides(war: &WarRow) -> [(&str, u32, Option<u32>, Option<u32>); 2] {
    let sides = war.sides.each_ref();
    sides.map(|x| (x.side.name.as_str(), x.lost, x.taken, x.held))
}

#[test]
fn a_subject_fights_beside_its_overlord() {
    let Some(save) = war_in_china() else { return };
    assert_eq!(save.summary.wars.len(), 1);
    let war = &save.summary.wars[0];
    assert_eq!(war.key, "Chinese United Front|JAP");
    // Manchukuo, which the user plays, is in no faction and has not fought.
    // Its side is on the left.
    let [japan, china] = sides(war);
    assert_eq!(japan, ("Japanese Empire", 110_215, Some(56), Some(54)));
    assert_eq!(china, ("Chinese United Front", 406_549, Some(0), Some(0)));
    let members = war.sides[0].members.iter();
    let members = members.map(|x| (save.tag(x.row), x.lost, x.enemy_lost, x.taken));
    assert!(members.eq([
        ("JAP", 108_891, 404_010, Some(55)),
        ("MEN", 1_324, 2_539, Some(1)),
        ("MAN", 0, 0, Some(0)),
    ]));
    assert_eq!(save.page("MAN").wars, [0]);
}

#[test]
fn a_world_war_adds_up_the_wars_between_countries() {
    let Some(save) = world_war() else { return };
    let [china, europe] = [0, 1].map(|x| &save.summary.wars[x]);
    let [axis, allies] = sides(europe);
    assert_eq!(axis, ("Axis", 1_175_885, Some(417), Some(369)));
    assert_eq!(allies, ("Allies", 1_459_004, Some(81), Some(75)));

    // The save names what was sunk in the last two years.
    assert_eq!(date(europe.start), (1939, 8, 31));
    assert_eq!(china.sunk_since.map(date), Some((1939, 2, 13)));
    assert_eq!(europe.sunk_since, None);
    let most = europe.sides.each_ref().map(|x| &x.members[0]);
    let sunk = most.map(|x| (save.tag(x.row), x.ships_lost, x.convoys_lost));
    assert_eq!(sunk, [("GER", 24, 291), ("ENG", 126, 400)]);

    assert_eq!(europe.cities.len(), 60);
    let city = |location: u16| {
        let mut cities = europe.cities.iter();
        let city = cities.find(|x| x.location == u32::from(location)).unwrap();
        (&*city.name, &*city.taken_by, save.tag(city.holder))
    };
    assert_eq!(city(PARIS), ("Paris", "Axis", "GER"));
    assert_eq!(city(KARLSRUHE), ("Karlsruhe", "Allies", "GER"));
}

#[test]
fn a_war_without_losses_shows_only_with_a_front() {
    let save = world_war_with(|save| {
        let wars = &mut save.countries[0].1.diplomacy.relations.wars;
        for enemy in ["MEX", "BHU"] {
            wars.push(War {
                first: "USA".parse().unwrap(),
                second: enemy.parse().unwrap(),
                first_casualties: 0,
                second_casualties: 0,
                ..wars[0].clone()
            });
        }
        // Before the war began, so it is no loss of the war
        save.ship_losses.ships.push(SunkShip {
            date: Hoi4Date::from_ymdh(1939, 3, 1, 1),
            country: "USA".parse().unwrap(),
            killer_country: "MEX".parse().ok(),
        });
    });
    let Some(save) = save else { return };
    assert_eq!(save.summary.wars.len(), 3);
    let war = &save.summary.wars[2];
    assert_eq!(war.key, "MEX|USA");
    let mut members = war.sides.iter().flat_map(|x| &x.members);
    assert!(members.all(|x| x.ships_lost == 0));
    // Bhutan is the country of the user.
    assert!(save.summary.is_at_war);
}

#[test]
fn a_country_stands_beside_its_main_enemy() {
    let Some(save) = world_war() else { return };
    let germany = save.page("GER");
    assert_eq!(germany.main_enemy.map(|x| save.tag(x)), Some("ENG"));
    // Hungary lost more men to Yugoslavia than to the United Kingdom. The
    // protectorate has not fought, so the largest army counts.
    let main = ["HUN", "RKH"].map(|x| save.page(x).main_enemy.map(|x| save.tag(x)));
    assert_eq!(main, [Some("YUG"), Some("ENG")]);
    assert_eq!(germany.wars, [1]);
    let forces = germany.forces.iter();
    let forces = forces.map(|x| (x.figure, x.own, x.enemy.unwrap(), x.rank.unwrap()));
    let expected = [
        (Figure::Divisions, 229.0, 181.0, 2),
        (Figure::Men, 2_457_920.0, 1_631_355.0, 2),
        (Figure::Planes, 4_812.0, 2_447.0, 1),
        (Figure::Ships, 91.0, 227.0, 5),
        (Figure::Civilian, 227.0, 57.0, 1),
        (Figure::Military, 228.0, 87.0, 1),
        (Figure::Dockyards, 61.0, 49.0, 1),
        (Figure::Tanks, 3_214.0, 3_104.0, 3),
        (Figure::Fighters, 3_847.0, 2_334.0, 1),
        (Figure::Artillery, 14_349.0, 5_813.0, 1),
        (Figure::Infantry, 285_379.0, 215_573.0, 2),
    ];
    assert_eq!(forces.collect::<Vec<_>>(), expected);
    assert_eq!((germany.men_missing, germany.fuel), (Some(78_680), None));
    // Six of them have two engines.
    let american = save.page("USA").forces;
    assert!((american.iter()).any(|x| x.figure == Figure::Fighters && x.own == 1_826.0));

    let greece = save.page("GRE");
    let fuel = greece.fuel.map(|x| (x.left, x.capacity));
    assert_eq!(fuel, Some((73_236.900_2, 159_000.0)));
    let lost = greece.lost_land.iter();
    let lost = lost.map(|x| (save.tag(x.row), x.places, x.factories));
    assert!(lost.eq([("ITA", 28, Some(14))]));
    // Four others only declared war.
    assert_eq!(greece.enemies.len(), 5);
    let enemies = greece.enemies.iter().take(2);
    let enemies = enemies.map(|x| (save.tag(x.row), x.lost, x.taken, x.taken_from));
    assert!(enemies.eq([
        ("GER", 79_758, Some(0), Some(19)),
        ("ITA", 71_540, Some(1), Some(12)),
    ]));
}

#[test]
fn a_country_lacks_what_all_its_lines_lack() {
    let Some(save) = world_war() else { return };
    let missing = |tag: &str| {
        let missing = save.page(tag).missing.into_iter();
        let missing = missing.map(|x| format!("{} {}", x.name, x.units));
        missing.collect::<Vec<_>>().join(", ")
    };
    // Its military lines lack 14 and its naval lines 7. They also lack a third
    // of a unit of aluminum, which is left out.
    assert_eq!(missing("POR"), "Steel 21");
    assert_eq!(missing("RKH"), "Aluminum 3, Rubber 2, Tungsten 2");
}

#[test]
fn the_largest_events_that_still_hold_are_in_order() {
    let events = |save: &Loaded| {
        let tag = |x: &u32| save.tag(*x);
        let events = save.summary.events.iter().map(|x| match &x.what {
            EventKind::War { countries, .. } => countries.map(|x| save.tag(x)).join("-"),
            EventKind::Capitulated { country } => format!("{} falls", tag(country)),
            EventKind::Joined { country, faction } => format!("{} joins {faction}", tag(country)),
        });
        events.collect::<Vec<_>>().join(", ")
    };
    let Some(save) = world_war() else { return };
    let expected = "JAP-CHI, PRC-JAP, GXC-JAP, JAP joins Co-Prosperity Sphere, \
        ITA joins Axis, ENG-GER, POL falls, BEL falls, ITA-ENG, FRA falls";
    assert_eq!(events(save), expected);

    // A country that has its first capital back keeps the date in the save.
    let free = world_war_with(|save| {
        let paris = StateId::new(16).unwrap();
        save.states.get_mut(&paris).unwrap().controller = None;
    });
    let free = events(&free.unwrap());
    assert!(!free.contains("FRA falls"), "{free}");
}

#[test]
fn a_line_adds_the_last_reports_of_a_side() {
    // Of the countries with the most reports, the last has the dates of the
    // chart. Czechoslovakia has as many, but none since April 1939.
    let save = world_war_with(|save| {
        let gone = save.countries.iter().position(|(x, _)| x.is("CZE"));
        let gone = save.countries.remove(gone.unwrap());
        save.countries.push(gone);
    });
    let Some(save) = save else { return };
    let chart = save.world.side_factories(Some(1));
    let dates: Vec<_> = chart.dates.iter().map(|x| date(*x)).collect();
    assert_eq!((dates.len(), dates[0]), (78, (1938, 3, 13)));
    assert_eq!(dates[75..], [(1941, 1, 27), (1941, 2, 10), (1941, 2, 13)]);
    let ends = chart
        .lines
        .iter()
        .map(|x| (&*x.side.name, x.values[0], x.values[77]));
    assert!(ends.eq([("Axis", 260, 648), ("Allies", 585, 764)]));

    // Vichy France is younger than the chart.
    let rows = ["CZE", "D02"].map(|x| save.country(x).row);
    let lines = save.world.country_factories(&rows).lines;
    let lines = lines.iter().map(|x| (x.side.name.as_str(), x.values.len()));
    assert!(lines.eq([("Vichy France", 19)]));
}

#[test]
fn search_finds_a_country_by_each_of_its_names() {
    let Some(save) = world_war() else { return };
    let entries = save.world.search_entries();
    let find = |name: &str| {
        let mut entries = entries.iter();
        let entry = entries.find(|x| x.names.iter().any(|x| x == name)).unwrap();
        (entry.kind, entry.name.as_str())
    };
    assert_eq!(find("Germany"), (SearchKind::Country, "German Reich"));
    assert_eq!(find("comagoosie"), (SearchKind::Country, "Bhutan"));
    let (kind, name) = find("Greater East-Asian Co-Prosperity Sphere");
    assert_eq!(kind, SearchKind::War);
    assert_eq!(name, "Chinese United Front \u{2013} Co-Prosperity Sphere");

    let cities = entries.iter().filter(|x| x.kind == SearchKind::City);
    let largest: Vec<_> = cities.take(5).collect();
    let names = largest.iter().map(|x| x.name.as_str());
    assert!(names.eq(["Tokyo", "London", "Moscow", "Berlin", "Paris"]));
    assert_eq!(largest[4].holder.map(|x| save.tag(x)), Some("GER"));
}

#[test]
fn stripes_say_who_took_land_or_who_owns_it() {
    let Some(save) = world_war() else { return };
    let mut map = save.world.map().unwrap();
    let mut colors = |view: &MapView, location: u16| {
        map.show(&save.world, view);
        let data = map.arrays().buffers();
        let colors = [data.primary_colors(), data.secondary_colors()];
        colors.map(|x| format!("#{:x}", x[usize::from(location)]))
    };
    // The colors that the save gives them
    let [axis, allies] = ["#514e4a", "#a05b6c"];

    let legend = save.world.legend(&WAR_IN_EUROPE);
    let labels = legend.iter().map(|x| x.label.as_str());
    assert!(labels.eq(["Axis", "Allies", "Taken", "Taken, then lost"]));
    assert_eq!(legend[2].colors, [axis, allies]);
    let [pale_axis, pale_allies] = [0, 1].map(|x| legend[x].colors[0].as_str());
    let mut in_war = |location| colors(&WAR_IN_EUROPE, location);
    assert_eq!(in_war(BERLIN), [pale_axis, pale_axis]);
    assert_eq!(in_war(LONDON), [pale_allies, pale_allies]);
    assert_eq!(in_war(PARIS), [axis, axis]);
    assert_eq!(in_war(KARLSRUHE), [pale_axis, allies]);
    let [outside, stripes] = in_war(MOSCOW);
    assert_eq!(outside, stripes);
    assert!(![pale_axis, pale_allies, axis, allies].contains(&outside.as_str()));

    assert_eq!(colors(&VIEW, KARLSRUHE), [axis, axis]);
    let [holder, owner] = colors(&VIEW, PARIS);
    assert!(holder == axis && owner != axis);
    let mut political = VIEW;
    political.mode = MapMode::Political;
    let expected = ["GER", "FRA"].map(|x| save.country(x).color.light.as_str());
    assert_eq!(colors(&political, PARIS), expected);
}

#[test]
fn the_front_and_the_hover_are_of_the_open_war() {
    let Some(save) = world_war() else { return };
    let world = &save.world;
    let pairs = |view| world.front(view).unwrap().enemies.len() / 2;
    assert_eq!([pairs(&VIEW), pairs(&WAR_IN_EUROPE)], [253, 225]);
    let holder = world.front(&VIEW).unwrap().holders[usize::from(LONDON)];
    assert_eq!(u32::from(holder), save.country("ENG").row + 1);

    let hover = world.hover(PARIS, &WAR_IN_EUROPE).unwrap();
    assert_eq!(hover.place, "Ile de France");
    let who = (save.tag(hover.holder), hover.owner.map(|x| save.tag(x)));
    assert_eq!(who, ("GER", Some("FRA")));
    assert_eq!(hover.side.as_deref(), Some("Axis"));
    let taken = |location| {
        let hover = world.hover(location, &WAR_IN_EUROPE).unwrap();
        (hover.taken[0].side.clone(), hover.taken[0].is_lost)
    };
    assert_eq!(taken(PARIS), ("Axis".to_owned(), false));
    assert_eq!(taken(KARLSRUHE), ("Allies".to_owned(), true));
    let moscow = world.hover(MOSCOW, &WAR_IN_EUROPE).unwrap();
    assert_eq!((moscow.owner, moscow.side), (None, None));

    let mut view = WAR_IN_EUROPE;
    view.city = Some(PARIS);
    let names = world.map_names(&view).names.into_iter().take(2);
    let names = names.map(|x| (x.text, x.is_place, x.is_quiet));
    // The country of the user comes first, also when it has no part in the war.
    let expected = [("Paris", true, false), ("Bhutan", false, true)];
    assert!(names.eq(expected.map(|(text, x, y)| (text.to_owned(), x, y))));
}

#[test]
fn a_mod_drops_only_what_it_changed() {
    let modded = world_war_with(|save| {
        save.mods = vec!["A mod".to_owned()];
        let faction = &mut save.factions[0];
        faction.name = None;
        faction.template = Some("faction_template_iron_pact_faction".to_owned());
        save.countries[0].1.cosmetic_tag = Some("GER_of_the_mod".to_owned());
        let paris = ProvinceId::new(u32::from(PARIS) + 1).unwrap();
        save.provinces.get_mut(&paris).unwrap().name = Some("Lutetia".to_owned());
        // A state of the mod, so its map is another one
        let state = save.states[&StateId::new(16).unwrap()].clone();
        save.states.insert(StateId::new(9_999).unwrap(), state);
    });
    let Some(save) = modded else { return };
    assert!(save.summary.has_map && !save.summary.is_own_map);
    let germany = save.country("GER");
    assert_eq!((&*germany.name, germany.is_named_by_key), ("GER", true));
    assert_eq!(germany.faction.as_deref(), Some("Iron Pact"));
    assert_eq!(save.country("ENG").name, "United Kingdom");

    // The number of a place can be another place, so nothing is counted in
    // provinces, and no place has a name of the game files.
    let sides = sides(&save.summary.wars[1]);
    assert_eq!(sides[0], ("Iron Pact", 1_175_885, None, None));
    // Greece lost three states and not 28 provinces.
    assert_eq!(save.page("GRE").lost_land[0].places, 3);
    assert_eq!(save.world.hover(PARIS, &VIEW).unwrap().place, "State 16");
    let entries = save.world.search_entries();
    assert!(entries.iter().all(|x| x.kind != SearchKind::City));
    let mut germany = entries.iter().filter(|x| x.name == "GER");
    assert!(germany.any(|x| x.names.iter().any(|x| x == "Germany")));
}

#[test]
fn an_older_save_has_a_map_and_its_occupied_countries_have_no_land() {
    let Some(save) = after_the_war() else { return };
    assert!(save.summary.has_map && !save.summary.is_own_map);
    assert_eq!(save.summary.own_country, None);
    let has_land = ["CRO", "LBA", "GER", "ITA"].map(|tag| save.country(tag).has_land);
    assert_eq!(has_land, [false, false, true, true]);
}

#[test]
fn a_map_that_has_nothing_to_do_with_the_save_is_left_out() {
    let shuffled = world_war_with(|save| {
        save.states.remove(&StateId::new(1).unwrap());
        for (id, state) in &mut save.states {
            state.owner = Some(save.countries[id.value() as usize % 80].0);
        }
    });
    let Some(save) = shuffled else { return };
    assert!(!save.summary.has_map);
    let war = &save.summary.wars[1];
    assert_eq!(war.sides.each_ref().map(|x| x.lost), [1_175_885, 1_459_004]);
    assert!(war.cities.is_empty());
}
