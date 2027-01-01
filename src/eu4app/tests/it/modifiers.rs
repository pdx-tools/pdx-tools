use crate::{parse, workspace};
use eu4app::{
    Assume, Certainty, CountryStat, EdictChange, Eu4Workspace, InstitutionCost, StatAdjustment,
    StatBreakdown, StatLineKind,
};
use eu4game::modifiers::{ConditionNode, MODIFIER_VALUE_SCALE, ModifierRole, ModifierSourceKind};
use eu4game::shared::Eu4SaveOutput;
use eu4save::models::{
    ActiveWar, Ancestor, CustomNationalIdea, DiplomacyDependency, Eu4Save, Faction, GameState,
    Modifier, Papacy, Parliament, Relation, Revolution, StateEdict, TradeLeague, WarHistory,
};
use eu4save::{CountryTag, Eu4Date, ProvinceId};
use std::collections::{BTreeSet, HashMap};
use std::sync::LazyLock;

fn edited(save: &str, edit: impl FnOnce(&mut GameState)) -> Eu4Workspace<'static> {
    edited_save(save, |save| edit(&mut save.game))
}

/// Lippe.eu4, which most tests here edit, parsed once
static LIPPE: LazyLock<Eu4SaveOutput> = LazyLock::new(|| parse("Lippe.eu4"));

fn edited_save(save: &str, edit: impl FnOnce(&mut Eu4Save)) -> Eu4Workspace<'static> {
    let (mut save, encoding) = match save {
        "Lippe.eu4" => (LIPPE.save.clone(), LIPPE.encoding),
        _ => {
            let out = parse(save);
            (out.save, out.encoding)
        }
    };
    edit(&mut save);
    Eu4Workspace::embedded(save, encoding)
}

fn breakdown(ws: &Eu4Workspace, id: u16) -> StatBreakdown {
    adjusted_breakdown(ws, id, 0.0, None)
}

fn adjusted_breakdown(
    ws: &Eu4Workspace,
    id: u16,
    country_adjustment: f64,
    adjustment: Option<f64>,
) -> StatBreakdown {
    let resolver = ws.modifiers();
    resolver
        .development_cost_breakdown(ProvinceId::new(id), country_adjustment, adjustment)
        .unwrap()
}

fn lines(breakdown: &StatBreakdown, group: usize) -> Vec<(&str, f64)> {
    let lines = breakdown.groups[group].lines.iter();
    lines.map(|x| (x.name.as_str(), x.value)).collect()
}

/// What countries paid for the only province they developed until a later
/// save of the same playthrough: a month later in 1.29, and four years later
/// in 1.30
#[test]
fn development_costs_are_what_countries_paid() {
    let paid = [
        ("ita2.eu4", 446, 58.0),
        ("tartartar.eu4", 4715, 51.0),
        ("tartartar.eu4", 2955, 45.0),
        ("tartartar.eu4", 416, 67.0),
        // A vassal, for half more
        ("tartartar.eu4", 199, 86.0),
    ];
    for (save, id, paid) in paid {
        let ws = workspace(save);
        assert_eq!(breakdown(&ws, id).total, paid, "{save} {id}");
    }
}

/// Provinces whose lines come from as many kinds of sources as possible
#[test]
fn sources_of_development_cost() {
    // The capital of a country with 863 development, and a province with
    // devastation 18.6, of the 20% at 100. The slums of Cairo have the
    // `development_cost` of countries, which the game applies to the province.
    let ws = edited("Lippe.eu4", |game| {
        let capital = game.provinces.get_mut(&ProvinceId::new(4775)).unwrap();
        capital.modifiers.push(Modifier {
            modifier: String::from("cairo_slums"),
            date: None,
        });
    });
    let capital = breakdown(&ws, 4775);
    assert_eq!(
        lines(&capital, 1),
        [
            ("Development", 1.35),
            ("Capital city", -0.431),
            ("Renovation of the Slums of Cairo", -0.15),
            ("Woods", 0.15),
            ("Burghers", -0.1),
            ("Cloth", -0.1),
            ("Golden Era", -0.1),
            ("Growth of Capital", -0.1),
            ("Renaissance", -0.05),
            ("Innovativeness", -0.029),
        ]
    );
    assert_eq!((capital.total, capital.range), (72.0, None));
    let kildare = breakdown(&ws, 4120);
    assert!(lines(&kildare, 1).contains(&("Devastation", 0.037)));
    // A quarter and a half of the mood of estates with little influence
    for (id, value) in [(102, 0.025), (1024, 0.05)] {
        assert!(lines(&breakdown(&ws, id), 1).contains(&("Burghers", value)));
    }

    let ws = workspace("kongo2.eu4");
    // A capital with a monument and its area, before 1.34, when the adm
    // technology gave development efficiency
    let hanseong = breakdown(&ws, 735);
    assert_eq!(lines(&hanseong, 0), [("ADM technology 17", -0.1)]);
    assert_eq!(
        lines(&hanseong, 1),
        [
            ("Development", 2.28),
            ("Capital city", -0.226),
            ("Economic Ideas", -0.2),
            ("Rainy Season Bring Fertility", -0.2),
            ("University", -0.2),
            ("Inwards Perfection", -0.102),
            ("Gyeongbok Palace", -0.1),
            ("High Harmony", -0.1),
            ("World Port", -0.1),
            ("Burghers", 0.075),
            ("Farmlands", -0.05),
            ("Gyeongbok Palace", -0.05),
            ("Renaissance", -0.05),
            ("Innovativeness", -0.002),
        ]
    );
    let has = |ws: &Eu4Workspace, id, line| lines(&breakdown(ws, id), 1).contains(&line);
    // Another province of the monument's area
    assert!(has(&ws, 4230, ("Gyeongbok Palace", -0.05)));
    // Its state gets the state's modifiers of its World Port, not its own
    assert!(has(&ws, 4230, ("World Port", -0.1)));
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    let ports = |id, key| {
        let province = resolver.province_modifiers(ProvinceId::from(id)).unwrap();
        let rows = province.breakdown(catalog.key(key).unwrap());
        rows.filter(|x| catalog.row_by_id(x.row).name() == "world_port")
            .map(|x| x.certainty)
            .collect::<Vec<_>>()
    };
    let key = "province_trade_power_value";
    assert_eq!(ports(735, key), [Certainty::Certain]);
    assert_eq!(ports(4230, key), []);
    assert_eq!(ports(735, "navy_tradition_decay"), [Certainty::Certain]);
    // An edict, and an issue that the parliament passed
    assert!(has(&ws, 4107, ("Encourage Development", -0.1)));
    assert!(has(&ws, 75, ("Land Reform", -0.1)));

    let ws = workspace("Anizah.eu4");
    assert!(has(&ws, 2024, ("District", -0.15)));
    // Full and 75%, as an estate's influence has its own modifiers that are
    // active, and those that have not run out
    assert!(has(&ws, 104, ("Burghers", -0.1)));
    assert!(has(&ws, 1096, ("Burghers", -0.075)));
    assert_eq!(lines(&breakdown(&ws, 2632), 0), [("Jesuits", -0.05)]);
    // Only the modifiers of a monument's current tier
    let resolver = ws.modifiers();
    let owner = resolver.country_modifiers("ADE".parse().unwrap()).unwrap();
    let rows = owner.contributions().iter();
    let mut tiers: Vec<_> = rows
        .map(|x| resolver.catalog().row_by_id(x.row))
        .filter(|row| row.name() == "kaaba")
        .map(|row| row.part())
        .collect();
    tiers.dedup();
    assert_eq!(tiers, [3]);
    // Only in provinces of the primary culture: Oxford, not the Pale
    let reform = ("Strengthened Parliament", -0.1);
    assert!(has(&ws, 237, reform) && !has(&ws, 373, reform));
}

/// The centers of trade of a level cost the same on a coast and inland, but
/// have other names and modifiers
#[test]
fn centers_of_trade_by_port() {
    // Herat, Kyoto, which is inland on an island, and the ports of London
    // and Lisbon, whose terrains are not coastal
    let centers = [
        (446, 2, ("Market Town", -0.05)),
        (1020, 3, ("World Trade Center", -0.1)),
        (236, 2, ("Entrepot", -0.05)),
        (227, 3, ("World Port", -0.1)),
    ];
    let ws = edited("Lippe.eu4", |game| {
        for (id, level, _) in centers {
            let province = game.provinces.get_mut(&ProvinceId::from(id)).unwrap();
            province.center_of_trade = level;
            province.buildings.clear();
        }
    });
    for (id, _, line) in centers {
        let cost = breakdown(&ws, id);
        let mut shown = lines(&cost, 1);
        shown.retain(|(name, _)| centers.iter().any(|(_, _, x)| x.0 == *name));
        assert_eq!(shown, [line], "{id}");
    }

    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    for (id, key, name) in [
        (1020, "local_manpower_modifier", "world_trade_center"),
        (227, "navy_tradition_decay", "world_port"),
    ] {
        let province = resolver.province_modifiers(ProvinceId::from(id)).unwrap();
        let mut sources = province.breakdown(catalog.key(key).unwrap());
        assert!(
            sources.any(|x| catalog.row_by_id(x.row).name() == name),
            "{name}"
        );
    }
}

/// Whether a center of trade is a port is only unknown in the random part of
/// the world
#[test]
fn ports_of_a_random_new_world() {
    let ws = edited_save("Lippe.eu4", |save| {
        save.meta.is_random_new_world = true;
        for id in [852, 227] {
            let provinces = &mut save.game.provinces;
            let province = provinces.get_mut(&ProvinceId::from(id)).unwrap();
            province.center_of_trade = 2;
        }
    });
    let centers = |id| {
        let cost = breakdown(&ws, id);
        let lines = cost.groups.into_iter().flat_map(|x| x.lines);
        lines
            .filter(|x| ["Entrepot", "Market Town"].contains(&x.name.as_str()))
            .map(|x| (x.name, x.uncertain))
            .collect::<Vec<_>>()
    };
    // Mexico and Lisbon
    let [entrepot, market_town] = ["Entrepot", "Market Town"].map(String::from);
    assert_eq!(
        centers(852),
        [(entrepot.clone(), true), (market_town, true)]
    );
    assert_eq!(centers(227), [(entrepot, false)]);
}

#[test]
fn lines_say_what_they_are_from_and_when_they_end() {
    let noted = |ws: &Eu4Workspace, id| {
        let lines = breakdown(ws, id).groups.into_iter().flat_map(|x| x.lines);
        lines
            .filter(|x| x.kind.is_some() || x.until.is_some())
            .map(|x| (x.name, x.kind, x.until))
            .collect::<Vec<_>>()
    };
    let line = |name: &str, kind, until: Option<&str>| {
        let until = until.map(|x| Eu4Date::parse(x).unwrap());
        (name.to_string(), kind, until)
    };
    let ws = edited("Lippe.eu4", |_| {});
    // The modifier of a country, and those of a province and a golden era
    let ghazzah = [
        line("Maliki Scholars", None, Some("1479.11.7")),
        line("Diwan al-Khass", Some(StatLineKind::Reform), None),
    ];
    assert_eq!(noted(&ws, 364), ghazzah);
    let capital = [
        line("Cloth", Some(StatLineKind::TradeGood), None),
        line("Golden Era", None, Some("1514.1.1")),
        line("Growth of Capital", None, Some("1484.12.1")),
        line("Renaissance", Some(StatLineKind::Institution), None),
    ];
    assert_eq!(noted(&ws, 4775), capital);

    // Not the ambition of its "Infrastructure Ideas"
    let genoa = [
        line("The Grand Council", Some(StatLineKind::Idea), None),
        line("Cloth", Some(StatLineKind::TradeGood), None),
        line("Renaissance", Some(StatLineKind::Institution), None),
    ];
    assert_eq!(noted(&ws, 4719), genoa);

    // The date of a modifier that does not end
    let ws = edited("Lippe.eu4", |game| {
        let province = game.provinces.get_mut(&ProvinceId::from(4775)).unwrap();
        province.modifiers[0].date = Some(Eu4Date::parse("-1.1.1").unwrap());
    });
    let capital = noted(&ws, 4775);
    assert!(!capital.iter().any(|x| x.0 == "Growth of Capital"));
}

/// A desert of 25 development whose infrastructure was expanded once, for
/// 22 levels of 3% and -15%
#[test]
fn cost_at_another_development() {
    let ws = workspace("Anizah.eu4");
    let resolver = ws.modifiers();
    let cost = resolver.development_cost(ProvinceId::from(2335)).unwrap();
    assert_eq!(cost.cost(), 53);
    assert_eq!(cost.cost_at(25, 1, Assume::Certain), 53);
    // 33 levels and -30%: 45 * (1.188 + 0.33 - 0.15)
    assert_eq!(cost.cost_at(30, 2, Assume::Certain), 61);
}

/// What the fixtures do not have, in a save on very hard difficulty
#[test]
fn countries_of_players() {
    let unlocked = [("FRA", 0), ("POL", 3), ("CAS", 20), ("MLC", 21)];
    let ws = edited("Lippe.eu4", |game| {
        let mut religions = game.religions.iter();
        let mahayana = religions.position(|x| x.0 == "mahayana").unwrap();
        for (tag, country) in &mut game.countries {
            country.human = matches!(tag.as_str(), "FRA" | "MLC");
            if let Some((_, ideas)) = unlocked.iter().find(|(x, _)| tag.as_str() == *x) {
                country.active_idea_groups = vec![("any_ideas".to_string(), *ideas)];
                // Merchants as the seven ideas, colonists as the traditions,
                // and development cost as the ambition
                let ideas = [[43; 7].as_slice(), &[44; 2], &[306]].concat();
                let idea = |index| CustomNationalIdea { level: 1, index };
                country.custom_national_ideas = ideas.into_iter().map(idea).collect();
            }
            match tag.as_str() {
                "LPP" => country.raw_development = 1863.0,
                // 20.1% off, which is less in floating point
                "FRA" => country.raw_development = 402.0,
                "MOS" => {
                    country.religion = Some("orthodox".to_string());
                    country.current_icon = Some(1);
                    country.institutions = vec![1, 0, 0, 0, 1, 0, 0, 0];
                }
                "JAP" => {
                    country.religion = Some("shinto".to_string());
                    country.isolationism = 4;
                    country.traded_bonus = vec![0, 24];
                    country.harmonized_religions = vec![mahayana as u16];
                }
                _ => {}
            }
        }
    });
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();

    let keys = ["merchants", "colonists", "development_cost_modifier"];
    let keys = keys.map(|x| catalog.key(x).unwrap());
    let custom = unlocked.map(|(tag, _)| {
        let modifiers = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        keys.map(|key| {
            let rows = modifiers.contributions().of(key).iter();
            rows.filter(|x| {
                let row = catalog.row_by_id(x.row);
                row.kind() == ModifierSourceKind::CustomIdea
            })
            .count()
        })
    });
    assert_eq!(custom, [[0, 2, 0], [1, 2, 0], [6, 2, 0], [7, 2, 1]]);

    // What the save refers to by a number
    let numbered = |tag: &str| {
        let modifiers = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        let rows = modifiers.contributions().iter();
        rows.map(|x| catalog.row_by_id(x.row))
            .filter(|row| {
                use ModifierSourceKind as Kind;
                [
                    Kind::HarmonizedReligion,
                    Kind::Institution,
                    Kind::Isolationism,
                    Kind::OrthodoxIcon,
                    Kind::TradeGood,
                ]
                .contains(&row.kind())
            })
            .map(|row| row.name())
            .collect::<BTreeSet<_>>()
    };
    assert_eq!(
        numbered("MOS"),
        BTreeSet::from(["feudalism", "global_trade", "icon_eleusa"])
    );
    assert_eq!(
        numbered("JAP"),
        BTreeSet::from(["closed_doors_isolation", "mahayana", "tropical_wood"])
    );

    // Subjects of players do not get the bonuses to the AI, and tributaries
    // may. Those of the AI do.
    let bonus = |id| {
        let cost = breakdown(&ws, id);
        let mut lines = cost.groups.into_iter().flat_map(|x| x.lines);
        lines
            .find(|x| x.name == "AI (Very Hard)")
            .map(|x| x.uncertain)
    };
    assert_eq!(bonus(4387), None);
    assert_eq!(bonus(4810), Some(true));
    assert_eq!(bonus(279), Some(false));

    // 5% off for each 100 development, at most half
    for (id, discount) in [(183, -0.201), (4775, -0.5)] {
        let capital = breakdown(&ws, id);
        assert!(lines(&capital, 1).contains(&("Capital city", discount)));
    }
}

/// What the types of subjects give, of which some is on conditions about the
/// subject
#[test]
fn subjects_and_overlords() {
    let ws = edited("Lippe.eu4", |game| {
        for (tag, country) in &mut game.countries {
            match tag.as_str() {
                "DAN" | "SWE" => country.num_of_cities = 10,
                "NOR" => country.num_of_cities = 9,
                _ => {}
            }
        }
        for dependency in &mut game.diplomacy.dependencies {
            if dependency.first.as_str() == "DAN" {
                dependency.subject_type = "crown_colony".to_string();
            }
        }
        game.active_wars = vec![war(&["DAN"], &["PAP"])];
    });
    let resolver = ws.modifiers();
    let from_subjects = |tag: &str, key| {
        let country = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        let key = resolver.catalog().key(key).unwrap();
        let rows = country.contributions().of(key).iter();
        rows.map(|x| (resolver.catalog().row_by_id(x.row), x))
            .filter(|(row, _)| row.kind() == ModifierSourceKind::SubjectType)
            .map(|(row, x)| (row.subject().unwrap(), x.value, x.certainty))
            .collect::<Vec<_>>()
    };
    // Only the larger of two colonies gives a merchant
    assert_eq!(
        from_subjects("DAN", "merchants"),
        [("crown_colony_overlord", 10_000, Certainty::Certain)]
    );
    for colony in ["SWE", "NOR"] {
        assert_eq!(
            from_subjects(colony, "global_colonial_growth"),
            [("crown_colony_subject", 100_000, Certainty::Certain)]
        );
        assert_eq!(from_subjects(colony, "merchants"), []);
    }
    // Denmark's own modifiers are judged on Denmark, which is at war with the
    // Papal States
    let denmark = resolver.country_modifiers("DAN".parse().unwrap()).unwrap();
    let mut rows = denmark.contributions().iter();
    assert!(rows.any(|x| {
        resolver.catalog().row_by_id(x.row).name() == "italian_wars_triggered_modifier"
    }));
    // A march with less than a quarter of the development of its overlord
    assert_eq!(
        from_subjects("MOL", "land_forcelimit"),
        [("subject_nation", -30_000, Certainty::Certain)]
    );
    assert_eq!(
        from_subjects("MOL", "defensiveness"),
        [("march_bonus", 2000, Certainty::Certain)]
    );
    assert_eq!(
        from_subjects("HUN", "land_forcelimit"),
        [("march_subject", 10_000, Certainty::Certain)]
    );
}

/// The bonuses of the Mughal reform for the culture groups that a country has
/// assimilated and still owns provinces of
#[test]
fn assimilated_culture_groups() {
    let bonuses = |ws: &Eu4Workspace, tag: &str| {
        let resolver = ws.modifiers();
        let country = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        let contributions = country.contributions().iter();
        contributions
            .map(|x| (resolver.catalog().row_by_id(x.row), x.certainty))
            .filter(|(row, _)| row.role() == ModifierRole::Assimilation)
            .map(|(row, certainty)| (row.subject().unwrap().to_string(), certainty))
            .collect::<Vec<_>>()
    };
    // The Khmer are of the 51st culture group of 1.37
    let ws = edited("Lippe.eu4", |game| {
        for (tag, country) in &mut game.countries {
            country.assimilated_culture_groups = match tag.as_str() {
                "LPP" => vec![50, 51, 52],
                "FRA" => vec![50, 52],
                "CAS" => vec![51],
                _ => continue,
            };
            let government = country.government.as_mut().unwrap();
            let reforms = &mut government.reform_stack.reforms;
            reforms.push("mughal_government".to_string());
        }
        for id in [4775, 183] {
            let province = game.provinces.get_mut(&ProvinceId::from(id)).unwrap();
            province.culture = Some("khmer".to_string());
        }
    });
    let khmer = ("southeastasian_group".to_string(), Certainty::Certain);
    assert_eq!(bonuses(&ws, "LPP"), [khmer]);
    assert_eq!(bonuses(&ws, "FRA"), []);
    assert_eq!(bonuses(&ws, "CAS"), []);

    // Saves of 1.30 do not list the groups
    let ws = workspace("sis.eu4");
    let (certain, uncertain): (Vec<_>, Vec<_>) = bonuses(&ws, "MUG")
        .into_iter()
        .partition(|(_, certainty)| *certainty == Certainty::Certain);
    let names = |x: Vec<(String, _)>| x.into_iter().map(|(name, _)| name).collect::<Vec<_>>();
    // All of their provinces, and some of them
    assert_eq!(
        names(certain),
        ["hindusthani", "central_indic", "western_aryan"]
    );
    assert_eq!(
        names(uncertain),
        ["iranian", "burman", "dravidian", "eastern_aryan"]
    );
}

fn war(attackers: &[&str], defenders: &[&str]) -> ActiveWar {
    let tags = |x: &[&str]| x.iter().map(|x| x.parse().unwrap()).collect();
    ActiveWar {
        name: String::new(),
        history: WarHistory::default(),
        participants: Vec::new(),
        attackers: tags(attackers),
        defenders: tags(defenders),
        original_attacker: CountryTag::NONE,
        original_defender: CountryTag::NONE,
        outcome: None,
    }
}

/// The Ahmudan system gives a modifier to both sides of a war
#[test]
fn countries_at_war() {
    let ws = edited("Lippe.eu4", |game| {
        game.active_wars = vec![
            war(&["POL"], &["TUR"]),
            war(&["SWE"], &[]),
            war(&[], &["DAN"]),
        ];
        for (tag, country) in &mut game.countries {
            if matches!(tag.as_str(), "POL" | "TUR" | "SWE" | "DAN") {
                let government = country.government.as_mut().unwrap();
                let reforms = &mut government.reform_stack.reforms;
                reforms.push("ahmudan_system_reform".to_string());
            }
        }
    });
    let resolver = ws.modifiers();
    let sources = ["ahmudan_system_attacker", "peace", "war"];
    for (tag, expected) in [
        ("POL", ["ahmudan_system_attacker", "war"].as_slice()),
        ("TUR", &["ahmudan_system_attacker", "war"]),
        // Every enemy left the war
        ("SWE", &["peace"]),
        ("DAN", &["peace"]),
    ] {
        let country = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        let rows = country.contributions().iter();
        let rows = rows.filter(|x| x.certainty == Certainty::Certain);
        let names = rows.map(|x| resolver.catalog().row_by_id(x.row).name());
        let names: BTreeSet<_> = names.filter(|x| sources.contains(x)).collect();
        assert!(names.iter().eq(expected), "{tag}: {names:?}");
    }
}

/// Every country here grants the same privilege and has the same reform, and
/// the Ottomans are the target of the crusade.
#[test]
fn land_morale_in_wars_and_truces() {
    const ZEALOTRY: &str = "estate_church_for_the_faith";
    const CRUSADER: &str = "crusader";
    const AHMUDAN: &str = "ahmudan_system_defender";
    let cases: [(&str, &[(&str, i32)]); 13] = [
        // Does not control its capital
        ("POL", &[(CRUSADER, 1000), (ZEALOTRY, 500)]),
        // Does not pay for all of the army
        ("LIT", &[(ZEALOTRY, 500)]),
        // Controls no province
        ("NOR", &[(ZEALOTRY, 500)]),
        // The first of the defenders, and one who joined
        ("CAS", &[(AHMUDAN, 750), (ZEALOTRY, 500)]),
        ("ARA", &[(AHMUDAN, 750), (ZEALOTRY, 500)]),
        // A war with their own religion, and with an annexed country
        ("SWE", &[(ZEALOTRY, -500)]),
        ("DAN", &[(AHMUDAN, 750), (ZEALOTRY, -500)]),
        ("PRO", &[(ZEALOTRY, -500)]),
        // A truce with the Ottomans that only one side lists, and with their
        // own religion
        ("BOH", &[]),
        ("POR", &[]),
        ("SAX", &[(ZEALOTRY, -500)]),
        // In a war that every attacker left, and with a reform against the
        // penalty
        ("FRA", &[(ZEALOTRY, -500)]),
        ("HAB", &[]),
    ];

    let tag = |x: &str| x.parse::<CountryTag>().unwrap();
    let ws = edited("Lippe.eu4", |game| {
        let date = Eu4Date::from_ymd(1477, 1, 1);
        game.active_wars = vec![
            war(&["POL", "LIT", "NOR"], &["TUR"]),
            war(&["GRA"], &["CAS", "ARA"]),
            war(&["SWE"], &["DAN"]),
            war(&["PRO"], &["MOR"]),
            war(&[], &["FRA"]),
        ];
        // Mods have papacies of other religions
        for (religion, data) in &mut game.religion_instance_data {
            let target = if religion == "catholic" { "TUR" } else { "FRA" };
            data.papacy = Some(Papacy {
                controller: CountryTag::NONE,
                crusade_target: Some(tag(target)),
                golden_bull: None,
            });
        }
        for province in game.provinces.values_mut() {
            if province.controller == Some(tag("NOR")) {
                province.controller = Some(tag("TUR"));
            }
        }
        for (country_tag, country) in &mut game.countries {
            let truces_with: &[&str] = match country_tag.as_str() {
                "BOH" => &["TUR"],
                "TUR" => &["POR"],
                "SAX" => &["DAN"],
                "DAN" => &["SAX"],
                _ => &[],
            };
            let truces = truces_with.iter();
            country.active_relations = truces.map(|x| (tag(x), Relation { truce: true })).collect();
            if country_tag.as_str() == "MOR" {
                country.num_of_cities = 0;
            }
            if !cases.iter().any(|(x, _)| *x == country_tag.as_str()) {
                continue;
            }
            assert_eq!(country.religion.as_deref(), Some("catholic"));
            if country_tag.as_str() == "POL" {
                let capital = game.provinces.get_mut(&country.capital);
                capital.unwrap().controller = Some(tag("TUR"));
            }
            let privilege = (ZEALOTRY.to_string(), date);
            country.estates[0].granted_privileges.push(privilege);
            country.land_maintenance = if *country_tag == tag("LIT") {
                0.95
            } else {
                1.0
            };
            let reforms = &mut country.government.as_mut().unwrap().reform_stack.reforms;
            reforms.push("ahmudan_system_reform".to_string());
            if *country_tag == tag("HAB") {
                reforms.push("balanced_mission_reform".to_string());
            }
        }
    });
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    let land_morale = catalog.key("land_morale").unwrap();
    for (country, expected) in cases {
        let modifiers = resolver.country_modifiers(tag(country)).unwrap();
        let lines = modifiers.contributions().of(land_morale).iter();
        let mut lines: Vec<_> = lines
            .map(|x| (catalog.row_by_id(x.row).name(), x.value, x.certainty))
            .filter(|(name, _, _)| [ZEALOTRY, CRUSADER, AHMUDAN].contains(name))
            .collect();
        lines.sort();
        let expected = expected
            .iter()
            .map(|&(name, x)| (name, x, Certainty::Certain));
        assert_eq!(lines, expected.collect::<Vec<_>>(), "{country}");
    }
}

/// Regiments at full maintenance recover to the land morale of their country
#[test]
fn land_morale_is_what_regiments_recover_to() {
    let ws = edited("Lippe.eu4", |_| {});
    let resolver = ws.modifiers();
    for (country, morale) in [("HUN", 3.6), ("MOL", 3.414), ("TUR", 4.395)] {
        let tag = country.parse::<CountryTag>().unwrap();
        let land_morale = resolver.country_stat_breakdown(tag, CountryStat::LandMorale);
        let land_morale = land_morale.unwrap();
        assert!((land_morale.total - morale).abs() < 0.001, "{country}");
        let regiments = ws.query().save_country(&tag).unwrap().country.armies.iter();
        let regiments = regiments.flat_map(|x| &x.regiments);
        let max = regiments.map(|x| f64::from(x.morale)).fold(0.0, f64::max);
        assert!((max - morale).abs() < 0.001, "{country}");
    }
}

/// Military tactics is half, and what each level of military technology up to
/// the country's gives (levels 4, 6, and 7 of the game's table, as one line),
/// times discipline. Discipline and combat ability are percentages, as the
/// game shows them.
#[test]
fn military_tactics_is_technology_times_discipline() {
    let ws = edited("Lippe.eu4", |_| {});
    let tag = "LPP".parse::<CountryTag>().unwrap();
    let resolver = ws.modifiers();
    let stat = |stat| resolver.country_stat_breakdown(tag, stat).unwrap();
    let tactics = stat(CountryStat::MilitaryTactics);
    let technology = tactics.groups[0].lines.iter();
    let technology = technology.map(|x| (x.name.as_str(), x.value));
    assert_eq!(technology.collect::<Vec<_>>(), [("MIL technology 7", 0.75)]);
    assert_eq!(tactics.groups[1].factor, Some(1.1));
    assert!((tactics.total - 1.375).abs() < 1e-9);

    let discipline = stat(CountryStat::Discipline);
    assert_eq!(discipline.base.map(|x| x.value), Some(100.0));
    assert!((discipline.total - 110.0).abs() < 1e-9);
    let infantry = stat(CountryStat::InfantryCombatAbility);
    assert_eq!(infantry.groups[0].lines[0].value, 0.1);
    assert!((infantry.total - 10.0).abs() < 1e-9);
}

/// Sources of discipline and morale that the game gives by its own rules or
/// by what a save records of them
#[test]
fn discipline_and_morale_by_the_rules_of_the_game() {
    // The rows of each country: the row's name, its key, and its value
    type Rows = &'static [(&'static str, &'static str, i32)];
    let cases: [(&str, Rows); 28] = [
        // Only the faction in power, in full
        ("POL", &[]),
        ("LIT", &[("mr_aristocrats", "land_morale", 500)]),
        // The reforms passed of the country's religion
        ("SWE", &[("nahuatl_reform_3", "discipline", 500)]),
        ("DAN", &[]),
        // Karma, of a religion that has it
        ("CAS", &[("karma_just_right", "discipline", 500)]),
        ("ARA", &[("karma_too_low", "discipline", 250)]),
        ("NOR", &[]),
        // Horde unity, of a horde, from -5% at none to 5% at full
        ("BOH", &[("horde_unity", "discipline", 500)]),
        ("SAX", &[("horde_unity", "discipline", -250)]),
        ("HAB", &[]),
        ("FRA", &[("revolution_target", "land_morale", 1000)]),
        // The ancestor of a religion that has them
        ("POR", &[("ancestor_strict_personality", "discipline", 500)]),
        ("PRO", &[]),
        ("BRA", &[]),
        // Bankruptcy, for five years
        ("ENG", &[("bankruptcy", "land_morale", -5000)]),
        ("SCO", &[]),
        ("BUR", &[("invasion_nation", "discipline", 2500)]),
        // Revolutionary zeal, of a revolutionary government
        ("VEN", &[("revolutionary_zeal", "discipline", 250)]),
        ("TUS", &[]),
        // The side of the states general in power
        ("MLO", &[("feuillant_reform", "land_morale", 1000)]),
        ("GEN", &[]),
        // The blessings of Coptic and Zoroastrian countries
        ("MAM", &[("will_of_the_martyrs", "discipline", 250)]),
        // The issue a parliament last passed, which saves since 1.36 keep
        // apart from the country's modifiers, and once if it is among them
        ("NAP", &[("landsknechte_act", "discipline", 500)]),
        ("SIE", &[("landsknechte_act", "discipline", 500)]),
        // Absolutism of 140 counts as 100, or as 130 with an age ability that
        // raises the maximum
        ("MOS", &[("absolutism", "discipline", 500)]),
        ("HUN", &[("absolutism", "discipline", 650)]),
        // The leader of a federation, and a member
        ("LEN", &[("federation_leader", "land_morale", 1000)]),
        ("WAM", &[]),
    ];
    let tag = |x: &str| x.parse::<CountryTag>().unwrap();
    let ws = edited_save("Lippe.eu4", |save| {
        let date = save.meta.date;
        let game = &mut save.game;
        game.revolution = Some(Revolution {
            target: Some(tag("FRA")),
        });
        for (country_tag, country) in &mut game.countries {
            let faction = |kind: &str, influence| Faction {
                kind: kind.to_string(),
                influence,
            };
            let reforms = |flags: &[u8]| vec![("nahuatl_reforms".to_string(), flags.to_vec())];
            let ancestor = || Ancestor {
                name: String::new(),
                personality: Some("ancestor_strict_personality".to_string()),
            };
            match country_tag.as_str() {
                "POL" => {
                    country.factions =
                        vec![faction("mr_aristocrats", 40.0), faction("mr_traders", 60.0)]
                }
                "LIT" => {
                    country.factions =
                        vec![faction("mr_aristocrats", 60.0), faction("mr_traders", 40.0)]
                }
                "SWE" => {
                    country.religion = Some("nahuatl".to_string());
                    country.active_religious_reform = reforms(&[1, 0, 1, 0, 0]);
                }
                "DAN" => country.active_religious_reform = reforms(&[1, 1, 1, 1, 1]),
                "CAS" | "NOR" => {
                    let religion = if country_tag.as_str() == "CAS" {
                        "vajrayana"
                    } else {
                        "catholic"
                    };
                    country.religion = Some(religion.to_string());
                    country.karma = 0.0;
                }
                "ARA" => {
                    country.religion = Some("mahayana".to_string());
                    country.karma = -50.0;
                }
                "BOH" | "SAX" | "HAB" => {
                    country.horde_unity = if country_tag.as_str() == "SAX" {
                        25.0
                    } else {
                        100.0
                    };
                    if country_tag.as_str() != "HAB" {
                        let government = country.government.as_mut().unwrap();
                        let reforms = &mut government.reform_stack.reforms;
                        reforms.push("steppe_horde".to_string());
                    }
                }
                "POR" | "PRO" => {
                    if country_tag.as_str() == "POR" {
                        country.religion = Some("totemism".to_string());
                    }
                    country.ancestors = vec![ancestor()];
                }
                "ENG" => country.last_bankrupt = Some(date.add_days(-365)),
                "SCO" => country.last_bankrupt = Some(date.add_days(-6 * 365)),
                "BUR" => country.invasion_nation = true,
                "VEN" | "TUS" => {
                    country.revolutionary_zeal = 50.0;
                    if country_tag.as_str() == "VEN" {
                        let government = country.government.as_mut().unwrap();
                        let reforms = &mut government.reform_stack.reforms;
                        reforms.push("revolutionary_republic_reform".to_string());
                    }
                }
                "MLO" | "GEN" => {
                    let lean = if country_tag.as_str() == "MLO" {
                        -0.5
                    } else {
                        0.5
                    };
                    country.statists_vs_monarchists = lean;
                    let government = country.government.as_mut().unwrap();
                    let reforms = &mut government.reform_stack.reforms;
                    reforms.push("feuillant_reform".to_string());
                }
                "MOS" | "HUN" => {
                    country.absolutism = 140.0;
                    if country_tag.as_str() == "HUN" {
                        country.active_age_abilities = vec!["ab_french_absolutism".to_string()];
                    }
                }
                "MAM" => country.blessings = vec!["will_of_the_martyrs".to_string()],
                "NAP" | "SIE" => {
                    let issue = "landsknechte_act".to_string();
                    if country_tag.as_str() == "SIE" {
                        country.modifiers.push(Modifier {
                            modifier: issue.clone(),
                            date: Some(date.add_days(365)),
                        });
                    }
                    country.parliament = Some(Parliament {
                        active_parliament_issue: None,
                        enacted_parliament_issue: Some(issue),
                    });
                }
                _ => {}
            }
        }
    });
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    let keys = ["discipline", "land_morale"].map(|x| catalog.key(x).unwrap());
    let names: Vec<&str> = cases
        .iter()
        .flat_map(|(_, x)| x.iter().map(|(name, _, _)| *name))
        .chain(["mr_traders", "nahuatl_reform_1", "karma_too_high"])
        .collect();
    for (country, expected) in cases {
        let modifiers = resolver.country_modifiers(tag(country)).unwrap();
        let contributions = keys
            .iter()
            .flat_map(|&key| modifiers.contributions().of(key));
        let mut lines: Vec<_> = contributions
            .map(|x| {
                (
                    catalog.row_by_id(x.row).name(),
                    catalog.key_name(x.key),
                    x.value,
                    x.certainty,
                )
            })
            .filter(|(name, ..)| names.contains(name))
            .collect();
        lines.sort();
        let expected = expected
            .iter()
            .map(|&(name, key, x)| (name, key, x, Certainty::Certain));
        assert_eq!(lines, expected.collect::<Vec<_>>(), "{country}");
    }
}

/// The Lenape lead the Wampanoag and the Mikmaq. The Blackfoot lead a
/// federation without the advancement.
#[test]
fn federation_advancements_are_for_every_member() {
    let ws = edited("Lippe.eu4", |_| {});
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    let key = catalog.key("global_trade_goods_size_modifier").unwrap();
    let goods = |tag: &str| {
        let modifiers = resolver.country_modifiers(tag.parse().unwrap()).unwrap();
        let lines = modifiers.contributions().of(key).iter();
        lines
            .filter(|x| catalog.row_by_id(x.row).name() == "pax_americana")
            .map(|x| x.value)
            .collect::<Vec<_>>()
    };
    assert_eq!(["LEN", "WAM", "MIK"].map(goods), [[1000], [1000], [1000]]);
    assert!(goods("BLA").is_empty());
}

/// The Aztecs, who have not reformed their religion, the native Cherokee,
/// the Ojibwe whom diseases struck 15 years ago instead of 38, but who lack
/// feudalism, and the Iroquois, who have it, with a reformed government. The
/// Huron and the Incan HJA have left their primitive technology group.
#[test]
fn primitive_nations() {
    let ws = edited("ita1.eu4", |game| {
        for (tag, country) in &mut game.countries {
            match tag.as_str() {
                "HUR" | "HJA" => country.technology_group = Some("high_american".to_string()),
                "OJI" => country.institutions = vec![0, 1, 1],
                "IRO" => country.institutions = vec![1, 0, 0],
                _ => {}
            }
        }
    });
    let lines = |id| {
        let cost = breakdown(&ws, id);
        let lines = cost.groups.into_iter().flat_map(|x| x.lines);
        lines
            .filter(|x| ["Primitives", "Rapid Collapse of Society"].contains(&x.name.as_str()))
            .map(|x| (x.value, x.uncertain))
            .collect::<Vec<_>>()
    };
    assert_eq!(lines(2645), [(0.5, false)]);
    assert_eq!(lines(2548), [(0.5, true)]);
    assert_eq!(lines(1001), [(0.33, false), (0.5, true)]);
    for id in [959, 2586, 814] {
        assert_eq!(lines(id), [], "{id}");
    }

    // Once the catalog models this, the resolver's own rule can go
    let catalog = ws.modifiers().catalog();
    let mut rows = catalog.source(
        ModifierSourceKind::TriggeredModifier,
        "rapid_collapse_of_society",
    );
    let condition = catalog.condition(rows.next().unwrap().condition().unwrap());
    let unsupported = ConditionNode::Unsupported("had_country_flag");
    assert!(condition.nodes.contains(&unsupported));
}

#[test]
fn labels() {
    let ws = edited("Lippe.eu4", |_| {});
    let resolver = ws.modifiers();
    let label = |name| {
        let mut rows = resolver
            .catalog()
            .source(ModifierSourceKind::EstatePrivilege, name);
        resolver.row_label(rows.next().unwrap().id())
    };
    // "Allow [Root.GetBurghersName] Economic Freedom"
    let boost = label("estate_burghers_economical_boost");
    assert_eq!(boost, "Allow Economic Freedom");
    // Only a placeholder
    let supremacy = label("estate_qizilbash_supremacy_over_the_aristocracy");
    assert_eq!(supremacy, "Estate qizilbash supremacy over the aristocracy");
}

#[test]
fn adjustments_flow_into_breakdown_and_institutions() {
    let ws = edited("Lippe.eu4", |_| {});
    let lithuania = ws.query().save_country(&CountryTag::new(*b"LIT")).unwrap();
    let push = |adjustments| {
        ws.country_institutions(lithuania, 0.0, Some(50), false, &adjustments)
            .dev_push
    };
    let id = ProvinceId::from(1935);
    let before = push(HashMap::new());
    let after = push(HashMap::from([(id, -0.2)]));
    let ziemgala = |push: &[InstitutionCost]| {
        let cost = push.iter().find(|x| x.province_id == id).unwrap();
        (cost.total, cost.mana_cost)
    };

    // Three clicks from development 6, of 20% off and then of 40% off
    assert_eq!(ziemgala(&before), (39, 117));
    assert_eq!(ziemgala(&after), (29, 87));

    let adjusted = adjusted_breakdown(&ws, 1935, 0.0, Some(-0.2));
    assert_eq!(adjusted.total, 29.0);
    assert_eq!(adjusted.groups[1].sum, -0.405);

    let others = |push: Vec<InstitutionCost>| {
        let mut costs: Vec<_> = push
            .into_iter()
            .filter(|x| x.province_id != id)
            .map(|x| (x.province_id, x.total, x.mana_cost))
            .collect();
        costs.sort();
        costs
    };
    assert_eq!(others(before), others(after));

    // The country's adjustment adds to the province's
    let country = ws.country_institutions(
        lithuania,
        -0.1,
        Some(50),
        false,
        &HashMap::from([(id, -0.2)]),
    );
    assert_eq!(ziemgala(&country.dev_push), (24, 72));
    let adjusted = adjusted_breakdown(&ws, 1935, -0.1, Some(-0.2));
    assert_eq!(adjusted.total, 24.0);
    let lines = adjusted.groups[1].lines.iter();
    let user: Vec<_> = lines.filter_map(|x| Some((x.user?, x.value))).collect();
    assert_eq!(
        user,
        [
            (StatAdjustment::Province, -0.2),
            (StatAdjustment::Country, -0.1)
        ]
    );
}

/// Provinces are pushed for the last institution to spawn, here one that a mod
/// adds to the eight of the game, and a country may embrace an institution
/// without the ones before
#[test]
fn late_institutions() {
    let tag = CountryTag::new(*b"LIT");
    let id = ProvinceId::from(1935);
    let ws = edited("Lippe.eu4", |game| {
        game.institutions = vec![1; 9];
        for (_, country) in game.countries.iter_mut().filter(|x| x.0 == tag) {
            country.institutions = vec![1, 0, 1, 1, 1, 1, 1, 1, 0];
        }
        let provinces = game.provinces.values_mut();
        for province in provinces.filter(|x| x.owner == Some(tag)) {
            province.institutions = vec![100.0; 9];
        }
        game.provinces.get_mut(&id).unwrap().institutions[8] = 40.0;
    });
    let lithuania = ws.query().save_country(&tag).unwrap();
    let country = ws.country_institutions(lithuania, 0.0, None, false, &HashMap::new());
    assert_eq!(country.institutions_embraced, 7);
    assert_eq!(country.institutions_available, 9);
    let institutions = ws.game().institutions(&ws.query().save().game);
    assert_eq!(institutions.last().unwrap().name(), None);
    let push = country.dev_push.iter();
    let push: Vec<_> = push
        .map(|x| (x.province_id, x.current_institution_progress))
        .collect();
    assert_eq!(push, [(id, 40.0)]);
}

/// The adjustment of a province settles what may apply, even when it is 0,
/// where one of its country does not
#[test]
fn province_adjustment_settles_uncertainty() {
    // The moods of estates are uncertain in 1.29
    let ws = workspace("ita1.eu4");
    let ormuz = ws.query().save_country(&CountryTag::new(*b"ORM")).unwrap();
    let cost = |country_adjustment, adjustment: Option<f64>| {
        let id = ProvinceId::from(431);
        let adjustments = HashMap::from_iter(adjustment.map(|x| (id, x)));
        let push =
            ws.country_institutions(ormuz, country_adjustment, Some(50), false, &adjustments);
        let mut rows = push.dev_push.iter();
        let row = rows.find(|x| x.province_id == id).unwrap();
        let breakdown = adjusted_breakdown(&ws, 431, country_adjustment, adjustment);
        let range = breakdown.range.map(|(lo, hi)| (lo as i32, hi as i32));
        assert_eq!((breakdown.total as i32, range), (row.total, row.range));
        let mut lines = breakdown.groups.iter().flat_map(|x| &x.lines);
        let uncertain = lines.any(|x| x.uncertain);
        assert_eq!(uncertain, range.is_some());
        (row.total, uncertain)
    };
    let (total, uncertain) = cost(0.0, None);
    assert!(uncertain);
    assert!(cost(-0.1, None).1);
    assert!(!cost(-0.1, Some(-0.1)).1);
    // What may apply then does not
    assert_eq!(cost(0.0, Some(0.0)), (total, false));
}

/// The plan counts on the Encourage Development edict in the states that can
/// enact it
#[test]
fn edict_in_institution_plan() {
    use EdictChange::{Enact, Swap};
    // A year and a day less before the date of the save
    let (year, less) = (Eu4Date::from_ymd(1476, 1, 3), Eu4Date::from_ymd(1476, 1, 4));
    let edicts = [
        ("balkh_area", "edict_protect_trade", year),
        ("shahrizor_area", "edict_protect_trade", less),
        ("persian_gulf_coast", "edict_encourage_development", year),
        ("herat_area", "chinese_industrialization", year),
    ];
    let ws = edited("Lippe.eu4", |game| {
        for (area, which, date) in edicts {
            let area = game.map_area_data.get_mut(area).unwrap();
            let states = &mut area.state.as_mut().unwrap().country_states;
            let state = states.iter_mut().find(|x| x.country.as_str() == "TIM");
            let which = which.to_string();
            state.unwrap().active_edict = Some(StateEdict { which, date });
        }
        game.map_area_data.remove("azerbaijan_area");
    });
    let id = ProvinceId::from;
    let tag = "TIM".parse().unwrap();
    let plan = |edict, country, adjustments: &[(u16, f64)]| {
        let adjustments = adjustments.iter().map(|&(x, value)| (id(x), value));
        let country_tag = ws.query().save_country(&tag).unwrap();
        let push = ws.country_institutions(
            country_tag,
            country,
            Some(50),
            edict,
            &adjustments.collect(),
        );
        assert!(push.edict_available);
        let rows = push.dev_push.into_iter().map(|x| (x.province_id, x));
        rows.collect::<HashMap<_, _>>()
    };

    let (on, off) = (plan(true, 0.0, &[]), plan(false, 0.0, &[]));
    for (province, edict) in [
        (2235, Some(Enact)),
        (2227, Some(Swap)),
        // Too soon to swap
        (2211, None),
        // On already
        (430, None),
        // A territory
        (2215, None),
        // Rapid Industrialization multiplies the other modifiers, which is
        // worth less than adding to them where they lower the cost, and more
        // where they raise it
        (446, Some(Swap)),
        (4324, None),
    ] {
        let (on, off) = (&on[&id(province)], &off[&id(province)]);
        assert_eq!((on.edict, off.edict), (edict, None), "{province}");
        assert_eq!(on.mana_cost < off.mana_cost, edict.is_some(), "{province}");
        assert_eq!(on.total, off.total, "{province}");
    }

    // The edict adds to the adjustments, which here cancel it out
    let provinces = [2235, 2227];
    let country = plan(true, 0.1, &[]);
    let province = plan(true, 0.0, &provinces.map(|x| (x, 0.1)));
    for x in provinces.map(id) {
        assert_eq!(country[&x].mana_cost, off[&x].mana_cost);
        assert_eq!(province[&x].mana_cost, off[&x].mana_cost);
    }

    // And adds nothing to costs that are at their least
    let mut capped = plan(true, -5.0, &[]).into_values();
    assert!(capped.all(|x| x.edict.is_none()));
}

#[test]
fn edicts_need_mandate_of_heaven() {
    let mut out = parse("Lippe.eu4");
    out.save
        .meta
        .dlc_enabled
        .retain(|x| x != "Mandate of Heaven");
    let ws = Eu4Workspace::embedded(out.save, out.encoding);
    let country = ws.query().save_country(&"TIM".parse().unwrap()).unwrap();
    let push = ws.country_institutions(country, 0.0, Some(50), true, &HashMap::new());
    assert!(!push.edict_available);
    assert!(push.dev_push.iter().all(|x| x.edict.is_none()));
}

#[test]
fn expand_infrastructure_cost() {
    let ws = edited("Lippe.eu4", |game| {
        let mut countries = game.countries.iter_mut();
        let (_, lithuania) = countries.find(|(tag, _)| tag.as_str() == "LIT").unwrap();
        // A quarter off from the third idea, and a tenth
        let ideas = ("infrastructure_ideas".to_string(), 3);
        lithuania.active_idea_groups.push(ideas);
        lithuania.innovativeness = 100.0;
    });
    let lithuania = ws.query().save_country(&CountryTag::new(*b"LIT")).unwrap();
    let plan = |cost| {
        let push = ws.country_institutions(lithuania, 0.0, cost, false, &HashMap::new());
        let cost = push.expand_infrastructure_cost.unwrap();
        assert_eq!((cost.subject.as_str(), cost.total), ("Lithuania", 32.0));
        assert_eq!(
            lines(&cost, 0),
            [
                ("Efficient Construction Plans", -0.25),
                ("Innovativeness", -0.1)
            ]
        );
        let costs = push.dev_push.into_iter();
        costs
            .map(|x| (x.province_id, x.mana_cost))
            .collect::<HashMap<_, _>>()
    };
    assert_eq!(plan(None), plan(Some(32)));
    assert_ne!(plan(None), plan(Some(0)));
}

/// A save lists the envoys that a country has, which its modifiers must
/// add up to
#[test]
fn envoys_match_the_save() {
    let ws = edited("Lippe.eu4", |_| {});
    let resolver = ws.modifiers();
    let catalog = resolver.catalog();
    let mut mismatches = Vec::new();
    for (tag, country) in &ws.query().save().game.countries {
        if country.num_of_cities == 0 {
            continue;
        }
        let modifiers = resolver.country_modifiers(*tag).unwrap();
        for (name, recorded) in [
            ("colonists", &country.colonists),
            ("diplomats", &country.diplomats),
            ("merchants", &country.merchants),
            ("missionaries", &country.missionaries),
        ] {
            let contributions = modifiers.contributions().of(catalog.key(name).unwrap());
            if contributions
                .iter()
                .any(|x| x.certainty == Certainty::Uncertain)
            {
                continue;
            }
            let resolved: i32 = contributions.iter().map(|x| x.value).sum();
            let recorded = recorded.envoys.len() as i32 * MODIFIER_VALUE_SCALE;
            if resolved != recorded {
                mismatches.push((tag, name, resolved, recorded));
            }
        }
    }
    assert_eq!(mismatches, []);
}

/// Countries of the AI at peace recruit up to their force limit when they can
/// afford to, and rarely beyond it
#[test]
fn land_force_limit_holds_the_regiments_of_the_ai() {
    let (mut checked, mut at_limit) = (0, 0);
    for save in ["Lippe.eu4", "kongo2.eu4", "tartartar.eu4", "ita2.eu4"] {
        let ws = workspace(save);
        let resolver = ws.modifiers();
        let game = &ws.query().save().game;
        let at_war: BTreeSet<_> = game
            .active_wars
            .iter()
            .flat_map(|x| x.participants.iter().map(|x| x.tag))
            .collect();
        for (tag, country) in &game.countries {
            let armies = &country.armies;
            let regiments = armies.iter().map(|x| x.regiments.len()).sum::<usize>();
            if country.num_of_cities == 0
                || country.human
                || at_war.contains(tag)
                || country.land_maintenance < 1.0
                || armies.iter().any(|x| x.mercenary_company.is_some())
                || regiments == 0
            {
                continue;
            }
            let stat = resolver.country_stat(*tag, CountryStat::LandForceLimit);
            let force_limit = stat.unwrap().evaluate(Assume::Certain).total.value;
            let force_limit = (force_limit / MODIFIER_VALUE_SCALE) as usize;
            assert!(
                regiments <= force_limit,
                "{save} {tag}: {regiments} regiments"
            );
            checked += 1;
            at_limit += usize::from(regiments == force_limit);
        }
    }
    assert_eq!((checked, at_limit), (47, 5));
}

/// The force limit of a country's provinces is what their autonomy leaves,
/// and each subject gives its overlord what its type gives, as one line
#[test]
fn land_force_limit_of_provinces_and_subjects() {
    let force_limit = |ws: &Eu4Workspace, tag: &str| {
        let resolver = ws.modifiers();
        let tag = tag.parse().unwrap();
        resolver
            .country_stat_breakdown(tag, CountryStat::LandForceLimit)
            .unwrap()
    };
    let line = |breakdown: &StatBreakdown, name: &str| {
        let mut lines = breakdown.groups[0].lines.iter();
        lines.find(|x| x.name == name).map(|x| x.value)
    };
    let close = |a: Option<f64>, b: f64| a.is_some_and(|a| (a - b).abs() < 0.001);
    // Overlords take their share of the subject's whole regiments
    let whole = |x: &StatBreakdown| x.total;

    // Hungary's march gives a regiment and a fifth of its force limit
    let ws = edited("Lippe.eu4", |_| {});
    let moldavia = whole(&force_limit(&ws, "MOL"));
    let hungary = force_limit(&ws, "HUN");
    let lines = &hungary.groups[0].lines;
    let march = lines.iter().find(|x| x.name == "Moldavia").unwrap();
    assert_eq!(march.subject_type.as_deref(), Some("march"));
    assert!(close(Some(march.value), 1.0 + moldavia / 5.0));
    assert!(lines.iter().all(|x| x.name != "March"));

    // As a vassal, a regiment and a tenth; as a personal union, nothing
    let as_type = |kind: &str| {
        edited("Lippe.eu4", |game| {
            let dependencies = game.diplomacy.dependencies.iter_mut();
            for x in dependencies.filter(|x| x.second.as_str() == "MOL") {
                x.subject_type = kind.to_string();
            }
        })
    };
    let vassal = as_type("vassal");
    let moldavia = whole(&force_limit(&vassal, "MOL"));
    let share = line(&force_limit(&vassal, "HUN"), "Moldavia");
    assert!(close(share, 1.0 + moldavia / 10.0));
    let union = as_type("personal_union");
    assert_eq!(line(&force_limit(&union, "HUN"), "Moldavia"), None);

    // What may not apply is a line of its own, like what a tributary gives if it
    // has the dynasty of its overlord, so the subject's share stays certain
    let tributary = edited("Lippe.eu4", |game| {
        let dependencies = game.diplomacy.dependencies.iter_mut();
        for x in dependencies.filter(|x| x.second.as_str() == "MOL") {
            x.subject_type = String::from("nahuatl_tributary");
        }
        let countries = game.countries.iter_mut();
        for (_, x) in countries.filter(|(tag, _)| tag.as_str() == "HUN") {
            let privilege = "estate_nobles_MAY_spread_dynastic_influence";
            let privilege = (privilege.to_string(), Eu4Date::from_ymd(1477, 1, 1));
            x.estates[0].granted_privileges.push(privilege);
        }
    });
    let share = whole(&force_limit(&tributary, "MOL")) / 10.0;
    let tributary = force_limit(&tributary, "HUN");
    let lines = &tributary.groups[0].lines;
    let moldavia = lines.iter().find(|x| x.name == "Moldavia").unwrap();
    assert_eq!(
        moldavia.subject_type.as_deref(),
        Some("mesoamerican tributary")
    );
    assert!(close(Some(moldavia.value), share) && !moldavia.uncertain);
    let uncertain = lines.iter().filter(|x| x.uncertain);
    let uncertain: Vec<_> = uncertain.map(|x| x.value).collect();
    assert_eq!(uncertain, [3.0]);

    // A crown colony gives its share of 30% once it has 10 cities
    let colony = |cities: i32| {
        let ws = edited("Lippe.eu4", |game| {
            let dependencies = game.diplomacy.dependencies.iter_mut();
            for x in dependencies.filter(|x| x.second.as_str() == "MOL") {
                x.subject_type = String::from("crown_colony");
            }
            let countries = game.countries.iter_mut();
            for (_, x) in countries.filter(|(tag, _)| tag.as_str() == "MOL") {
                x.num_of_cities = cities;
            }
        });
        let moldavia = whole(&force_limit(&ws, "MOL"));
        (line(&force_limit(&ws, "HUN"), "Moldavia"), moldavia)
    };
    assert_eq!(colony(9).0, None);
    let (share, moldavia) = colony(10);
    assert!(close(share, moldavia * 0.3));

    // Moldavia shares the force limit its own vassal gives it
    let ws = edited("Lippe.eu4", |game| {
        game.diplomacy.dependencies.push(DiplomacyDependency {
            first: "MOL".parse().unwrap(),
            second: "BOS".parse().unwrap(),
            start_date: None,
            end_date: None,
            subject_type: String::from("vassal"),
        });
    });
    let moldavia = force_limit(&ws, "MOL");
    assert!(line(&moldavia, "Bosnia").is_some());
    let share = line(&force_limit(&ws, "HUN"), "Moldavia");
    assert!(close(share, 1.0 + whole(&moldavia) / 5.0));

    // A save whose subjects loop still resolves
    let ws = edited("Lippe.eu4", |game| {
        game.diplomacy.dependencies.push(DiplomacyDependency {
            first: "MOL".parse().unwrap(),
            second: "HUN".parse().unwrap(),
            start_date: None,
            end_date: None,
            subject_type: String::from("vassal"),
        });
    });
    assert!(line(&force_limit(&ws, "HUN"), "Moldavia").is_some());

    // Autonomy takes the force limit of development and buildings alike,
    // without corruption, whose minimum autonomy would hold it up
    let autonomy = |value: f32| {
        edited("Lippe.eu4", |game| {
            let provinces = game.provinces.values_mut();
            for x in provinces.filter(|x| x.owner.is_some_and(|x| x.as_str() == "MOL")) {
                x.local_autonomy = value;
                x.buildings.insert("regimental_camp".to_string(), true);
            }
            let countries = game.countries.iter_mut();
            for (_, x) in countries.filter(|(tag, _)| tag.as_str() == "MOL") {
                x.corruption = 0.0;
            }
        })
    };
    let at = |value| {
        let breakdown = force_limit(&autonomy(value), "MOL");
        let development = line(&breakdown, "Development");
        let camps = line(&breakdown, "Regimental Camp");
        (development, camps)
    };
    let (development, camps) = at(0.0);
    assert!(development.is_some_and(|x| x > 0.0) && camps.is_some_and(|x| x > 0.0));
    let half = at(50.0);
    assert_eq!(half, (development.map(|x| x / 2.0), camps.map(|x| x / 2.0)));
    assert_eq!(at(100.0), (None, None));

    // Territories, the provinces outside the country's states, have 90%
    // autonomy at least, though saves record it before that floor, and
    // Moldavia's decentralization lowers that to 85%
    let ws = edited("Lippe.eu4", |game| {
        let provinces = game.provinces.values_mut();
        for x in provinces.filter(|x| x.owner.is_some_and(|x| x.as_str() == "MOL")) {
            x.local_autonomy = 0.0;
            x.buildings.insert("regimental_camp".to_string(), true);
        }
        let states = game
            .map_area_data
            .values_mut()
            .filter_map(|x| x.state.as_mut());
        for state in states {
            state.country_states.retain(|x| x.country.as_str() != "MOL");
        }
    });
    let territories = force_limit(&ws, "MOL");
    assert!(close(
        line(&territories, "Development"),
        development.unwrap() * 0.15
    ));
    assert!(close(
        line(&territories, "Regimental Camp"),
        camps.unwrap() * 0.15
    ));

    // And that of a province's triggered modifier, like the castle of Riga
    let castle = |autonomy: f32| {
        let ws = edited("Lippe.eu4", |game| {
            let provinces = game.provinces.values_mut();
            let mut moldavian = provinces.filter(|x| x.owner.is_some_and(|x| x.as_str() == "MOL"));
            let province = moldavian.next().unwrap();
            province.local_autonomy = autonomy;
            let modifiers = &mut province.applied_triggered_modifiers;
            modifiers.push(String::from("fortification_of_riga"));
        });
        line(&force_limit(&ws, "MOL"), "Castle of Riga")
    };
    assert_eq!((castle(10.0), castle(50.0)), (Some(18.0), Some(10.0)));
}

/// The emperor has half a regiment for each other member of the empire, by
/// where its capital is
#[test]
fn land_force_limit_of_the_emperor() {
    let members = |ws: &Eu4Workspace| {
        let tag = "LPP".parse().unwrap();
        let resolver = ws.modifiers();
        let breakdown = resolver.country_stat_breakdown(tag, CountryStat::LandForceLimit);
        let lines = breakdown.unwrap().groups[0].lines.clone();
        let line = |name: &str| lines.iter().find(|x| x.name == name).map(|x| x.value);
        (
            line("States in the Holy Roman Empire"),
            line("Free Cities in the Holy Roman Empire"),
        )
    };
    assert_eq!(
        members(&edited("Lippe.eu4", |_| {})),
        (Some(24.5), Some(6.0))
    );
    // Brandenburg moves its capital out of the empire
    let ws = edited("Lippe.eu4", |game| {
        let capital = game.countries.iter().find(|(tag, _)| tag.as_str() == "BRA");
        let capital = capital.unwrap().1.capital;
        game.provinces.get_mut(&capital).unwrap().hre = false;
    });
    assert_eq!(members(&ws), (Some(24.0), Some(6.0)));
}

/// The leader of a trade league, its first member, has a regiment for each
/// member, itself included
#[test]
fn land_force_limit_of_a_trade_league_leader() {
    let league = |members: &[&str]| {
        let members: Vec<CountryTag> = members.iter().map(|x| x.parse().unwrap()).collect();
        let ws = edited("Lippe.eu4", |game| {
            game.trade_leagues = vec![TradeLeague { members }];
        });
        let force_limit = |tag: &str| {
            let tag = tag.parse().unwrap();
            let breakdown = ws
                .modifiers()
                .country_stat_breakdown(tag, CountryStat::LandForceLimit);
            let lines = breakdown.unwrap().groups[0].lines.clone();
            lines
                .into_iter()
                .map(|x| (x.name, x.value))
                .collect::<Vec<_>>()
        };
        (force_limit("VEN"), force_limit("GEN"))
    };
    let (alone, outside) = league(&[]);
    let (leader, member) = league(&["VEN", "GEN", "MLO"]);
    let added: Vec<_> = leader.iter().filter(|x| !alone.contains(x)).collect();
    let name = "Trade League Leader (scaled by member number)";
    assert_eq!(added, [&(String::from(name), 3.0)]);
    assert_eq!(member, outside);
}
