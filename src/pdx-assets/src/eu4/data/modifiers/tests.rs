use super::*;
use crate::DirectoryProvider;
use schemas::ConditionOperandKind;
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

/// A condition program as text, like `Tag:FRA Not(1)`
fn program(conditions: &Conditions, id: u32) -> String {
    conditions.programs[id as usize]
        .iter()
        .map(|word| {
            let op = Op((word >> 24) as u8);
            let operand = (word & 0x00FF_FFFF) as usize;
            let name = op.variant_name().unwrap();
            match op.operand_kind().unwrap() {
                ConditionOperandKind::None => name.to_string(),
                ConditionOperandKind::Count => format!("{name}({operand})"),
                ConditionOperandKind::String => format!("{name}:{}", conditions.strings[operand]),
                ConditionOperandKind::Number => {
                    format!("{name}>={}", conditions.numbers[operand])
                }
                ConditionOperandKind::Province => format!("{name}#{operand}"),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[test]
fn test_condition_compiler() {
    let scripted = syntax::parse(
        b"is_big = { total_development = $amount$ }
        at_peace = { is_at_war = no }
        flags = { has_country_flag = a [[extra] has_country_flag = $extra$ ] [[!extra] has_country_flag = none ] }
        recursive = { recursive = yes }",
    );
    let parses = [scripted];
    let scripted = ScriptedTriggers::new(&parses);
    let mut conditions = Conditions::default();
    let mut compile = |trigger: &str| {
        let data = format!("trigger = {{ {trigger} }}");
        let parse = syntax::parse(data.as_bytes());
        let block = parse.ast().get(b"trigger").unwrap().value().unwrap();
        let block = block.as_block().unwrap();
        let id = conditions
            .compile(&scripted, ConditionScope::Country, &[], &[block])
            .unwrap();
        program(&conditions, id)
    };

    let cases = [
        // Keys in any case, and a NOT is a NOR
        ("TAG = AIR", "Tag:AIR"),
        (
            "NOT = { tag = FRA religion = catholic }",
            "Tag:FRA Religion:catholic Not(2)",
        ),
        (
            "NAND = { ai = yes is_at_war = yes }",
            "Ai IsAtWar And(2) Not(1)",
        ),
        ("nor = { ai = yes }", "Ai Not(1)"),
        // Comparisons, as at least the number
        ("stability < 1", "Stability>=10000 Not(1)"),
        ("prestige <= 50", "Prestige>=500001 Not(1)"),
        ("stability > 0", "Stability>=1"),
        // Scripted triggers: arguments, optional blocks, negation, depth
        ("is_big = { amount = 100 }", "TotalDevelopment>=1000000"),
        ("at_peace = no", "IsAtWar Not(1) Not(1)"),
        (
            "flags = { extra = b }",
            "HasCountryFlag:a HasCountryFlag:b And(2)",
        ),
        ("flags = yes", "HasCountryFlag:a HasCountryFlag:none And(2)"),
        ("recursive = yes", "Unsupported:recursive"),
        // Scopes and estates
        (
            "owner = { culture_group = x ai = yes }",
            "EnterOwner CultureGroup:x Ai And(2) ExitScope",
        ),
        (
            "estate_loyalty = { estate = estate_nobles loyalty = 50 }",
            "StringArg:estate_nobles EstateLoyalty>=500000",
        ),
        // A branch without a limit always holds
        ("if = { prestige = 10 }", "Prestige>=100000"),
        (
            "if = { limit = { ai = yes } stability = 2 }
             else_if = { limit = { is_at_war = yes } stability = 1 }
             else = { stability > 0 }",
            "Ai Stability>=20000 And(2) Ai Not(1) IsAtWar Stability>=10000 And(3) \
             Ai Not(1) IsAtWar Not(1) Stability>=1 And(3) Or(3)",
        ),
        (
            "if = { limit = { ai = yes } stability = 2 }",
            "Ai Stability>=20000 And(2) Ai Not(1) Or(2)",
        ),
        // Comparisons with scopes are not modeled, but a name can look like a
        // scope
        (
            "religion = ROOT tag = emperor culture = event_target:x",
            "Unsupported:religion Unsupported:tag Unsupported:culture And(3)",
        ),
        (
            "has_dlc = \"Emperor\" has_country_flag = owner",
            "HasDlc:Emperor HasCountryFlag:owner And(2)",
        ),
        // Always true folds away from a conjunction
        (
            "always = yes OR = { always = yes ai = yes }",
            "True Ai Or(2)",
        ),
        ("always = yes", ""),
    ];
    for (trigger, expected) in cases {
        assert_eq!(compile(trigger), expected, "{trigger}");
    }
}

#[test]
fn test_atoms_match_their_operand_kind() {
    for (key, atom) in conditions::ATOMS {
        let (op, kind) = match *atom {
            conditions::Atom::Str(op) => (op, ConditionOperandKind::String),
            conditions::Atom::Bool(op) => (op, ConditionOperandKind::None),
            conditions::Atom::Num(op) | conditions::Atom::Estate(op) => {
                (op, ConditionOperandKind::Number)
            }
            conditions::Atom::Province(op) => (op, ConditionOperandKind::Province),
        };
        assert_eq!(
            op.operand_kind(),
            Some(kind),
            "{}",
            String::from_utf8_lossy(key)
        );
    }
}

/// A file of each source that the catalog requires
const CORE_FILES: [(&str, &str); 4] = [
    (
        "common/static_modifiers/core.txt",
        "base_values = { land_morale = 1 development_cost = 0 max_absolutism = 0 local_development_cost = 0 }
        prestige = { diplomatic_reputation = 1 }",
    ),
    (
        "common/event_modifiers/core.txt",
        "core_event = { land_morale = 1 }",
    ),
    (
        "common/ideas/core.txt",
        "core_ideas = { idea = { land_morale = 1 } }",
    ),
    (
        "common/technologies/core.txt",
        "technology = { land_morale = 1 }",
    ),
];

fn catalog(files: &[(&str, &str)]) -> ModifierCatalog {
    try_catalog(&[&CORE_FILES, files].concat()).unwrap()
}

fn try_catalog(files: &[(&str, &str)]) -> anyhow::Result<ModifierCatalog> {
    let dir = tempfile::tempdir().unwrap();
    for (path, data) in files {
        let path = dir.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, data).unwrap();
    }
    let localization = [
        ("aristocracy_ideas", "Aristocratic Ideas"),
        ("serfdom", "Serfdom"),
        ("estate_nobles", "Nobility"),
        ("estate_nobles_land_rights", "$ESTATE_NAME$ Land Rights"),
        ("mil_tech_cs_1_name", "Medieval Military"),
        ("RANK_3", "Empire"),
        ("DEFENDER_OF_FAITH", "Defender of the Faith"),
        ("merchant_personality", "Merchant"),
        ("reichsreform_title", "§OCall for Reichsreform§!"),
        ("focused", "Inward and £adm£ Focus"),
        ("western_tech", "Western Technology Group: §Y$VAL$%§!"),
        ("MODIFIER_DEVELOPMENT_COST", "Development Cost"),
        ("MODIFIER_MAY_REFILL_GARRISON", "May Refill Garrison"),
    ];
    let localization = localization
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    extract(&DirectoryProvider::new(dir.path()), &localization)
}

#[test]
fn test_incomplete_source() {
    for (index, (path, _)) in CORE_FILES.iter().enumerate() {
        let mut files = CORE_FILES.to_vec();
        files.remove(index);
        let error = try_catalog(&files).unwrap_err().to_string();
        let dir = path.trim_end_matches("/core.txt");
        assert!(error.contains(dir), "{error}");
    }
}

#[test]
fn test_syntax_errors() {
    for path in [
        "common/policies/00_policies.txt",
        "common/technologies/adm.txt",
        "common/scripted_triggers/00_triggers.txt",
        "map/terrain.txt",
    ] {
        for data in ["x = { y = 1 } }", "x = { y = 1"] {
            let files = [&CORE_FILES[..], &[(path, data)]].concat();
            let error = try_catalog(&files).unwrap_err().to_string();
            assert!(error.contains(path), "{error}");
        }
    }
}

#[test]
fn test_labels() {
    let catalog = catalog(&[
        (
            "common/technologies/mil.txt",
            "monarch_power = MIL technology = { combat_width = 15 } technology = { combat_width = 20 }",
        ),
        (
            "common/government_ranks/ranks.txt",
            "3 = { land_morale = 1 }",
        ),
        (
            "common/defender_of_faith/tiers.txt",
            "defender_of_faith_1 = { modifier = { land_morale = 1 } }",
        ),
        (
            "common/ancestor_personalities/core.txt",
            "ancestor_merchant_personality = { land_morale = 1 }",
        ),
        (
            "common/imperial_reforms/hre.txt",
            "reichsreform = { emperor = { land_morale = 1 } }",
        ),
        (
            "common/estates/eunuchs.txt",
            "estate_eunuchs = { influence_modifier = { desc = focused influence = 5 } }",
        ),
    ]);
    let cases = [
        (Kind::GovernmentRank, "3", "Empire"),
        (
            Kind::DefenderOfFaith,
            "defender_of_faith_1",
            "Defender of the Faith",
        ),
        (
            Kind::AncestorPersonality,
            "ancestor_merchant_personality",
            "Merchant",
        ),
        (
            Kind::ImperialReform,
            "reichsreform",
            "Call for Reichsreform",
        ),
        (Kind::Estate, "estate_eunuchs", "Inward and Focus"),
    ];
    for (kind, name, label) in cases {
        assert_eq!(row(&catalog, kind, name).label(), label);
    }

    let levels = rows(&catalog, Kind::Technology, "mil");
    let labels = levels.iter().map(|x| x.label()).collect::<Vec<_>>();
    assert_eq!(labels, vec!["", "Medieval Military"]);
}

struct Found<'c> {
    catalog: &'c ModifierCatalog,
    index: usize,
    entries: String,
}

impl Found<'_> {
    fn row(&self) -> &Row {
        &self.catalog.rows[self.index]
    }

    fn label(&self) -> &str {
        &self.row().label
    }

    fn subject(&self) -> &str {
        &self.catalog.subjects[usize::from(self.row().subject)]
    }

    fn program(&self) -> String {
        program(&self.catalog.conditions, u32::from(self.row().condition))
    }

    fn root(&self) -> ConditionScope {
        self.catalog.conditions.scopes[usize::from(self.row().condition)]
    }

    fn range(&self) -> Option<(i32, i32)> {
        let arg = self
            .catalog
            .scale_args
            .iter()
            .find(|x| x.row as usize == self.index)?;
        Some((arg.start, arg.end))
    }
}

fn rows<'c>(catalog: &'c ModifierCatalog, kind: Kind, name: &str) -> Vec<Found<'c>> {
    catalog
        .rows
        .iter()
        .enumerate()
        .filter(|(_, row)| row.kind == kind && row.name == name)
        .map(|(index, row)| {
            let end = catalog
                .rows
                .get(index + 1)
                .map_or(catalog.entries.len(), |next| next.entry_start as usize);
            let entries = catalog.entries[row.entry_start as usize..end]
                .iter()
                .map(|(key, value)| format!("{}={value}", catalog.keys[usize::from(*key)]))
                .collect::<Vec<_>>();
            Found {
                catalog,
                index,
                entries: entries.join(" "),
            }
        })
        .collect()
}

fn row<'c>(catalog: &'c ModifierCatalog, kind: Kind, name: &str) -> Found<'c> {
    let mut rows = rows(catalog, kind, name);
    assert_eq!(rows.len(), 1, "{name}");
    rows.remove(0)
}

#[test]
fn test_ideas_technology_and_privileges() {
    let catalog = catalog(&[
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
            technology = { year = 1444 land_morale = 2 combat_width = 15 enable = cavalry }
            technology = { year = 1453 military_tactics = 0.25 }",
        ),
        (
            "common/estates/00_nobles.txt",
            "estate_nobles = { base_influence = 10 privileges = { estate_nobles_land_rights }
                influence_modifier = { desc = western_tech trigger = { ai = yes } influence = 5 } }",
        ),
        (
            "common/estate_privileges/00_privileges.txt",
            "estate_nobles_land_rights = {
                loyalty = 0.05
                influence = 0.05
                cooldown_years = 0.00001
                max_absolutism = -5
                conditional_modifier = {
                    trigger = { has_country_flag = halved }
                    modifier = { max_absolutism = 1 }
                }
                conditional_modifier = {
                    trigger = { always = yes }
                    modifier = { development_cost = -0.1 }
                }
            }",
        ),
        (
            "common/policies/00_policies.txt",
            "some_policy = { monarch_power = MIL combat_width = 1 may_refill_garrison = yes ai_weight = 2 }",
        ),
    ]);

    let ideas = rows(&catalog, Kind::Idea, "aristocracy_ideas");
    let parts = ideas
        .iter()
        .map(|x| (x.row().part, x.row().role, x.label(), x.entries.as_str()))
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
        ideas[1].program(),
        "HasGovernmentAttribute:enables_aristocratic_idea_group"
    );

    // A technology's morale is the base that other morale modifiers scale,
    // and its values are not evidence of modifiers elsewhere: the policy's
    // `combat_width` is dropped, while its localized modifier is kept.
    let levels = rows(&catalog, Kind::Technology, "mil");
    let levels = levels
        .iter()
        .map(|x| (x.row().part, x.entries.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(
        levels,
        vec![
            (0, "base_land_morale=20000 combat_width=150000"),
            (1, "military_tactics=2500")
        ]
    );
    assert_eq!(
        row(&catalog, Kind::Policy, "some_policy").entries,
        "may_refill_garrison=10000"
    );

    // A privilege's influence and loyalty percentages become points, an
    // unmodeled field's precision does not matter, and an always true
    // condition is no condition
    let privilege = rows(&catalog, Kind::EstatePrivilege, "estate_nobles_land_rights");
    let summary = privilege
        .iter()
        .map(|x| (x.program(), x.entries.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(
        summary,
        vec![
            (
                String::new(),
                "max_absolutism=-50000 estate_influence=50000 estate_loyalty=50000"
            ),
            (
                String::from("HasCountryFlag:halved"),
                "max_absolutism=10000"
            ),
            (String::new(), "development_cost=-1000"),
        ]
    );
    assert_eq!(privilege[0].label(), "Nobility Land Rights");

    let estate = rows(&catalog, Kind::Estate, "estate_nobles");
    let estate = estate
        .iter()
        .map(|x| (x.label(), x.entries.as_str()))
        .collect::<Vec<_>>();
    assert_eq!(
        estate,
        vec![
            ("Nobility", "estate_influence=100000"),
            ("Western Technology Group", "estate_influence=50000"),
        ]
    );

    let development_cost = catalog.keys.iter().position(|x| x == "development_cost");
    assert_eq!(
        catalog.key_labels[development_cost.unwrap()],
        "Development Cost"
    );
}

#[test]
fn test_scales_scopes_and_subjects() {
    let catalog = catalog(&[
        (
            "common/event_modifiers/00_event_modifiers.txt",
            "janissaries_denied_reward = { discipline = -0.05 is_janissary_modifier = yes }
            harmonized_christian = { stability_cost_modifier = -0.1 }",
        ),
        (
            "common/religions/00_religion.txt",
            "christian = { harmonized_modifier = harmonized_christian
                catholic = { country = { tolerance_own = 1 }
                    papacy = { harsh = { tolerance_own = 1 }
                        concessions = { first_concession = {
                            harsh = { tolerance_own = 1 } concilatory = { tolerance_heretic = 2 } } } } } }",
        ),
        (
            "common/custom_ideas/00_custom_ideas.txt",
            "dip_ideas = { category = DIP custom_idea_transport_power = {
                transport_power = 0.1 level_cost_1 = 5 max_level = 4 default = 2 chance = { factor = 1 } } }",
        ),
        (
            "common/professionalism/00_professionalism.txt",
            "refill_garrison_modifier = { army_professionalism = 0.4 marker_sprite = GFX_x
                trigger = { always = yes } may_refill_garrison = yes }",
        ),
        (
            "common/estate_crown_land/00_bonuses.txt",
            "bonus = { key = crown_land_level_0 range_from = -100.0 range_to = 1.0
                modifier = { max_absolutism = -50 } }",
        ),
        (
            "common/government_mechanics/00_mechanics.txt",
            "blood_mechanic = { powers = { blood = { min = -100 max = 150
                scaled_modifier = { start_value = 90 modifier = { land_morale = 0.1 } }
                reverse_scaled_modifier = { start_value = -100 end_value = 0 modifier = { land_morale = 0.1 } }
                range_modifier = { modifier = { max_absolutism = 5 } } } } }",
        ),
        (
            "common/parliament_issues/00_issues.txt",
            "issue = { scale_estate_influence = estate_nobles
                influence_scaled_modifier = { land_morale = 0.1 } }",
        ),
        (
            "common/government_reforms/00_reforms.txt",
            "assimilation = { assimilation_cultures = { altaic = { land_morale = 0.1 effect = { x = y } } } }",
        ),
        (
            "common/buildings/00_buildings.txt",
            "manufactory = { modifier = { trade_goods_size = 1.0 } }
            wharf = { manufactory = { naval_supplies } }
            soldier_households = { manufactory = { all } bonus_manufactory = { grain fish }
                modifier = { local_manpower = 0.75 } bonus_modifier = { local_manpower = 0.75 } }",
        ),
        (
            "common/centers_of_trade/00_centers_of_trade.txt",
            "market_town = { level = 2 type = inland
                province_modifiers = { local_development_cost = -0.05 } }",
        ),
        (
            "common/great_projects/00_great_projects.txt",
            "potosi = { can_use_modifiers_trigger = { has_owner_religion = yes }
                tier_1 = { province_modifiers = { trade_goods_size = 1 }
                    conditional_modifier = { trigger = { owner = { ai = yes } }
                        modifier = { trade_goods_size = 1 inflation_reduction = 0.02 } } } }",
        ),
        (
            "common/advisortypes/00_advisortypes.txt",
            "philosopher = { monarch_power = ADM land_morale = 0.1
                skill_scaled_modifier = { trigger = { owner = { ai = yes } }
                    modifier = { development_cost = -0.02 } } }",
        ),
        (
            "map/terrain.txt",
            "categories = { farmlands = { supply_limit = 10 local_development_cost = -0.05 } }",
        ),
    ]);

    let prestige = row(&catalog, Kind::StaticModifier, "prestige");
    assert_eq!(prestige.row().scale, Scale::Engine);

    let janissaries = row(&catalog, Kind::EventModifier, "janissaries_denied_reward");
    assert_eq!(
        (janissaries.row().scope, janissaries.subject()),
        (Scope::Unit, "janissary")
    );

    let harmonized = row(&catalog, Kind::HarmonizedReligion, "christian");
    assert_eq!(
        (harmonized.subject(), harmonized.entries.as_str()),
        ("harmonized_christian", "stability_cost_modifier=-1000")
    );
    let concession = rows(&catalog, Kind::CouncilConcession, "first_concession");
    let roles = concession.iter().map(|x| x.row().role).collect::<Vec<_>>();
    assert_eq!(roles, vec![Role::Harsh, Role::Conciliatory]);
    assert_eq!(
        row(&catalog, Kind::CouncilPosition, "harsh").entries,
        "tolerance_own=10000"
    );

    let custom = row(&catalog, Kind::CustomIdea, "custom_idea_transport_power");
    assert_eq!(custom.entries, "transport_power=1000");

    let professionalism = row(&catalog, Kind::Professionalism, "refill_garrison_modifier");
    assert_eq!(professionalism.program(), "ArmyProfessionalism>=4000");
    assert_eq!(professionalism.entries, "may_refill_garrison=10000");

    let crown_land = row(&catalog, Kind::EstateCrownLand, "crown_land_level_0");
    assert_eq!(crown_land.range(), Some((-1_000_000, 10_000)));
    let blood = rows(&catalog, Kind::GovernmentMechanic, "blood");
    let ranges = blood
        .iter()
        .map(|x| (x.row().scale, x.range()))
        .collect::<Vec<_>>();
    assert_eq!(
        ranges,
        vec![
            (Scale::GovernmentPower, Some((900_000, 1_000_000))),
            (Scale::GovernmentPowerReverse, Some((-1_000_000, 0))),
            (Scale::GovernmentPowerRange, Some((0, 1_000_000))),
        ]
    );

    assert_eq!(
        row(&catalog, Kind::ParliamentIssue, "issue").subject(),
        "estate_nobles"
    );
    let assimilation = row(&catalog, Kind::GovernmentReform, "assimilation");
    assert_eq!(
        (assimilation.row().role, assimilation.subject()),
        (Role::Assimilation, "altaic")
    );

    let wharf = row(&catalog, Kind::Building, "wharf");
    assert_eq!(
        (wharf.row().role, wharf.entries.as_str()),
        (Role::Manufactory, "trade_goods_size=10000")
    );
    let households = rows(&catalog, Kind::Building, "soldier_households");
    let households = households
        .iter()
        .map(|x| (x.row().role, x.program(), x.root()))
        .collect::<Vec<_>>();
    assert_eq!(
        households,
        vec![
            (Role::Base, String::new(), ConditionScope::Country),
            (
                Role::Base,
                String::from("TradeGoods:grain TradeGoods:fish Or(2)"),
                ConditionScope::Province
            ),
        ]
    );

    let market = row(&catalog, Kind::CenterOfTrade, "market_town");
    assert_eq!(
        (market.row().part, market.program()),
        (2, String::from("HasPort Not(1)"))
    );

    let potosi = rows(&catalog, Kind::GreatProject, "potosi");
    let potosi = potosi
        .iter()
        .map(|x| (x.row().part, x.row().scope, x.program(), x.root()))
        .collect::<Vec<_>>();
    assert_eq!(
        potosi,
        vec![
            (
                1,
                Scope::Province,
                String::from("HasOwnerReligion"),
                ConditionScope::Province
            ),
            (
                1,
                Scope::Any,
                String::from("HasOwnerReligion EnterOwner Ai ExitScope And(2)"),
                ConditionScope::Province
            ),
        ]
    );

    let philosopher = rows(&catalog, Kind::Advisor, "philosopher");
    assert_eq!(
        (philosopher[1].row().scale, philosopher[1].root()),
        (Scale::AdvisorSkill, ConditionScope::Advisor)
    );

    let farmlands = row(&catalog, Kind::Terrain, "farmlands");
    assert_eq!(
        farmlands.entries,
        "local_development_cost=-500 base_supply_limit=100000"
    );
}
