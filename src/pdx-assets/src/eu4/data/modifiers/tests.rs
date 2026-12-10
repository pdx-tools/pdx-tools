use super::*;
use crate::DirectoryProvider;
use schemas::eu4::ConditionOp as Op;

#[test]
fn test_fixed_point() {
    assert_eq!(fixed_point("0.0025").unwrap(), Some(25));
    assert_eq!(fixed_point("-1.5").unwrap(), Some(-15_000));
    assert_eq!(fixed_point("+2").unwrap(), Some(20_000));
    assert_eq!(fixed_point(".5").unwrap(), Some(5_000));
    assert_eq!(fixed_point("0.10000").unwrap(), Some(1_000));
    assert_eq!(fixed_point("yes").unwrap(), None);
    assert_eq!(fixed_point("-").unwrap(), None);
    fixed_point("0.00001").unwrap_err();
    fixed_point("300000").unwrap_err();
}

fn catalog(files: &[(&str, &str)]) -> ModifierCatalog {
    let dir = tempfile::tempdir().unwrap();
    for (path, data) in files {
        let path = dir.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, data).unwrap();
    }
    let localization = HashMap::from([
        (
            String::from("aristocracy_ideas"),
            String::from("Aristocratic Ideas"),
        ),
        (String::from("serfdom"), String::from("Serfdom")),
        (
            String::from("MODIFIER_DEVELOPMENT_COST"),
            String::from("Development Cost"),
        ),
    ]);
    extract(&DirectoryProvider::new(dir.path()), &localization).unwrap()
}

fn rows<'c>(catalog: &'c ModifierCatalog, kind: Kind, name: &str) -> Vec<(&'c Row, String)> {
    catalog
        .rows
        .iter()
        .enumerate()
        .filter(|(_, row)| row.kind == kind && row.name == name)
        .map(|(i, row)| {
            let end = catalog
                .rows
                .get(i + 1)
                .map_or(catalog.entries.len(), |next| next.entry_start as usize);
            let entries = catalog.entries[row.entry_start as usize..end]
                .iter()
                .map(|(key, value)| format!("{}={value}", catalog.keys[usize::from(*key)]))
                .collect::<Vec<_>>();
            (row, entries.join(" "))
        })
        .collect()
}

/// A condition program as text, like `Tag:FRA Not(1)`
fn program(catalog: &ModifierCatalog, id: u16) -> String {
    let conditions = &catalog.conditions;
    conditions.programs[usize::from(id)]
        .iter()
        .map(|word| {
            let op = Op((word >> 24) as u8);
            let operand = (word & 0x00FF_FFFF) as usize;
            let name = op.variant_name().unwrap();
            match op {
                Op::And | Op::Or | Op::Not => format!("{name}({operand})"),
                Op::Ai => name.to_string(),
                Op::Stability | Op::TotalDevelopment => {
                    format!("{name}>={}", conditions.numbers[operand])
                }
                _ => format!("{name}:{}", conditions.strings[operand]),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

const STATIC_MODIFIERS: (&str, &str) = (
    "common/static_modifiers/00_static_modifiers.txt",
    "base_values = { land_morale = 1 development_cost = 0 trade_efficiency = 0.1 max_absolutism = 0 }",
);

#[test]
fn test_triggered_modifier_condition() {
    let catalog = catalog(&[
        STATIC_MODIFIERS,
        (
            "common/scripted_triggers/00_triggers.txt",
            "is_big = { total_development = $amount$ }",
        ),
        (
            "common/triggered_modifiers/00_triggered_modifiers.txt",
            r#"big_trader = {
                potential = { has_dlc = "Wealth of Nations" }
                trigger = {
                    is_big = { amount = 100 }
                    NOT = { tag = FRA religion = catholic }
                    any_ally = { tag = ENG }
                    if = { limit = { ai = yes } stability = 2 } else = { stability > 0 }
                }
                trade_efficiency = 0.05
                development_cost = -0.0025
                icon = 3
            }"#,
        ),
    ]);

    let rows = rows(&catalog, Kind::TriggeredModifier, "big_trader");
    let [(row, entries)] = rows.as_slice() else {
        panic!("expected one row: {rows:?}")
    };
    // `icon` is not a modifier: no pure block has it
    assert_eq!(entries, "trade_efficiency=500 development_cost=-25");
    assert_eq!(row.scope, Scope::Country);

    // NOT is a NOR, the unknown trigger is unsupported rather than true, and
    // an if-else is the disjunction of its branches
    assert_eq!(
        program(&catalog, row.condition),
        "HasDlc:Wealth of Nations TotalDevelopment>=1000000 Tag:FRA Religion:catholic Not(2) \
         Unsupported:any_ally Ai Stability>=20000 And(2) Ai Not(1) Stability>=1 And(2) \
         Or(2) And(5)"
    );
}

#[test]
fn test_ideas_technology_and_privileges() {
    let catalog = catalog(&[
        STATIC_MODIFIERS,
        (
            "common/ideas/00_basic_ideas.txt",
            "aristocracy_ideas = {
                category = MIL
                trigger = { has_government_attribute = enables_aristocratic_idea_group }
                bonus = { leader_siege = 1 }
                noble_knights = { cavalry_power = 0.15 }
                serfdom = { global_manpower_modifier = 0.15 development_cost = -0.05 }
                ai_will_do = { factor = 1 }
            }",
        ),
        (
            "common/technologies/mil.txt",
            "monarch_power = MIL
            technology = { year = 1444 land_morale = 2 infantry_fire = 0.25 enable = cavalry }
            technology = { year = 1453 military_tactics = 0.25 }",
        ),
        (
            "common/estate_privileges/00_privileges.txt",
            "estate_nobles_land_rights = {
                loyalty = 0.05
                influence = 0.05
                is_valid = { always = yes }
                max_absolutism = -5
                conditional_modifier = {
                    trigger = { has_country_flag = halved }
                    modifier = { max_absolutism = 1 }
                }
            }",
        ),
    ]);

    let ideas = rows(&catalog, Kind::Idea, "aristocracy_ideas");
    let parts = ideas
        .iter()
        .map(|(row, entries)| (row.part, row.role, row.label.as_str(), entries.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(
        parts,
        vec![
            (1, Role::Base, "", "cavalry_power=1500"),
            (
                2,
                Role::Base,
                "Serfdom",
                "global_manpower_modifier=1500 development_cost=-500"
            ),
            (255, Role::Bonus, "Aristocratic Ideas", "leader_siege=10000"),
        ]
    );
    assert_eq!(
        program(&catalog, ideas[1].0.condition),
        "HasGovernmentAttribute:enables_aristocratic_idea_group"
    );

    // A technology's morale is the base that other morale modifiers scale
    let technology = rows(&catalog, Kind::Technology, "mil");
    let levels = technology
        .iter()
        .map(|(row, entries)| (row.part, entries.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(
        levels,
        vec![
            (0, "base_land_morale=20000 infantry_fire=2500"),
            (1, "military_tactics=2500"),
        ]
    );

    // A privilege's influence and loyalty percentages become points
    let privilege = rows(&catalog, Kind::EstatePrivilege, "estate_nobles_land_rights");
    let [(base, base_entries), (conditional, conditional_entries)] = privilege.as_slice() else {
        panic!("expected two rows: {privilege:?}")
    };
    assert_eq!(base.condition, 0);
    assert_eq!(
        base_entries,
        "max_absolutism=-50000 estate_influence=50000 estate_loyalty=50000"
    );
    assert_eq!(conditional_entries, "max_absolutism=10000");
    assert_eq!(
        program(&catalog, conditional.condition),
        "HasCountryFlag:halved"
    );

    let development_cost = catalog.keys.iter().position(|x| x == "development_cost");
    assert_eq!(
        catalog.key_labels[development_cost.unwrap()],
        "Development Cost"
    );
}
