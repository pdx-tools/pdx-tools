//! One extractor per source kind. Each reads the files of its directory and
//! adds a row for each part of a source that carries modifiers.

use super::{
    Collector, INCOMPLETE, RawRow, VALUE_SCALE, conditions::word, fixed_point, parse, read_dir,
};
use crate::game_data::game_install::GameFileSource;
use crate::game_data::{
    ConditionOp as Op, ConditionScope as Root, ModifierRole as Role, ModifierScale as Scale,
    ModifierScope as Scope, ModifierSourceKind as Kind,
};
use anyhow::Context as _;
use jomini::{Encoding, Windows1252Encoding, text::syntax::Block};
use std::collections::BTreeMap;

fn decode(data: &[u8]) -> String {
    Windows1252Encoding::new().decode(data).into_owned()
}

/// Call `f` with the name and block of each top-level definition of a
/// directory.
fn each<P: GameFileSource + ?Sized>(
    fs: &P,
    dir: &str,
    mut f: impl FnMut(&str, Block<'_, '_>) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    for (path, data) in read_dir(fs, dir)? {
        let parse = parse(&path, &data)?;
        for field in parse.ast().fields() {
            if let Some(block) = field.value().and_then(|v| v.as_block()) {
                f(&decode(field.key().as_bytes()), block)?;
            }
        }
    }
    Ok(())
}

/// The block of a field of a block.
pub fn sub<'t, 'a>(block: Block<'t, 'a>, key: &[u8]) -> Option<Block<'t, 'a>> {
    block.get(key)?.value()?.as_block()
}

/// The blocks of each field of a block with a key.
pub fn subs<'t, 'a>(block: Block<'t, 'a>, key: &[u8]) -> impl Iterator<Item = Block<'t, 'a>> {
    block
        .fields()
        .filter(move |field| field.key_is(key))
        .filter_map(|field| field.value()?.as_block())
}

/// The named blocks of a block, like the ideas of an idea group.
fn named<'t, 'a>(block: Block<'t, 'a>) -> impl Iterator<Item = (String, Block<'t, 'a>)> {
    block.fields().filter_map(|field| {
        let value = field.value()?.as_block()?;
        Some((decode(field.key().as_bytes()), value))
    })
}

fn number(block: Block<'_, '_>, key: &[u8]) -> anyhow::Result<Option<i32>> {
    let Some(token) = block.get(key).and_then(|f| f.value()?.as_scalar_token()) else {
        return Ok(None);
    };
    fixed_point(&decode(token.as_bytes()))
}

fn scalar(block: Block<'_, '_>, key: &[u8]) -> Option<String> {
    let token = block.get(key)?.value()?.as_scalar_token()?;
    Some(decode(token.as_bytes()))
}

/// Add the rows of a source whose modifiers are in named blocks.
fn blocks<'t, 'a>(
    c: &mut Collector,
    kind: Kind,
    name: &str,
    block: Block<'t, 'a>,
    parts: &[(&[u8], Role, Scope, Scale)],
) -> anyhow::Result<()> {
    for &(key, role, scope, scale) in parts {
        for modifiers in subs(block, key) {
            c.row(kind, name)
                .role(role)
                .scope(scope)
                .scale(scale)
                .modifiers(modifiers)?;
        }
    }
    Ok(())
}

/// Sources whose modifiers are in a `modifier` block of each definition.
fn modifier_blocks<P: GameFileSource + ?Sized>(
    fs: &P,
    c: &mut Collector,
    dir: &str,
    kind: Kind,
    scope: Scope,
) -> anyhow::Result<()> {
    each(fs, dir, |name, block| {
        if c.define(kind, name) {
            blocks(
                c,
                kind,
                name,
                block,
                &[(b"modifier", Role::Base, scope, Scale::None)],
            )?;
        }
        Ok(())
    })
}

/// Sources whose modifiers are among the other fields of each definition.
fn mixed_definitions<P: GameFileSource + ?Sized>(
    fs: &P,
    c: &mut Collector,
    dir: &str,
    kind: Kind,
    scope: Scope,
) -> anyhow::Result<()> {
    each(fs, dir, |name, block| {
        if c.define(kind, name) {
            c.row(kind, name).scope(scope).mixed(block)?;
        }
        Ok(())
    })
}

/// Technology values that are base values: elsewhere the same key is a
/// percentage, like `land_morale`.
const TECHNOLOGY_BASE_KEYS: &[(&[u8], &str)] = &[
    (b"land_morale", "base_land_morale"),
    (b"naval_morale", "base_naval_morale"),
    (b"range", "base_range"),
];

/// Fields of a technology level that are not modifiers.
const TECHNOLOGY_OTHER_KEYS: &[&[u8]] = &[b"year", b"sprite_level"];

/// The condition that a country has any of the operands of an atom
fn any_of(c: &mut Collector, op: Op, operands: &[String]) -> anyhow::Result<u32> {
    let mut words = operands
        .iter()
        .map(|x| Ok(word(op, c.conditions().string(x)?)))
        .collect::<anyhow::Result<Vec<_>>>()?;
    words.push(word(Op::Or, words.len() as u32));
    Ok(c.conditions().add(Root::Country, words))
}

pub fn collect<P: GameFileSource + ?Sized>(fs: &P, c: &mut Collector) -> anyhow::Result<()> {
    let path = "common/technology.txt";
    let data = fs
        .read_file(path)
        .with_context(|| format!("no {path}: {INCOMPLETE}"))?;
    let technology = parse(path, &data)?;
    let groups = technology
        .ast()
        .get(b"groups")
        .and_then(|f| f.value()?.as_block())
        .context("no technology groups")?;
    let primitive = named(groups)
        .filter(|(_, block)| scalar(*block, b"is_primitive").as_deref() == Some("yes"))
        .map(|(group, _)| group)
        .collect::<Vec<_>>();
    let primitive = any_of(c, Op::TechnologyGroup, &primitive)?;

    // The religions and reforms that use karma, ancestors, horde unity, or
    // revolutionary zeal, the only ones these mechanics' modifiers apply to
    let (mut karma, mut ancestors, mut nomads) = (Vec::new(), Vec::new(), Vec::new());
    let mut zealots = Vec::new();
    each(fs, "common/religions", |_, group| {
        for (religion, block) in named(group) {
            if scalar(block, b"uses_karma").as_deref() == Some("yes") {
                karma.push(religion.clone());
            }
            if scalar(block, b"ancestors").as_deref() == Some("yes") {
                ancestors.push(religion);
            }
        }
        Ok(())
    })?;
    each(fs, "common/government_reforms", |reform, block| {
        if scalar(block, b"nomad").as_deref() == Some("yes") {
            nomads.push(reform.to_string());
        }
        if scalar(block, b"uses_revolutionary_zeal").as_deref() == Some("yes") {
            zealots.push(reform.to_string());
        }
        Ok(())
    })?;
    let karma = any_of(c, Op::Religion, &karma)?;
    let ancestors = any_of(c, Op::Religion, &ancestors)?;
    let nomads = any_of(c, Op::HasReform, &nomads)?;
    let zealots = any_of(c, Op::HasReform, &zealots)?;

    // The game applies static modifiers, and scales them, by its own rules
    each(fs, "common/static_modifiers", |name, block| {
        if c.define(Kind::StaticModifier, name) {
            let row = c
                .row(Kind::StaticModifier, name)
                .scope(Scope::Any)
                .scale(Scale::Engine)
                .modifiers(block)?;
            let condition = match name {
                "primitive_nation" => Some(primitive),
                "karma_just_right" | "karma_too_high" | "karma_too_low" => Some(karma),
                "horde_unity" => Some(nomads),
                _ => None,
            };
            if let Some(condition) = condition {
                row.condition(condition);
            }
        }
        Ok(())
    })?;

    // Scaled by revolutionary zeal, of the reforms that use it
    each(fs, "common/revolution", |_, block| {
        let zeal = sub(block, b"zeal_modifiers");
        if let Some(zeal) = zeal.filter(|_| c.define(Kind::Revolution, "revolutionary_zeal")) {
            c.row(Kind::Revolution, "revolutionary_zeal")
                .scope(Scope::Country)
                .scale(Scale::Engine)
                .modifiers(zeal)?
                .condition(zealots);
        }
        Ok(())
    })?;

    each(fs, "common/event_modifiers", |name, block| {
        if c.define(Kind::EventModifier, name) {
            c.row(Kind::EventModifier, name)
                .scope(Scope::Any)
                .modifiers(block)?;
        }
        Ok(())
    })?;

    for (dir, kind, scope, root) in [
        (
            "common/triggered_modifiers",
            Kind::TriggeredModifier,
            Scope::Country,
            Root::Country,
        ),
        (
            "common/province_triggered_modifiers",
            Kind::ProvinceTriggeredModifier,
            Scope::Province,
            Root::Province,
        ),
    ] {
        each(fs, dir, |name, block| {
            if !c.define(kind, name) {
                return Ok(());
            }
            let triggers = [sub(block, b"potential"), sub(block, b"trigger")];
            let triggers = triggers.into_iter().flatten().collect::<Vec<_>>();
            let condition = c.condition(root, &triggers)?;
            c.row(kind, name)
                .scope(scope)
                .condition(condition)
                .mixed(block)?;
            Ok(())
        })?;
    }

    // Idea groups: the start is part 0, each idea is a part in unlock
    // order, and the bonus is part 255.
    each(fs, "common/ideas", |group, block| {
        if !c.define(Kind::Idea, group) {
            return Ok(());
        }
        let trigger = sub(block, b"trigger").into_iter().collect::<Vec<_>>();
        let condition = c.condition(Root::Country, &trigger)?;
        let mut idea = 0u8;
        for (key, ideas) in named(block) {
            let (role, part, label) = match key.as_str() {
                "trigger" | "ai_will_do" => continue,
                "start" => (Role::Start, 0, group.to_string()),
                "bonus" => (Role::Bonus, 255, group.to_string()),
                _ => {
                    idea += 1;
                    (Role::Base, idea, key)
                }
            };
            c.row(Kind::Idea, group)
                .role(role)
                .part(part)
                .label(label)
                .condition(condition)
                .modifiers(ideas)?;
        }
        Ok(())
    })?;

    // A custom idea's fields are its modifier and the costs of its levels
    each(fs, "common/custom_ideas", |_category, block| {
        for (name, idea) in named(block) {
            if c.define(Kind::CustomIdea, &name) {
                c.number(Kind::CustomIdea, &name);
                c.row(Kind::CustomIdea, &name)
                    .scale(Scale::CustomIdeaLevel)
                    .modifiers(idea)?;
            }
        }
        Ok(())
    })?;

    mixed_definitions(fs, c, "common/policies", Kind::Policy, Scope::Country)?;

    // Estate privileges. A privilege's influence and loyalty are
    // percentages that the estate screen adds to the points of estates'
    // influence and loyalty modifiers: they are normalized to those points.
    each(fs, "common/estate_privileges", |name, block| {
        if !c.define(Kind::EstatePrivilege, name) {
            return Ok(());
        }
        let row = c.row(Kind::EstatePrivilege, name).mixed(block)?;
        for (field, key) in [
            (&b"influence"[..], "estate_influence"),
            (b"loyalty", "estate_loyalty"),
        ] {
            if let Some(value) = number(block, field)? {
                let points = value
                    .checked_mul(100)
                    .ok_or_else(|| anyhow::anyhow!("{name}: {key} is out of range"))?;
                row.entry(key, points);
            }
        }
        for part in [&b"benefits"[..], b"penalties"] {
            for modifiers in subs(block, part) {
                row.modifiers(modifiers)?;
            }
        }
        blocks(
            c,
            Kind::EstatePrivilege,
            name,
            block,
            &[(
                b"modifier_by_land_ownership",
                Role::Base,
                Scope::Country,
                Scale::EstateLandShare,
            )],
        )?;
        for (key, scale) in [
            (&b"conditional_modifier"[..], Scale::None),
            (
                b"influence_scaled_conditional_modifier",
                Scale::EstateInfluence,
            ),
            (b"loyalty_scaled_conditional_modifier", Scale::EstateLoyalty),
        ] {
            for conditional in subs(block, key) {
                let trigger = sub(conditional, b"trigger").into_iter().collect::<Vec<_>>();
                let condition = c.condition(Root::Country, &trigger)?;
                if let Some(modifiers) = sub(conditional, b"modifier") {
                    c.row(Kind::EstatePrivilege, name)
                        .scale(scale)
                        .condition(condition)
                        .modifiers(modifiers)?;
                }
            }
        }
        Ok(())
    })?;

    // Estates, with the influence and loyalty modifiers of their screen as
    // points of `estate_influence` and `estate_loyalty`.
    each(fs, "common/estates", |name, block| {
        if !c.define(Kind::Estate, name) {
            return Ok(());
        }
        for privileges in subs(block, b"privileges") {
            for privilege in privileges.values().filter_map(|v| v.as_scalar_token()) {
                let privilege = decode(privilege.as_bytes());
                c.privilege_estates.insert(privilege, name.to_string());
            }
        }
        if let Some(influence) = number(block, b"base_influence")? {
            c.row(Kind::Estate, name)
                .entry("estate_influence", influence);
        }
        blocks(
            c,
            Kind::Estate,
            name,
            block,
            &[
                (
                    b"country_modifier_happy",
                    Role::Happy,
                    Scope::Country,
                    Scale::None,
                ),
                (
                    b"country_modifier_neutral",
                    Role::Neutral,
                    Scope::Country,
                    Scale::None,
                ),
                (
                    b"country_modifier_angry",
                    Role::Angry,
                    Scope::Country,
                    Scale::None,
                ),
                (
                    b"province_modifier_happy",
                    Role::Happy,
                    Scope::Province,
                    Scale::None,
                ),
                (
                    b"province_modifier_neutral",
                    Role::Neutral,
                    Scope::Province,
                    Scale::None,
                ),
                (
                    b"province_modifier_angry",
                    Role::Angry,
                    Scope::Province,
                    Scale::None,
                ),
                (
                    b"land_ownership_modifier",
                    Role::Base,
                    Scope::Country,
                    Scale::EstateLandShare,
                ),
            ],
        )?;
        for (part, field, key) in [
            (
                &b"influence_modifier"[..],
                &b"influence"[..],
                "estate_influence",
            ),
            (b"loyalty_modifier", b"loyalty", "estate_loyalty"),
        ] {
            for modifier in subs(block, part) {
                let Some(value) = number(modifier, field)? else {
                    continue;
                };
                let trigger = sub(modifier, b"trigger").into_iter().collect::<Vec<_>>();
                let condition = c.condition(Root::Country, &trigger)?;
                let label = scalar(modifier, b"desc").unwrap_or_default();
                c.row(Kind::Estate, name)
                    .condition(condition)
                    .label(label)
                    .entry(key, value);
            }
        }
        Ok(())
    })?;

    // Crown land bonuses apply while the crown land share is within
    // [range_from, range_to).
    each(fs, "common/estate_crown_land", |_bonus, block| {
        let (Some(key), Some(from), Some(to)) = (
            scalar(block, b"key"),
            number(block, b"range_from")?,
            number(block, b"range_to")?,
        ) else {
            return Ok(());
        };
        if let Some(modifiers) = sub(block, b"modifier")
            && c.define(Kind::EstateCrownLand, &key)
        {
            c.row(Kind::EstateCrownLand, &key)
                .scale(Scale::CrownLand)
                .range(from, to)
                .modifiers(modifiers)?;
        }
        Ok(())
    })?;

    each(fs, "common/cultures", |name, _| {
        if c.define(Kind::CultureGroup, name) {
            c.number(Kind::CultureGroup, name);
        }
        Ok(())
    })?;
    each(fs, "common/government_reforms", |name, block| {
        if !c.define(Kind::GovernmentReform, name) {
            return Ok(());
        }
        blocks(
            c,
            Kind::GovernmentReform,
            name,
            block,
            &[(b"modifiers", Role::Base, Scope::Country, Scale::None)],
        )?;
        let states_general = |c: &mut Collector, block, condition| {
            for sides in subs(block, b"states_general_mechanic") {
                for (part, (side, modifiers)) in named(sides).enumerate() {
                    let row = c.row(Kind::GovernmentReform, name);
                    row.role(Role::StatesGeneral)
                        .part(u8::try_from(part)?)
                        .subject(&side)
                        .mixed(modifiers)?;
                    if let Some(condition) = condition {
                        row.condition(condition);
                    }
                }
            }
            anyhow::Ok(())
        };
        states_general(c, block, None)?;
        for conditional in subs(block, b"conditional") {
            let allow = sub(conditional, b"allow").into_iter().collect::<Vec<_>>();
            let condition = c.condition(Root::Country, &allow)?;
            c.row(Kind::GovernmentReform, name)
                .condition(condition)
                .mixed(conditional)?;
            states_general(c, conditional, Some(condition))?;
        }
        // The bonus for each culture group that the country has assimilated
        for groups in subs(block, b"assimilation_cultures") {
            for (group, modifiers) in named(groups) {
                anyhow::ensure!(
                    c.defined.contains(&(Kind::CultureGroup, group.clone())),
                    "{name} assimilates an unknown culture group {group}"
                );
                c.row(Kind::GovernmentReform, name)
                    .role(Role::Assimilation)
                    .subject(&group)
                    .label(group.clone())
                    .mixed(modifiers)?;
            }
        }
        Ok(())
    })?;

    mixed_definitions(
        fs,
        c,
        "common/government_ranks",
        Kind::GovernmentRank,
        Scope::Country,
    )?;

    // The powers of government mechanics. Their readme.txt has the defaults of
    // a row's range, which do not depend on the power's minimum and maximum.
    each(fs, "common/government_mechanics", |_mechanic, block| {
        for powers in subs(block, b"powers") {
            for (power, power_block) in named(powers) {
                if !c.define(Kind::GovernmentMechanic, &power) {
                    continue;
                }
                for (key, scale) in [
                    (&b"scaled_modifier"[..], Scale::GovernmentPower),
                    (b"reverse_scaled_modifier", Scale::GovernmentPowerReverse),
                    (b"range_modifier", Scale::GovernmentPowerRange),
                ] {
                    for scaled in subs(power_block, key) {
                        let Some(modifiers) = sub(scaled, b"modifier") else {
                            continue;
                        };
                        let trigger = sub(scaled, b"trigger").into_iter().collect::<Vec<_>>();
                        let condition = c.condition(Root::Country, &trigger)?;
                        let start = number(scaled, b"start_value")?.unwrap_or(0);
                        let end = number(scaled, b"end_value")?.unwrap_or(100 * VALUE_SCALE as i32);
                        c.row(Kind::GovernmentMechanic, &power)
                            .scale(scale)
                            .condition(condition)
                            .range(start, end)
                            .modifiers(modifiers)?;
                    }
                }
            }
        }
        Ok(())
    })?;

    // Great projects: each tier is a part, and the modifiers apply while the
    // province can use them. A conditional modifier mixes province and
    // country modifiers, so its keys decide where it applies.
    each(fs, "common/great_projects", |name, block| {
        if !c.define(Kind::GreatProject, name) {
            return Ok(());
        }
        let can_use = sub(block, b"can_use_modifiers_trigger");
        let condition = c.condition(Root::Province, &can_use.into_iter().collect::<Vec<_>>())?;
        for tier in 0..=3u8 {
            let Some(tier_block) = sub(block, format!("tier_{tier}").as_bytes()) else {
                continue;
            };
            for (key, scope) in [
                (&b"province_modifiers"[..], Scope::Province),
                (b"area_modifier", Scope::Area),
                (b"region_modifier", Scope::Region),
                (b"country_modifiers", Scope::Country),
            ] {
                for modifiers in subs(tier_block, key) {
                    c.row(Kind::GreatProject, name)
                        .part(tier)
                        .scope(scope)
                        .condition(condition)
                        .modifiers(modifiers)?;
                }
            }
            for conditional in subs(tier_block, b"conditional_modifier") {
                let triggers = [can_use, sub(conditional, b"trigger")];
                let triggers = triggers.into_iter().flatten().collect::<Vec<_>>();
                let condition = c.condition(Root::Province, &triggers)?;
                if let Some(modifiers) = sub(conditional, b"modifier") {
                    c.row(Kind::GreatProject, name)
                        .part(tier)
                        .scope(Scope::Any)
                        .condition(condition)
                        .modifiers(modifiers)?;
                }
            }
        }
        Ok(())
    })?;

    // Religions and what they contain: schools, icons, gurus and their
    // teachings
    each(fs, "common/religions", |group_name, group| {
        harmonized(c, group_name, group)?;
        for schools in subs(group, b"religious_schools") {
            for (school, school_block) in named(schools) {
                if c.define(Kind::ReligiousSchool, &school) {
                    c.row(Kind::ReligiousSchool, &school).mixed(school_block)?;
                }
            }
        }
        for (religion, block) in named(group) {
            if sub(block, b"country").is_none() && sub(block, b"province").is_none() {
                continue;
            }
            harmonized(c, &religion, block)?;
            for papacy in subs(block, b"papacy") {
                papal_council(c, papacy)?;
            }
            if !c.define(Kind::Religion, &religion) {
                continue;
            }
            blocks(
                c,
                Kind::Religion,
                &religion,
                block,
                &[
                    (b"country", Role::Base, Scope::Country, Scale::None),
                    (b"province", Role::Base, Scope::Province, Scale::None),
                    (
                        b"country_as_secondary",
                        Role::Secondary,
                        Scope::Country,
                        Scale::None,
                    ),
                ],
            )?;
            for icons in subs(block, b"orthodox_icons") {
                for (icon, icon_block) in named(icons) {
                    if c.define(Kind::OrthodoxIcon, &icon) {
                        c.number(Kind::OrthodoxIcon, &icon);
                        c.row(Kind::OrthodoxIcon, &icon).mixed(icon_block)?;
                    }
                }
            }
            for gurus in subs(block, b"gurus") {
                for (guru, guru_block) in named(gurus) {
                    if !c.define(Kind::Guru, &guru) {
                        continue;
                    }
                    blocks(
                        c,
                        Kind::Guru,
                        &guru,
                        guru_block,
                        &[(b"modifier", Role::Base, Scope::Country, Scale::None)],
                    )?;
                    for teachings in subs(guru_block, b"teachings") {
                        for (teaching, teaching_block) in named(teachings) {
                            if c.define(Kind::GuruTeaching, &teaching) {
                                c.row(Kind::GuruTeaching, &teaching).mixed(teaching_block)?;
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    })?;

    // Church aspects keep their modifiers in a block, but before 1.30 some
    // kept them among the other fields.
    each(fs, "common/church_aspects", |name, block| {
        if !c.define(Kind::ChurchAspect, name) {
            return Ok(());
        }
        match sub(block, b"modifier") {
            Some(modifiers) => c.row(Kind::ChurchAspect, name).modifiers(modifiers)?,
            None => c.row(Kind::ChurchAspect, name).mixed(block)?,
        };
        Ok(())
    })?;

    mixed_definitions(
        fs,
        c,
        "common/personal_deities",
        Kind::PersonalDeity,
        Scope::Country,
    )?;
    mixed_definitions(
        fs,
        c,
        "common/fetishist_cults",
        Kind::FetishistCult,
        Scope::Country,
    )?;

    // Saves list the reforms of a group by their position, and the reforms
    // are for the countries of the group's trigger, like its religion
    each(fs, "common/religious_reforms", |group, block| {
        let trigger = sub(block, b"trigger").into_iter().collect::<Vec<_>>();
        let condition = c.condition(Root::Country, &trigger)?;
        let reforms = named(block).filter(|(name, _)| {
            !matches!(name.as_str(), "trigger" | "can_buy_idea" | "ai_will_do")
        });
        for (position, (reform, reform_block)) in reforms.enumerate() {
            if c.define(Kind::ReligiousReform, &reform) {
                c.row(Kind::ReligiousReform, &reform)
                    .subject(group)
                    .part(u8::try_from(position)?)
                    .condition(condition)
                    .mixed(reform_block)?;
            }
        }
        Ok(())
    })?;

    each(fs, "common/fervor", |name, block| {
        if c.define(Kind::Fervor, name) {
            blocks(
                c,
                Kind::Fervor,
                name,
                block,
                &[(b"effect", Role::Base, Scope::Country, Scale::None)],
            )?;
        }
        Ok(())
    })?;

    let mut levels = Vec::new();
    each(fs, "common/isolationism", |name, block| {
        if c.define(Kind::Isolationism, name) {
            blocks(
                c,
                Kind::Isolationism,
                name,
                block,
                &[(b"modifier", Role::Base, Scope::Country, Scale::None)],
            )?;
            let value = number(block, b"isolation_value")?;
            levels.extend(value.map(|value| (value, name.to_string())));
        }
        Ok(())
    })?;
    levels.retain(|(value, _)| *value >= 0);
    levels.sort_by_key(|(value, _)| *value);
    for (_, name) in levels {
        c.number(Kind::Isolationism, &name);
    }

    each(fs, "common/defender_of_faith", |name, block| {
        if c.define(Kind::DefenderOfFaith, name) {
            blocks(
                c,
                Kind::DefenderOfFaith,
                name,
                block,
                &[
                    (b"modifier", Role::Base, Scope::Country, Scale::None),
                    (
                        b"same_faith_modifier",
                        Role::SameFaith,
                        Scope::Country,
                        Scale::None,
                    ),
                ],
            )?;
        }
        Ok(())
    })?;

    // Advisors: the base modifier, and modifiers scaled by skill whose
    // triggers start in the scope of the advisor
    each(fs, "common/advisortypes", |name, block| {
        if !c.define(Kind::Advisor, name) {
            return Ok(());
        }
        c.row(Kind::Advisor, name).mixed(block)?;
        for scaled in subs(block, b"skill_scaled_modifier") {
            let trigger = sub(scaled, b"trigger").into_iter().collect::<Vec<_>>();
            let condition = c.condition(Root::Advisor, &trigger)?;
            if let Some(modifiers) = sub(scaled, b"modifier") {
                c.row(Kind::Advisor, name)
                    .scale(Scale::AdvisorSkill)
                    .condition(condition)
                    .modifiers(modifiers)?;
            }
        }
        Ok(())
    })?;

    mixed_definitions(
        fs,
        c,
        "common/ruler_personalities",
        Kind::RulerPersonality,
        Scope::Country,
    )?;
    mixed_definitions(
        fs,
        c,
        "common/leader_personalities",
        Kind::LeaderPersonality,
        Scope::Unit,
    )?;
    each(fs, "common/ancestor_personalities", |name, block| {
        if c.define(Kind::AncestorPersonality, name) {
            c.row(Kind::AncestorPersonality, name)
                .scope(Scope::Country)
                .condition(ancestors)
                .mixed(block)?;
        }
        Ok(())
    })?;

    each(fs, "common/ages", |_age, block| {
        for abilities in subs(block, b"abilities") {
            for (ability, ability_block) in named(abilities) {
                if c.define(Kind::AgeAbility, &ability) {
                    blocks(
                        c,
                        Kind::AgeAbility,
                        &ability,
                        ability_block,
                        &[(b"modifier", Role::Base, Scope::Country, Scale::None)],
                    )?;
                }
            }
        }
        Ok(())
    })?;

    each(fs, "common/institutions", |name, block| {
        if c.define(Kind::Institution, name) {
            c.number(Kind::Institution, name);
            blocks(
                c,
                Kind::Institution,
                name,
                block,
                &[(b"bonus", Role::Base, Scope::Country, Scale::None)],
            )?;
        }
        Ok(())
    })?;

    technologies(fs, c)?;

    // Buildings, with the bonus of a manufactory in a province of its goods
    each(fs, "common/buildings", |name, block| {
        if !c.define(Kind::Building, name) {
            return Ok(());
        }
        let label = format!("building_{name}");
        if let Some(modifiers) = sub(block, b"modifier") {
            c.row(Kind::Building, name)
                .scope(Scope::Province)
                .label(label.clone())
                .modifiers(modifiers)?;
        }
        if let (Some(goods), Some(modifiers)) = (
            sub(block, b"bonus_manufactory"),
            sub(block, b"bonus_modifier"),
        ) {
            let mut program = Vec::new();
            for good in goods.values().filter_map(|v| v.as_scalar_token()) {
                let id = c.conditions().string(&decode(good.as_bytes()))?;
                program.push(word(Op::TradeGoods, id));
            }
            if program.len() > 1 {
                program.push(word(Op::Or, program.len() as u32));
            }
            let condition = c.conditions().add(Root::Province, program);
            c.row(Kind::Building, name)
                .scope(Scope::Province)
                .label(label)
                .condition(condition)
                .modifiers(modifiers)?;
        }
        Ok(())
    })?;

    // A manufactory with no modifiers of its own has those of the base
    // `manufactory` building, as wharves have its goods produced
    let manufactory = c.entries_of(Kind::Building, "manufactory");
    each(fs, "common/buildings", |name, block| {
        if name == "manufactory" || sub(block, b"manufactory").is_none() {
            return Ok(());
        }
        if sub(block, b"modifier").is_some() {
            return Ok(());
        }
        let row = c
            .row(Kind::Building, name)
            .role(Role::Manufactory)
            .scope(Scope::Province)
            .label(format!("building_{name}"));
        for (key, value) in &manufactory {
            row.entry(key, *value);
        }
        Ok(())
    })?;

    each(fs, "common/tradegoods", |name, block| {
        if c.define(Kind::TradeGood, name) {
            c.number(Kind::TradeGood, name);
            blocks(
                c,
                Kind::TradeGood,
                name,
                block,
                &[
                    (b"province", Role::Base, Scope::Province, Scale::None),
                    (b"modifier", Role::TradingIn, Scope::Country, Scale::None),
                ],
            )?;
        }
        Ok(())
    })?;

    terrain(fs, c)?;

    // Centers of trade: the level is the part, and the type is a condition
    // on whether the province has a port.
    each(fs, "common/centers_of_trade", |name, block| {
        if !c.define(Kind::CenterOfTrade, name) {
            return Ok(());
        }
        let level = number(block, b"level")?.unwrap_or(0) / VALUE_SCALE as i32;
        let level = u8::try_from(level)?;
        let port = word(Op::HasPort, 0);
        let program = match scalar(block, b"type").as_deref() {
            Some("coastal") => vec![port],
            Some("inland") => vec![port, word(Op::Not, 1)],
            _ => Vec::new(),
        };
        let condition = c.conditions().add(Root::Province, program);
        for (key, scope) in [
            (&b"province_modifiers"[..], Scope::Province),
            (b"state_modifiers", Scope::State),
            (b"global_modifiers", Scope::Country),
        ] {
            for modifiers in subs(block, key) {
                c.row(Kind::CenterOfTrade, name)
                    .part(level)
                    .scope(scope)
                    .condition(condition)
                    .modifiers(modifiers)?;
            }
        }
        Ok(())
    })?;

    modifier_blocks(
        fs,
        c,
        "common/state_edicts",
        Kind::StateEdict,
        Scope::Province,
    )?;
    modifier_blocks(
        fs,
        c,
        "common/holy_orders",
        Kind::HolyOrder,
        Scope::Province,
    )?;

    each(fs, "common/tradecompany_investments", |name, block| {
        if c.define(Kind::TradeCompanyInvestment, name) {
            blocks(
                c,
                Kind::TradeCompanyInvestment,
                name,
                block,
                &[
                    (b"area_modifier", Role::Base, Scope::Area, Scale::None),
                    (
                        b"company_province_area_modifier",
                        Role::CompanyArea,
                        Scope::Area,
                        Scale::None,
                    ),
                    (
                        b"company_region_modifier",
                        Role::CompanyRegion,
                        Scope::Region,
                        Scale::None,
                    ),
                    (
                        b"owner_company_region_modifier",
                        Role::OwnerCompanyRegion,
                        Scope::Region,
                        Scale::None,
                    ),
                    (b"owner_modifier", Role::Base, Scope::Country, Scale::None),
                ],
            )?;
        }
        Ok(())
    })?;

    each(fs, "common/trading_policies", |name, block| {
        if c.define(Kind::TradingPolicy, name) {
            blocks(
                c,
                Kind::TradingPolicy,
                name,
                block,
                &[
                    (
                        b"countries_with_merchant_modifier",
                        Role::MerchantCountries,
                        Scope::Country,
                        Scale::None,
                    ),
                    (
                        b"node_province_modifier",
                        Role::Base,
                        Scope::TradeNode,
                        Scale::None,
                    ),
                ],
            )?;
        }
        Ok(())
    })?;

    each(fs, "common/parliament_issues", |name, block| {
        if !c.define(Kind::ParliamentIssue, name) {
            return Ok(());
        }
        blocks(
            c,
            Kind::ParliamentIssue,
            name,
            block,
            &[(b"modifier", Role::Base, Scope::Country, Scale::None)],
        )?;
        let estate = scalar(block, b"scale_estate_influence");
        for modifiers in subs(block, b"influence_scaled_modifier") {
            let row = c
                .row(Kind::ParliamentIssue, name)
                .scale(Scale::EstateInfluence);
            if let Some(estate) = &estate {
                row.subject(estate);
            }
            row.modifiers(modifiers)?;
        }
        Ok(())
    })?;

    modifier_blocks(fs, c, "common/factions", Kind::Faction, Scope::Country)?;
    modifier_blocks(fs, c, "common/disasters", Kind::Disaster, Scope::Country)?;
    modifier_blocks(fs, c, "common/decrees", Kind::Decree, Scope::Country)?;
    modifier_blocks(
        fs,
        c,
        "common/golden_bulls",
        Kind::GoldenBull,
        Scope::Country,
    )?;
    modifier_blocks(
        fs,
        c,
        "common/federation_advancements",
        Kind::FederationAdvancement,
        Scope::Country,
    )?;
    modifier_blocks(
        fs,
        c,
        "common/flagship_modifications",
        Kind::FlagshipModification,
        Scope::Unit,
    )?;
    modifier_blocks(
        fs,
        c,
        "common/mercenary_companies",
        Kind::MercenaryCompany,
        Scope::Unit,
    )?;

    each(fs, "common/hegemons", |name, block| {
        if c.define(Kind::Hegemon, name) {
            blocks(
                c,
                Kind::Hegemon,
                name,
                block,
                &[
                    (b"base", Role::Base, Scope::Country, Scale::None),
                    (b"scale", Role::Base, Scope::Country, Scale::Hegemony),
                    (b"max", Role::Max, Scope::Country, Scale::None),
                ],
            )?;
        }
        Ok(())
    })?;

    subject_types(fs, c)?;

    each(fs, "common/subject_type_upgrades", |name, block| {
        if c.define(Kind::SubjectTypeUpgrade, name) {
            blocks(
                c,
                Kind::SubjectTypeUpgrade,
                name,
                block,
                &[
                    (
                        b"modifier_subject",
                        Role::Subject,
                        Scope::Country,
                        Scale::None,
                    ),
                    (
                        b"modifier_overlord",
                        Role::Overlord,
                        Scope::Country,
                        Scale::None,
                    ),
                ],
            )?;
        }
        Ok(())
    })?;

    each(fs, "common/imperial_reforms", |name, block| {
        if c.define(Kind::ImperialReform, name) {
            blocks(
                c,
                Kind::ImperialReform,
                name,
                block,
                &[
                    (b"province", Role::Member, Scope::Province, Scale::None),
                    (b"member", Role::Member, Scope::Country, Scale::None),
                    (b"all", Role::Base, Scope::Country, Scale::None),
                    (b"emperor", Role::Emperor, Scope::Country, Scale::None),
                    (b"elector", Role::Elector, Scope::Country, Scale::None),
                    (
                        b"emperor_per_prince",
                        Role::Emperor,
                        Scope::Country,
                        Scale::PerPrince,
                    ),
                    (
                        b"elector_per_prince",
                        Role::Elector,
                        Scope::Country,
                        Scale::PerPrince,
                    ),
                ],
            )?;
        }
        Ok(())
    })?;

    each(fs, "common/naval_doctrines", |name, block| {
        if c.define(Kind::NavalDoctrine, name) {
            blocks(
                c,
                Kind::NavalDoctrine,
                name,
                block,
                &[(b"country_modifier", Role::Base, Scope::Country, Scale::None)],
            )?;
        }
        Ok(())
    })?;

    // Professionalism levels apply from their threshold of army
    // professionalism
    each(fs, "common/professionalism", |name, block| {
        if !c.define(Kind::Professionalism, name) {
            return Ok(());
        }
        let threshold = number(block, b"army_professionalism")?.unwrap_or(0);
        let atom = c
            .conditions()
            .at_least(Op::ArmyProfessionalism, threshold)?;
        let trigger = sub(block, b"trigger").into_iter().collect::<Vec<_>>();
        let condition = c.condition_with(Root::Country, &[atom], &trigger)?;
        c.row(Kind::Professionalism, name)
            .condition(condition)
            .modifiers_except(block, &[b"army_professionalism"])?;
        Ok(())
    })?;

    // Native advancements, before 1.31
    each(fs, "common/native_advancement", |_group, block| {
        for (name, advancement) in named(block) {
            if name != "ai_will_do" && c.define(Kind::NativeAdvancement, &name) {
                c.row(Kind::NativeAdvancement, &name)
                    .modifiers(advancement)?;
            }
        }
        Ok(())
    })?;

    Ok(())
}

/// Technology levels by category. A level's values are kept, but are not
/// evidence that their keys are modifiers elsewhere. Values that are base
/// values, where the same key elsewhere is a percentage, get their own keys.
fn technologies<P: GameFileSource + ?Sized>(fs: &P, c: &mut Collector) -> anyhow::Result<()> {
    for (path, data) in read_dir(fs, "common/technologies")? {
        let parse = parse(&path, &data)?;
        let root = parse.ast();
        let category = root
            .get(b"monarch_power")
            .and_then(|f| f.value()?.as_scalar_token())
            .map(|x| decode(x.as_bytes()).to_lowercase())
            .unwrap_or_else(|| {
                let stem = path.rsplit('/').next().unwrap_or(&path);
                stem.trim_end_matches(".txt").to_string()
            });
        if !c.define(Kind::Technology, &category) {
            continue;
        }

        if let Some(ahead) = root
            .get(b"ahead_of_time")
            .and_then(|f| f.value()?.as_block())
        {
            c.row(Kind::Technology, &category)
                .role(Role::AheadOfTime)
                .label(format!("ahead_of_time_{category}_tech"))
                .modifiers(ahead)?;
        }

        let levels = root
            .fields()
            .filter(|field| field.key_is(b"technology"))
            .filter_map(|field| field.value()?.as_block());
        for (level, block) in levels.enumerate() {
            let level = u8::try_from(level)?;
            let row = c
                .row(Kind::Technology, &category)
                .part(level)
                .label(format!("{category}_tech_cs_{level}_name"));
            for field in block.fields() {
                let key = field.key().as_bytes();
                let Some(token) = field.value().and_then(|v| v.as_scalar_token()) else {
                    continue;
                };
                if TECHNOLOGY_OTHER_KEYS.contains(&key) {
                    continue;
                }
                // Booleans of a technology enable buildings, governments,
                // and actions rather than modify.
                let Some(value) = fixed_point(&decode(token.as_bytes()))? else {
                    continue;
                };
                let key = TECHNOLOGY_BASE_KEYS
                    .iter()
                    .find(|(from, _)| *from == key)
                    .map_or_else(|| decode(key), |(_, to)| to.to_string());
                row.kept(&key, value);
            }
        }
    }
    Ok(())
}

/// The terrain categories of map/terrain.txt
fn terrain<P: GameFileSource + ?Sized>(fs: &P, c: &mut Collector) -> anyhow::Result<()> {
    if !fs.file_exists("map/terrain.txt") {
        return Ok(());
    }
    let path = "map/terrain.txt";
    let data = fs.read_file(path)?;
    let parse = parse(path, &data)?;
    let Some(categories) = parse
        .ast()
        .get(b"categories")
        .and_then(|f| f.value()?.as_block())
    else {
        return Ok(());
    };
    // A terrain's supply limit is the base that the province's supply limit
    // modifiers add to.
    for (name, block) in named(categories) {
        if c.define(Kind::Terrain, &name) {
            let row = c.row(Kind::Terrain, &name).scope(Scope::Province);
            row.mixed_except(block, &[b"supply_limit"])?;
            if let Some(supply) = number(block, b"supply_limit")? {
                row.entry("base_supply_limit", supply);
            }
        }
    }
    Ok(())
}

/// Add a row with a copy of the event or static modifier that a source names,
/// which may be empty
fn copied<'c>(
    c: &'c mut Collector<'_, '_, '_>,
    kind: Kind,
    name: &str,
    modifier: &str,
) -> anyhow::Result<&'c mut RawRow> {
    let source = [Kind::EventModifier, Kind::StaticModifier]
        .into_iter()
        .find(|&kind| c.defined.contains(&(kind, modifier.to_string())))
        .with_context(|| format!("{name} has an unknown modifier {modifier}"))?;
    let entries = c.entries_of(source, modifier);
    let row = c.row(kind, name).subject(modifier).label(modifier);
    for (key, value) in &entries {
        row.entry(key, *value);
    }
    Ok(row)
}

/// The bonus for harmonizing with a religion or group
fn harmonized(c: &mut Collector, name: &str, block: Block<'_, '_>) -> anyhow::Result<()> {
    if let Some(modifier) = scalar(block, b"harmonized_modifier")
        && c.define(Kind::HarmonizedReligion, name)
    {
        copied(c, Kind::HarmonizedReligion, name, &modifier)?;
    }
    Ok(())
}

/// The modifiers of each type of subject nation, with those of the type that
/// it copies
fn subject_types<P: GameFileSource + ?Sized>(fs: &P, c: &mut Collector) -> anyhow::Result<()> {
    #[derive(Clone, Default)]
    struct SubjectType<'t, 'a> {
        /// The cities that a subject needs for its overlord to get modifiers
        cities: i32,
        /// The share of its land force limit that a subject gives its overlord
        forcelimit_to_overlord: i32,
        /// Modifiers with their triggers
        modifiers: Vec<(Role, String, Option<Block<'t, 'a>>)>,
    }

    let files = read_dir(fs, "common/subject_types")?;
    let parses = files
        .iter()
        .map(|(path, data)| parse(path, data))
        .collect::<anyhow::Result<Vec<_>>>()?;
    // The types are all declared as empty blocks before they are defined
    let mut types: BTreeMap<String, SubjectType> = BTreeMap::new();
    for field in parses.iter().flat_map(|parse| parse.ast().fields()) {
        let Some(block) = field.value().and_then(|v| v.as_block()) else {
            continue;
        };
        let name = decode(field.key().as_bytes());
        let mut subject_type = SubjectType::default();
        for field in block.fields() {
            let role = match field.key().as_bytes() {
                b"copy_from" => {
                    let parent = scalar(block, b"copy_from").and_then(|x| types.get(&x));
                    subject_type = parent
                        .with_context(|| format!("{name} copies an unknown subject type"))?
                        .clone();
                    continue;
                }
                b"cities_required_for_bonuses" => {
                    subject_type.cities =
                        number(block, b"cities_required_for_bonuses")?.unwrap_or_default();
                    continue;
                }
                b"forcelimit_to_overlord" => {
                    subject_type.forcelimit_to_overlord =
                        number(block, b"forcelimit_to_overlord")?.unwrap_or_default();
                    continue;
                }
                b"modifier_subject" => Role::Subject,
                b"modifier_overlord" => Role::Overlord,
                _ => continue,
            };
            match field.value().and_then(|v| v.as_block()) {
                Some(block) => {
                    let modifier = scalar(block, b"modifier")
                        .with_context(|| format!("{name} has an unnamed modifier"))?;
                    let trigger = sub(block, b"trigger");
                    subject_type.modifiers.push((role, modifier, trigger));
                }
                // `modifier_subject = clear`
                None => subject_type.modifiers.retain(|(x, ..)| *x != role),
            }
        }
        types.insert(name, subject_type);
    }

    for (name, subject_type) in &types {
        // What the subject gives its overlord needs enough cities
        let mut cities = Vec::new();
        if subject_type.cities > 0 {
            cities.push(
                c.conditions()
                    .at_least(Op::NumOfCities, subject_type.cities)?,
            );
        }
        for (role, modifier, trigger) in &subject_type.modifiers {
            let atoms: &[_] = if *role == Role::Overlord {
                &cities
            } else {
                &[]
            };
            let condition = c.condition_with(Root::Country, atoms, trigger.as_slice())?;
            copied(c, Kind::SubjectType, name, modifier)?
                .role(*role)
                .condition(condition);
        }
        if subject_type.forcelimit_to_overlord != 0 {
            let condition = c.condition_with(Root::Country, &cities, &[])?;
            c.row(Kind::SubjectType, name)
                .role(Role::ToOverlord)
                .condition(condition)
                .kept(
                    "forcelimit_to_overlord",
                    subject_type.forcelimit_to_overlord,
                );
        }
    }
    Ok(())
}

/// The positions and concessions of the papal council
fn papal_council(c: &mut Collector, papacy: Block<'_, '_>) -> anyhow::Result<()> {
    for position in ["harsh", "neutral", "concilatory"] {
        if let Some(modifiers) = sub(papacy, position.as_bytes())
            && c.define(Kind::CouncilPosition, position)
        {
            c.row(Kind::CouncilPosition, position)
                .label(format!("{}_POSITION_TAKEN", position.to_uppercase()))
                .modifiers(modifiers)?;
        }
    }
    for concessions in subs(papacy, b"concessions") {
        for (concession, block) in named(concessions) {
            if !c.define(Kind::CouncilConcession, &concession) {
                continue;
            }
            for (stance, role) in [("harsh", Role::Harsh), ("concilatory", Role::Conciliatory)] {
                if let Some(modifiers) = sub(block, stance.as_bytes()) {
                    c.row(Kind::CouncilConcession, &concession)
                        .role(role)
                        .label(format!("{concession}_{stance}"))
                        .modifiers(modifiers)?;
                }
            }
        }
    }
    Ok(())
}
