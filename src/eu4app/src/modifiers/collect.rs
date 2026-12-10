//! Collectors: one function per kind of source that reads where the save
//! keeps the source and adds its active rows, scaled by what the save
//! records. This is the only code that knows the layout of the save.

use super::{
    Certainty, Contribution, ISOLATIONISM, ModifierResolver, ORTHODOX_ICONS, Scope, TRADE_GOODS,
    Truth, climate_name, fixed, terrain_names,
};
use eu4game::modifiers::{
    MODIFIER_VALUE_SCALE, ModifierRole, ModifierRow, ModifierScale, ModifierScope,
    ModifierSourceKind as Kind, ScaleArg,
};
use eu4save::{
    CountryTag, ProvinceId,
    models::{Country, Estate, GameDifficulty, Province},
};
use std::collections::HashSet;

/// A scale of one, in ten-thousandths
const ONE: i32 = MODIFIER_VALUE_SCALE;

/// A save quantity in percent as a scale, like prestige 50 as one half
fn percent(value: f32) -> i32 {
    fixed(value / 100.0)
}

fn countrywide(row: &ModifierRow) -> bool {
    matches!(row.scope(), ModifierScope::Country | ModifierScope::Any)
}

fn local(row: &ModifierRow) -> bool {
    matches!(row.scope(), ModifierScope::Province | ModifierScope::Any)
}

/// The tiered scale of `development_scaled`: each level from 10 adds a
/// tenth of the level, rounded down, so 10 is 1, 19 is 10, and 20 is 12.
/// Development stops counting at 1000, as edited saves can have billions
/// and costs are at their maximum well before.
pub(crate) fn development_scaled(development: i32) -> i32 {
    (10..=development.min(1000))
        .map(|level| level / 10)
        .sum::<i32>()
        * ONE
}

/// The technology groups that are `is_primitive` in common/technology.txt
const PRIMITIVE_GROUPS: [&str; 6] = [
    "north_american",
    "mesoamerican",
    "south_american",
    "andean",
    "aboriginal_tech",
    "polynesian_tech",
];

/// Custom ideas by their position in common/custom_ideas, which the save
/// tells them by: those that add to a resolved stat and whose position is
/// the same from 1.29 to 1.37
const CUSTOM_IDEAS: [(u16, &str); 7] = [
    (4, "custom_idea_missionaries"),
    (9, "custom_idea_development_cost"),
    (43, "custom_idea_merchants"),
    (44, "custom_idea_colonists"),
    (45, "custom_idea_diplomats"),
    (227, "custom_all_power_cost"),
    (306, "custom_development_cost_modifier"),
];

/// The static modifiers of a subject, and of its overlord, by the type of
/// the subject: `modifier_subject` and `modifier_overlord` of
/// common/subject_types. Those with a trigger are not modeled.
fn subject_statics(kind: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match kind {
        "vassal" | "client_vassal" | "incorporated_vassal" => {
            (&["subject_nation", "vassal_nation"], &["vassal_subject"])
        }
        "hereditary_pronoia_subject_type" | "pronoia_subject_type" => (
            &["subject_nation", "vassal_nation", "pronoia_base_modifiers"],
            &["vassal_subject", "pronoia_base_overlord_modifiers"],
        ),
        "soyurghal_subject_type" => (
            &[
                "subject_nation",
                "vassal_nation",
                "soyurghal_base_modifiers",
            ],
            &["vassal_subject", "soyurghal_base_overlord_modifiers"],
        ),
        "march" | "client_march" => (&["subject_nation", "march_bonus"], &["march_subject"]),
        "appanage" => (&["appanage_subject"], &["appanage_overlord"]),
        "eyalet" | "core_eyalet" => (&["eyalet_modifier"], &[]),
        "colony" | "european_colony" => (&["subject_nation"], &["large_colonial_nation"]),
        "crown_colony" => (
            &["subject_nation", "crown_colony_subject"],
            &["crown_colony_overlord"],
        ),
        "private_enterprise" => (
            &["subject_nation", "private_enterprise_subject"],
            &["private_enterprise_overlord"],
        ),
        "self_governing_colony" => (
            &["subject_nation", "self_governing_colony_subject"],
            &["self_governing_colony_overlord"],
        ),
        "trade_protectorate" => (
            &["trade_protectorate_subject_modifier"],
            &["trade_protectorate_overlord_modifier"],
        ),
        "tributary_state" | "cultural_sphere_of_influence_subject" => (&[], &[]),
        _ => (&["subject_nation"], &[]),
    }
}

/// Whether a type of subject is a colonial nation, whose overlord gets its
/// modifier once the colony has ten cities. The trigger is only on
/// colonies without a charter, but the merchants of overlords say that it
/// holds for all of them.
fn is_colony(kind: &str) -> bool {
    matches!(
        kind,
        "colony"
            | "european_colony"
            | "crown_colony"
            | "private_enterprise"
            | "self_governing_colony"
    )
}

/// Collects the contributions of the rows that a scope has.
struct Sink<'a, 'w, 'g> {
    resolver: &'a ModifierResolver<'w, 'g>,
    scope: Scope<'w>,
    out: Vec<Contribution>,
}

impl<'g> Sink<'_, '_, 'g> {
    /// Add a row's entries times a scale in ten-thousandths, unless its
    /// condition is false in the sink's scope.
    fn add(&mut self, row: ModifierRow<'g>, scale: i32) {
        self.add_as(row, scale, Certainty::Certain);
    }

    fn add_as(&mut self, row: ModifierRow<'g>, scale: i32, certainty: Certainty) {
        let certainty = match row.condition() {
            None => certainty,
            Some(condition) => {
                let program = self.resolver.catalog().condition(condition);
                match self.resolver.evaluate(program, self.scope) {
                    Truth::False => return,
                    Truth::True => certainty,
                    Truth::Unknown => Certainty::Uncertain,
                }
            }
        };
        self.add_unconditionally(row, scale, certainty);
    }

    /// Add a row whose condition the game does not check at this point,
    /// like the trigger of an idea group that a country already has.
    fn add_unconditionally(&mut self, row: ModifierRow<'g>, scale: i32, certainty: Certainty) {
        // Modifiers of some units only, like janissaries
        if row.scope() == ModifierScope::Unit {
            return;
        }
        for entry in row.entries() {
            let value = if scale == ONE {
                entry.value
            } else {
                // The fixed point of the game has three decimals
                let product = i64::from(entry.value) * i64::from(scale) / i64::from(ONE);
                (product / 10 * 10) as i32
            };
            if value != 0 {
                self.out.push(Contribution {
                    row: row.id(),
                    key: entry.key,
                    value,
                    certainty,
                });
            }
        }
    }

    /// Keep the keys for a province, or those for a country, of a row since
    /// `start` that mixes them
    fn keep_mixed(&mut self, start: usize, row: ModifierRow<'g>, province: bool) {
        if row.scope() == ModifierScope::Any {
            self.keep(start, province);
        }
    }

    /// Keep the keys for a province, or those for a country, since `start`
    fn keep(&mut self, start: usize, province: bool) {
        let catalog = self.resolver.catalog();
        let added = self.out.split_off(start);
        self.out.extend(added.into_iter().filter(|x| {
            let key = catalog.key_name(x.key);
            let of_province = key.starts_with("local_")
                || key.starts_with("province_")
                || [
                    "allowed_num_of_buildings",
                    // SUN_symposium_modifier gives it to every province of a
                    // country, so it can't add up for the owner
                    "development_cost",
                    "tax_income",
                    "trade_goods_size",
                    "trade_goods_size_modifier",
                ]
                .contains(&key);
            of_province == province
        }));
    }

    /// Add the unscaled rows of a source that pass a filter
    fn source(&mut self, kind: Kind, name: &str, filter: impl Fn(&ModifierRow) -> bool) {
        for row in self.resolver.catalog().source(kind, name) {
            if filter(&row) && row.scale() == ModifierScale::None {
                self.add(row, ONE);
            }
        }
    }

    /// Add a static modifier, which the game applies and scales by its own
    /// rules
    fn scaled_static(&mut self, name: &str, scale: i32) {
        for row in self.resolver.catalog().source(Kind::StaticModifier, name) {
            self.add(row, scale);
        }
    }
}

impl<'w, 'g> ModifierResolver<'w, 'g> {
    pub(crate) fn collect_country(
        &self,
        tag: CountryTag,
        country: &'w Country,
    ) -> Vec<Contribution> {
        let mut sink = Sink {
            resolver: self,
            scope: Scope::Country(tag, country),
            out: Vec::new(),
        };
        self.country_statics(&mut sink, tag, country);
        self.country_modifiers_of_events(&mut sink, country);
        self.triggered_modifiers(&mut sink, country);
        self.technologies(&mut sink, country);
        self.ideas(&mut sink, country);
        self.government(&mut sink, country);
        self.advisors(&mut sink, country);
        self.ruler_personalities(&mut sink, country);
        self.religion(&mut sink, tag, country);
        self.institutions(&mut sink, country);
        self.hegemonies(&mut sink, tag);
        self.empires(&mut sink, tag, country);
        self.country_monuments(&mut sink, tag);
        self.trade_company_owner(&mut sink, tag);
        self.owner_of_triggered(&mut sink, tag);

        for ability in &country.active_age_abilities {
            sink.source(Kind::AgeAbility, ability, countrywide);
        }
        for &goods in &country.traded_bonus {
            if let Some(goods) = TRADE_GOODS.get(usize::from(goods)) {
                sink.source(Kind::TradeGood, goods, |row| {
                    row.role() == ModifierRole::TradingIn
                });
            }
        }
        for disaster in &country.active_disasters {
            sink.source(Kind::Disaster, disaster, countrywide);
        }
        if let Some(doctrine) = &country.naval_doctrine {
            sink.source(Kind::NavalDoctrine, doctrine, countrywide);
        }
        for row in self.catalog().sources(Kind::Professionalism) {
            sink.add(row, ONE);
        }
        self.estates(&mut sink, country);
        sink.out
    }

    /// Static modifiers that the game applies to countries
    fn country_statics(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag, country: &Country) {
        let save = self.ws.query.save();
        sink.scaled_static("base_values", ONE);
        if !country.human {
            sink.scaled_static("ai_nation", ONE);
        }
        let difficulty = match save.game.gameplay_settings.options.difficulty {
            GameDifficulty::VeryEasy => "very_easy",
            GameDifficulty::Easy => "easy",
            GameDifficulty::Normal => "normal",
            GameDifficulty::Hard => "hard",
            GameDifficulty::VeryHard => "very_hard",
        };
        // "All Player nations and subjects" get the bonuses to players, though
        // it is not known whether tributaries do
        let of_player = self.world.subjects.iter().any(|(overlord, subjects)| {
            subjects.iter().any(|(x, _)| *x == tag)
                && self.country(*overlord).is_some_and(|(_, c)| c.human)
        });
        let kind = self.world.subject_types.get(&tag).map(|x| x.as_str());
        let tributary = matches!(kind, Some("tributary_state" | "nahuatl_tributary"));
        let (player, certainty) = match (country.human || of_player, tributary) {
            (false, _) => ("ai", Certainty::Certain),
            (true, true) if !country.human => ("ai", Certainty::Uncertain),
            (true, _) => ("player", Certainty::Certain),
        };
        let name = format!("difficulty_{difficulty}_{player}");
        for row in self.catalog().source(Kind::StaticModifier, &name) {
            sink.add_as(row, ONE, certainty);
        }

        sink.scaled_static("prestige", percent(country.prestige));
        sink.scaled_static("army_tradition", percent(country.army_tradition));
        sink.scaled_static("navy_tradition", percent(country.navy_tradition));
        sink.scaled_static(
            "power_projection",
            percent(country.current_power_projection),
        );
        sink.scaled_static("innovativeness", percent(country.innovativeness));
        sink.scaled_static("absolutism", percent(country.absolutism));
        sink.scaled_static("corruption", percent(country.corruption));

        let at_war = self.world.at_war.contains(&tag);
        sink.scaled_static(if at_war { "war" } else { "peace" }, ONE);
        if country.is_great_power {
            sink.scaled_static("is_great_power", ONE);
        }
        if save.game.empire.as_ref().and_then(|x| x.emperor) == Some(tag) {
            sink.scaled_static("emperor", ONE);
        }
        if let Some(start) = country.golden_era_date {
            let months = 50 * 12 + country.extra_golden_era_months;
            let end = start.add_days(months * 365 / 12);
            if start <= save.meta.date && save.meta.date < end {
                sink.scaled_static("in_golden_era", ONE);
            }
        }

        // Countries of a primitive technology group are primitive until they
        // reform their religion, which takes all of its reforms first. With
        // them, or with a native government, what paid prices show is unclear.
        let primitive = country
            .technology_group
            .as_deref()
            .is_some_and(|x| PRIMITIVE_GROUPS.contains(&x));
        let reforms = || country.active_religious_reform.iter().flat_map(|x| &x.1);
        let native = country
            .government
            .as_ref()
            .is_some_and(|x| x.government == "native");
        let certainty = if !primitive {
            None
        } else if reforms().any(|&x| x == 0) {
            Some(Certainty::Certain)
        } else if native || reforms().next().is_some() {
            Some(Certainty::Uncertain)
        } else {
            None
        };
        if let Some(certainty) = certainty {
            for row in self
                .catalog()
                .source(Kind::StaticModifier, "primitive_nation")
            {
                sink.add_as(row, ONE, certainty);
            }
        }

        if let Some(subject) = self.world.subject_types.get(&tag) {
            for name in subject_statics(subject).0 {
                sink.scaled_static(name, ONE);
            }
        }
        for (subject, kind) in self.world.subjects.get(&tag).into_iter().flatten() {
            let large = || {
                self.country(*subject)
                    .is_some_and(|(_, c)| c.num_of_cities >= 10)
            };
            if is_colony(kind) && !large() {
                continue;
            }
            for name in subject_statics(kind).1 {
                sink.scaled_static(name, ONE);
            }
            // Until 1.33, a charter's modifier was on top of any colony's
            if is_colony(kind) && kind != "colony" && save.meta.savegame_version.second < 33 {
                sink.scaled_static("large_colonial_nation", ONE);
            }
        }

        if let Some(rank) = [1, 2, 3]
            .into_iter()
            .find(|&x| x == country.government_rank)
        {
            sink.source(Kind::GovernmentRank, &rank.to_string(), countrywide);
        }
    }

    /// Event and timed modifiers. Those that saves list can also be static
    /// modifiers, at their full value, and the issues that a parliament passed.
    fn country_modifiers_of_events(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for modifier in &country.modifiers {
            let name = modifier.modifier.as_str();
            let defines = |kind| self.catalog().source(kind, name).next().is_some();
            if defines(Kind::EventModifier) {
                sink.source(Kind::EventModifier, name, countrywide);
            } else if defines(Kind::ParliamentIssue) {
                sink.source(Kind::ParliamentIssue, name, countrywide);
            } else {
                sink.scaled_static(name, ONE);
            }
        }
    }

    /// Triggered modifiers apply while their trigger holds
    fn triggered_modifiers(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for row in self.catalog().sources(Kind::TriggeredModifier) {
            if row.name() != "rapid_collapse_of_society" {
                sink.add(row, ONE);
                continue;
            }
            // The catalog does not model that its trigger ends 25 years after
            // a flag. The morale of regiments shows that it is certain.
            let recent = country.flags.iter().any(|(flag, date)| {
                flag == "european_diseases_struck"
                    && date.days_until(&self.ws.query.save().meta.date) < 25 * 365
            });
            let applies = row.condition().is_none_or(|x| {
                let program = self.catalog().condition(x);
                self.evaluate(program, sink.scope) != Truth::False
            });
            if recent && applies {
                sink.add_unconditionally(row, ONE, Certainty::Certain);
            }
        }
    }

    /// Each technology level up to the country's adds its modifiers
    fn technologies(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        let tech = &country.technology;
        for (category, level) in [
            ("adm", tech.adm_tech),
            ("dip", tech.dip_tech),
            ("mil", tech.mil_tech),
        ] {
            for row in self.catalog().source(Kind::Technology, category) {
                if row.role() == ModifierRole::Base && row.part() <= level {
                    sink.add(row, ONE);
                }
            }
        }
    }

    /// The traditions, the unlocked ideas, and the ambition of a full group
    fn ideas(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for (group, unlocked) in &country.active_idea_groups {
            for row in self.catalog().source(Kind::Idea, group) {
                let active = match row.role() {
                    ModifierRole::Start => true,
                    ModifierRole::Bonus => *unlocked >= 7,
                    _ => row.part() <= *unlocked,
                };
                if active {
                    sink.add_unconditionally(row, ONE, Certainty::Certain);
                }
            }
        }

        // The ideas of a custom nation are seven that each unlock with three
        // others, two traditions, and an ambition
        let unlocked: u8 = country.active_idea_groups.iter().map(|(_, x)| *x).sum();
        for (i, idea) in country.custom_national_ideas.iter().enumerate() {
            let needed = match i {
                0..=6 => 3 * (i as u8 + 1),
                7 | 8 => 0,
                _ => 21,
            };
            let name = CUSTOM_IDEAS.iter().find(|(index, _)| *index == idea.index);
            if let Some((_, name)) = name
                && unlocked >= needed
            {
                for row in self.catalog().source(Kind::CustomIdea, name) {
                    sink.add(row, i32::from(idea.level) * ONE);
                }
            }
        }
    }

    fn government(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for policy in &country.active_policies {
            sink.source(Kind::Policy, &policy.policy, countrywide);
        }

        let Some(government) = &country.government else {
            return;
        };
        for reform in &government.reform_stack.reforms {
            for row in self.catalog().source(Kind::GovernmentReform, reform) {
                if !countrywide(&row) || row.scale() != ModifierScale::None {
                    continue;
                }
                // The save does not tell which cultures are assimilated
                let certainty = match row.role() {
                    ModifierRole::Assimilation => Certainty::Uncertain,
                    _ => Certainty::Certain,
                };
                sink.add_as(row, ONE, certainty);
            }
        }

        for mechanic in &government.mechanics {
            for (power, value) in &mechanic.powers {
                for row in self.catalog().source(Kind::GovernmentMechanic, power) {
                    let Some(ScaleArg { start, end }) = row.scale_arg() else {
                        continue;
                    };
                    let power = fixed(value.power);
                    // The start may be above the end
                    let span = match i64::from(end - start) {
                        0 => 1,
                        span => span,
                    };
                    let progress = (i64::from(power - start) * i64::from(ONE) / span)
                        .clamp(0, i64::from(ONE)) as i32;
                    let scale = match row.scale() {
                        ModifierScale::GovernmentPower => progress,
                        ModifierScale::GovernmentPowerReverse => ONE - progress,
                        ModifierScale::GovernmentPowerRange if (start..=end).contains(&power) => {
                            ONE
                        }
                        _ => continue,
                    };
                    sink.add(row, scale);
                }
            }
        }

        for faction in &country.factions {
            for row in self.catalog().source(Kind::Faction, &faction.kind) {
                sink.add(row, percent(faction.influence));
            }
        }
    }

    /// Privileges, the mood of each estate, and the crown land bonus. The
    /// influence of an estate, which the save does not have, scales some of
    /// them and depends on what all other sources add to it.
    fn estates(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for estate in &country.estates {
            for (privilege, _) in &estate.granted_privileges {
                for row in self.catalog().source(Kind::EstatePrivilege, privilege) {
                    let scale = match row.scale() {
                        ModifierScale::None => ONE,
                        ModifierScale::EstateLandShare => percent(estate.territory),
                        ModifierScale::EstateLoyalty => percent(estate.loyalty),
                        _ => continue,
                    };
                    sink.add(row, scale);
                }
            }
        }

        let influences: Vec<_> = country
            .estates
            .iter()
            .map(|estate| (estate, self.estate_influence(sink, estate)))
            .collect();
        for &(estate, influence) in &influences {
            for (privilege, _) in &estate.granted_privileges {
                for row in self.catalog().source(Kind::EstatePrivilege, privilege) {
                    if row.scale() == ModifierScale::EstateInfluence {
                        sink.add(row, influence);
                    }
                }
            }

            // ESTATE_HAPPY_THRESHOLD and ESTATE_ANGRY_THRESHOLD. Estates of
            // 1.29 get influence from their provinces instead of their land,
            // which is not modeled.
            let reworked = self.ws.query.save().meta.savegame_version.second >= 30;
            let (angry, certainty) = if reworked {
                (30.0, Certainty::Certain)
            } else {
                (40.0, Certainty::Uncertain)
            };
            let mood = match estate.loyalty {
                x if x >= 60.0 => ModifierRole::Happy,
                x if x < angry => ModifierRole::Angry,
                _ => ModifierRole::Neutral,
            };
            // ESTATE_INFLUENCE_LEVEL_1 to 3
            let strength = match influence * 100 / ONE {
                ..20 => ONE / 4,
                20..40 => ONE / 2,
                40..60 => ONE * 3 / 4,
                _ => ONE,
            };
            for row in self.catalog().source(Kind::Estate, &estate._type) {
                if row.role() == mood
                    && row.scale() == ModifierScale::None
                    && row.scope() == ModifierScope::Country
                {
                    sink.add_as(row, strength, certainty);
                }
            }
        }

        for modifier in &country.modifiers {
            for row in self
                .catalog()
                .source(Kind::ParliamentIssue, &modifier.modifier)
            {
                if row.scale() != ModifierScale::EstateInfluence {
                    continue;
                }
                let influence = influences
                    .iter()
                    .find(|(estate, _)| row.subject() == Some(&estate._type));
                if let Some(&(_, influence)) = influence {
                    sink.add(row, influence);
                }
            }
        }

        if !country.estates.is_empty() {
            let crown_land = 100.0 - country.estates.iter().map(|e| e.territory).sum::<f32>();
            let crown_land = fixed(crown_land);
            for row in self.catalog().sources(Kind::EstateCrownLand) {
                let in_range = row
                    .scale_arg()
                    .is_some_and(|arg| arg.start <= crown_land && crown_land < arg.end);
                if in_range {
                    sink.add(row, ONE);
                }
            }
        }
    }

    /// The influence of an estate as a scale, so 1 is 100 influence, from
    /// what the sink has of the estate's country
    fn estate_influence(&self, sink: &Sink<'_, 'w, 'g>, estate: &Estate) -> i32 {
        let catalog = self.catalog();
        let points = |row: ModifierRow| {
            let key = catalog.key("estate_influence");
            let entries = row.entries().filter(move |x| Some(x.key) == key);
            entries.map(|x| x.value / 100).sum::<i32>()
        };

        // Its base, and its own modifiers by their position in the script
        let (base, own): (Vec<_>, Vec<_>) = catalog
            .source(Kind::Estate, &estate._type)
            .filter(|x| points(*x) != 0)
            .partition(|x| x.condition().is_none());
        let active = estate
            .active_influences
            .iter()
            .filter_map(|&i| own.get(usize::try_from(i).ok()?).copied());
        let privileges = estate
            .granted_privileges
            .iter()
            .flat_map(|(name, _)| catalog.source(Kind::EstatePrivilege, name));
        let script: i32 = base
            .into_iter()
            .chain(active)
            .chain(privileges)
            .map(points)
            .sum();

        let save = self.ws.query.save();
        let timed = estate
            .influence_modifiers
            .iter()
            .filter(|x| x.date > save.meta.date)
            .map(|x| percent(x.value))
            .sum::<i32>();
        // ESTATE_INFLUENCE_PER_DEV
        let land = percent(estate.territory) / 2;

        // Keys that depend on the religion, like those of the brahmins, are
        // not modeled
        let name = estate._type.trim_start_matches("estate_");
        let keys = [
            catalog.key(&format!("{name}_influence_modifier")),
            catalog.key("all_estate_influence_modifier"),
        ];
        let modifiers = sink
            .out
            .iter()
            .filter(|x| x.certainty == Certainty::Certain && keys.contains(&Some(x.key)))
            .map(|x| x.value)
            .sum::<i32>();
        (script + timed + land + modifiers).max(0)
    }

    /// Hired advisors, with the modifiers that scale by skill
    fn advisors(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for id in &country.advisors {
            let Some((kind, skill)) = self.world.advisors.get(&id.id) else {
                continue;
            };
            for row in self.catalog().source(Kind::Advisor, kind) {
                let scale = match row.scale() {
                    ModifierScale::AdvisorSkill => i32::from(*skill) * ONE,
                    _ => ONE,
                };
                sink.add(row, scale);
            }
        }
    }

    fn ruler_personalities(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        let Some(ruler) = self.ruler(country) else {
            return;
        };
        for (personality, _) in &ruler.personalities {
            sink.source(Kind::RulerPersonality, personality, countrywide);
        }
    }

    fn religion(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag, country: &Country) {
        let save = self.ws.query.save();
        if let Some(religion) = &country.religion {
            sink.source(Kind::Religion, religion, |row| {
                row.role() == ModifierRole::Base && row.scope() == ModifierScope::Country
            });

            let defender = save
                .game
                .religion_instance_data
                .get(religion)
                .and_then(|x| x.defender);
            if defender == Some(tag) {
                // Tiers by the number of countries of the faith, from
                // common/defender_of_faith
                let countries = self.world.religion_countries.get(religion).copied();
                let tier = match countries.unwrap_or(0) {
                    ..5 => 1,
                    5..10 => 2,
                    10..20 => 3,
                    20..50 => 4,
                    _ => 5,
                };
                let tier = format!("defender_of_faith_{tier}");
                sink.source(Kind::DefenderOfFaith, &tier, |row| {
                    row.role() == ModifierRole::Base
                });
            }
        }
        for (religion, datum) in &save.game.religion_instance_data {
            let Some(papacy) = &datum.papacy else {
                continue;
            };
            if papacy.controller == tag {
                sink.scaled_static("curia_controller", ONE);
            }
            if let Some(bull) = &papacy.golden_bull
                && country.religion.as_ref() == Some(religion)
            {
                sink.source(Kind::GoldenBull, bull, countrywide);
            }
        }
        for &harmonized in &country.harmonized_religions {
            if let Some((religion, _)) = save.game.religions.get(usize::from(harmonized)) {
                sink.source(Kind::HarmonizedReligion, religion, countrywide);
            }
        }
        if let Some(secondary) = &country.secondary_religion {
            sink.source(Kind::Religion, secondary, |row| {
                row.role() == ModifierRole::Secondary
            });
        }
        for (kind, name) in [
            (Kind::ReligiousSchool, &country.religious_school),
            (Kind::PersonalDeity, &country.personal_deity),
            (Kind::FetishistCult, &country.fetishist_cult),
        ] {
            if let Some(name) = name {
                sink.source(kind, name, countrywide);
            }
        }
        for aspect in country.church.iter().flat_map(|x| &x.aspects) {
            sink.source(Kind::ChurchAspect, aspect, countrywide);
        }
        for active in country.fervor.iter().flat_map(|x| &x.actives) {
            sink.source(Kind::Fervor, active, countrywide);
        }
        // Legalism is above zero and mysticism below
        let piety = fixed(country.piety);
        sink.scaled_static("positive_piety", piety.max(0));
        sink.scaled_static("negative_piety", (-piety).max(0));
        if country.religion.as_deref() == Some("orthodox")
            && let Some(icon) = country
                .current_icon
                .and_then(|x| usize::try_from(x).ok())
                .and_then(|x| ORTHODOX_ICONS.get(x))
        {
            sink.source(Kind::OrthodoxIcon, icon, countrywide);
        }
        if country.religion.as_deref() == Some("sikhism") {
            let mut teachings: Vec<_> = country.teachings.iter().collect();
            teachings.sort_unstable();
            teachings.dedup();
            for row in teachings
                .into_iter()
                .flat_map(|x| self.catalog().source(Kind::GuruTeaching, x))
            {
                sink.add_unconditionally(row, ONE, Certainty::Certain);
            }
        }
        if country.religion.as_deref() == Some("confucianism") {
            let harmony = fixed((country.harmony - 50.0) / 50.0);
            sink.scaled_static("high_harmony", harmony.max(0));
            sink.scaled_static("low_harmony", (-harmony).max(0));
        }
        if country.religion.as_deref() == Some("shinto")
            && let Some(level) = usize::try_from(country.isolationism)
                .ok()
                .and_then(|x| ISOLATIONISM.get(x))
        {
            sink.source(Kind::Isolationism, level, countrywide);
        }
    }

    fn institutions(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for (name, embraced) in super::INSTITUTIONS.iter().zip(&country.institutions) {
            if *embraced > 0 {
                sink.source(Kind::Institution, name, countrywide);
            }
        }
    }

    fn hegemonies(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag) {
        let game = &self.ws.query.save().game;
        for (name, hegemon) in [
            ("military_hegemon", &game.military_hegemon),
            ("naval_hegemon", &game.naval_hegemon),
            ("economic_hegemon", &game.economic_hegemon),
        ] {
            let Some(hegemon) = hegemon.as_ref().filter(|x| x.country == tag) else {
                continue;
            };
            for row in self.catalog().source(Kind::Hegemon, name) {
                let scale = match (row.role(), row.scale()) {
                    (ModifierRole::Max, _) if hegemon.progress >= 100.0 => ONE,
                    (ModifierRole::Max, _) => continue,
                    (_, ModifierScale::Hegemony) => percent(hegemon.progress),
                    _ => ONE,
                };
                sink.add(row, scale);
            }
        }
    }

    /// The reforms of the Holy Roman Empire and of the Celestial Empire,
    /// and the decree of the Celestial Emperor
    fn empires(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag, country: &Country) {
        let game = &self.ws.query.save().game;
        if let Some(empire) = &game.empire {
            let emperor = empire.emperor == Some(tag);
            let elector = empire.electors.contains(&tag);
            let member = self
                .ws
                .query
                .save()
                .game
                .provinces
                .get(&country.capital)
                .is_some_and(|p| p.hre);
            for reform in &empire.passed_reforms {
                for row in self.catalog().source(Kind::ImperialReform, reform) {
                    if row.scope() != ModifierScope::Country {
                        continue;
                    }
                    let applies = match row.role() {
                        ModifierRole::Emperor => emperor,
                        ModifierRole::Elector => elector,
                        ModifierRole::Member => member && !emperor,
                        _ => member || emperor,
                    };
                    if !applies {
                        continue;
                    }
                    match row.scale() {
                        // The number of princes is not modeled
                        ModifierScale::PerPrince => {}
                        _ => sink.add(row, ONE),
                    }
                }
            }
        }

        if let Some(celestial) = &game.celestial_empire
            && celestial.emperor == Some(tag)
        {
            for reform in &celestial.passed_reforms {
                sink.source(Kind::ImperialReform, reform, |row| {
                    matches!(row.role(), ModifierRole::Emperor | ModifierRole::Base)
                        && row.scope() == ModifierScope::Country
                });
            }
            if let Some(decree) = &celestial.decree.decree_name {
                sink.source(Kind::Decree, decree, countrywide);
            }
        }
    }

    /// The country modifiers of the monuments in the country's provinces
    fn country_monuments(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag) {
        let provinces = &self.ws.query.save().game.provinces;
        for monument in &self.world.monuments {
            let Some(province) = provinces.get(&monument.province) else {
                continue;
            };
            if province.owner != Some(tag) || monument.tier == 0 {
                continue;
            }
            // The condition of a monument is evaluated in its province
            let scope = std::mem::replace(
                &mut sink.scope,
                Scope::Province(monument.province, province),
            );
            for row in self.catalog().source(Kind::GreatProject, &monument.name) {
                if row.part() == monument.tier && countrywide(&row) {
                    let start = sink.out.len();
                    sink.add(row, ONE);
                    sink.keep_mixed(start, row, false);
                }
            }
            sink.scope = scope;
        }
    }

    /// The modifier of trade company investments to their investor
    fn trade_company_owner(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag) {
        for area in &self.world.areas {
            for (_, investments) in area.investments.iter().filter(|(t, _)| *t == tag) {
                for investment in investments {
                    sink.source(Kind::TradeCompanyInvestment, investment, |row| {
                        row.role() == ModifierRole::Base && row.scope() == ModifierScope::Country
                    });
                }
            }
        }
    }

    /// The triggered modifiers of provinces, which can be for their owner,
    /// like the missionary for owning a holy city
    fn owner_of_triggered(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag) {
        for &id in self.world.triggered.get(&tag).into_iter().flatten() {
            let Some(province) = self.ws.query.save().game.provinces.get(&id) else {
                continue;
            };
            for name in &province.applied_triggered_modifiers {
                for row in self.catalog().source(Kind::ProvinceTriggeredModifier, name) {
                    let start = sink.out.len();
                    sink.add_unconditionally(row, ONE, Certainty::Certain);
                    sink.keep(start, false);
                }
            }
        }
    }

    pub(crate) fn collect_province(
        &self,
        id: ProvinceId,
        province: &'w Province,
        owner: CountryTag,
    ) -> Vec<Contribution> {
        let mut sink = Sink {
            resolver: self,
            scope: Scope::Province(id, province),
            out: Vec::new(),
        };
        let catalog = self.catalog();
        let game_province = self.ws.game.get_province(&id);

        if let Some(game_province) = game_province {
            if let Some(terrain) = terrain_names(game_province.terrain)
                .iter()
                .find(|x| catalog.source(Kind::Terrain, x).next().is_some())
            {
                sink.source(Kind::Terrain, terrain, local);
            }
            sink.scaled_static(climate_name(game_province.climate), ONE);
        }

        if let Some(goods) = &province.trade_goods {
            sink.source(Kind::TradeGood, goods, |row| {
                row.role() == ModifierRole::Base && row.scope() == ModifierScope::Province
            });
        }

        for (building, _) in province.buildings.iter().filter(|(_, built)| **built) {
            sink.source(Kind::Building, building, local);
        }

        let development =
            (province.base_tax + province.base_production + province.base_manpower).floor();
        sink.scaled_static("development", fixed(development));
        sink.scaled_static("development_scaled", development_scaled(development as i32));
        sink.scaled_static("devastation", percent(province.devastation));
        sink.scaled_static(
            "expanded_infrastructure",
            province.expand_infrastructure * ONE,
        );
        if province.is_city {
            sink.scaled_static("city", ONE);
        }
        if province.seat_in_parliament.is_some() {
            sink.scaled_static("seat_in_parliament", ONE);
        }

        for modifier in &province.modifiers {
            let name = modifier.modifier.as_str();
            if catalog.source(Kind::EventModifier, name).next().is_some() {
                sink.source(Kind::EventModifier, name, local);
            } else {
                sink.scaled_static(name, ONE);
            }
        }

        for name in &province.applied_triggered_modifiers {
            for row in catalog.source(Kind::ProvinceTriggeredModifier, name) {
                let start = sink.out.len();
                sink.add_unconditionally(row, ONE, Certainty::Certain);
                sink.keep(start, true);
            }
        }

        self.states(&mut sink, id, owner);
        self.centers_of_trade(&mut sink, id, owner);
        self.province_monuments(&mut sink, id, owner);

        let save = self.ws.query.save();
        if let Some(capital) = self.country(owner).map(|(_, c)| c.capital) {
            if capital == id {
                sink.scaled_static("capital_city", ONE);
            }
            let same_area = self.world.geo(capital).area.is_some()
                && self.world.geo(capital).area == self.world.geo(id).area;
            if same_area {
                sink.scaled_static("in_capital_state", ONE);
            }
        }

        if province.hre
            && let Some(empire) = &save.game.empire
        {
            for reform in &empire.passed_reforms {
                sink.source(Kind::ImperialReform, reform, |row| {
                    row.role() == ModifierRole::Member && row.scope() == ModifierScope::Province
                });
            }
        }

        // The game has a `local_development_cost` for provinces, and some
        // events give them the key of countries: no price tells if it works
        let key = catalog.key("development_cost");
        for x in sink.out.iter_mut().filter(|x| Some(x.key) == key) {
            x.certainty = Certainty::Uncertain;
        }
        sink.out
    }

    /// Prosperity, edicts, holy orders, and trade company investments of
    /// the area of a province
    fn states(&self, sink: &mut Sink<'_, 'w, 'g>, id: ProvinceId, owner: CountryTag) {
        let Some(area) = self.world.area(id) else {
            return;
        };
        if let Some(state) = area.states.iter().find(|x| x.country == owner) {
            sink.scaled_static("in_state", ONE);
            if state.prosperity >= 100.0 {
                sink.scaled_static("prosperity", ONE);
            }
            if let Some(edict) = &state.edict {
                sink.source(Kind::StateEdict, edict, local);
            }
            if let Some(order) = &state.holy_order {
                sink.source(Kind::HolyOrder, order, local);
            }
        }

        let Some(province) = self.ws.query.save().game.provinces.get(&id) else {
            return;
        };
        // Whether those of several investors add up is unknown
        let mut seen = HashSet::new();
        for investment in area.investments.iter().flat_map(|(_, x)| x) {
            let certainty = if seen.insert(investment) {
                Certainty::Certain
            } else {
                Certainty::Uncertain
            };
            for row in self
                .catalog()
                .source(Kind::TradeCompanyInvestment, investment)
            {
                let applies = match row.role() {
                    ModifierRole::Base => true,
                    ModifierRole::CompanyArea => province.active_trade_company,
                    _ => false,
                };
                if applies && row.scope() == ModifierScope::Area {
                    sink.add_as(row, ONE, certainty);
                }
            }
        }
    }

    /// The center of trade of a province, and those of its state. The
    /// coastal and the inland center of a level are alternatives: when
    /// whether the province has a port is unknown, the first is kept as
    /// uncertain.
    fn centers_of_trade(&self, sink: &mut Sink<'_, 'w, 'g>, id: ProvinceId, owner: CountryTag) {
        let provinces = &self.ws.query.save().game.provinces;
        let in_state = self.world.state(id, owner).is_some();
        let state_centers = self
            .world
            .area(id)
            .filter(|_| in_state)
            .map(|area| area.provinces.as_slice())
            .unwrap_or_default()
            .iter()
            .filter(|&&p| p != id)
            .filter_map(|&p| Some((p, provinces.get(&p)?)))
            .filter(|(_, p)| p.owner == Some(owner) && p.center_of_trade > 0);
        let own = provinces
            .get(&id)
            .filter(|p| p.center_of_trade > 0)
            .map(|p| (id, p));

        for (center, province) in own.into_iter().chain(state_centers) {
            let level = province.center_of_trade;
            let scope = if center == id {
                ModifierScope::Province
            } else {
                ModifierScope::State
            };
            let wanted = |row: &ModifierRow| {
                row.part() == level
                    && (row.scope() == scope
                        || (center == id && row.scope() == ModifierScope::State))
            };

            // A coastal and an inland source share each level, with a
            // condition for one or the other
            let scope = Scope::Province(center, province);
            let mut sources: Vec<(&str, Truth)> = Vec::new();
            for row in self.catalog().sources(Kind::CenterOfTrade) {
                if row.part() != level || sources.iter().any(|(name, _)| *name == row.name()) {
                    continue;
                }
                let truth = row.condition().map_or(Truth::True, |x| {
                    self.evaluate(self.catalog().condition(x), scope)
                });
                sources.push((row.name(), truth));
            }
            if let Some(&(name, _)) = sources.iter().find(|(_, x)| *x == Truth::True) {
                for row in self.catalog().source(Kind::CenterOfTrade, name) {
                    if wanted(&row) {
                        sink.add_unconditionally(row, ONE, Certainty::Certain);
                    }
                }
                continue;
            }

            // What the sources that are possible have in common is certain
            sources.retain(|(_, x)| *x == Truth::Unknown);
            let Some((&(name, _), others)) = sources.split_first() else {
                continue;
            };
            let rows = |name| {
                let rows = self.catalog().source(Kind::CenterOfTrade, name);
                rows.filter(wanted)
            };
            for row in rows(name) {
                for entry in row.entries() {
                    let shared = others
                        .iter()
                        .all(|(name, _)| rows(*name).any(|x| x.entries().any(|y| y == entry)));
                    sink.out.push(Contribution {
                        row: row.id(),
                        key: entry.key,
                        value: entry.value,
                        certainty: if shared {
                            Certainty::Certain
                        } else {
                            Certainty::Uncertain
                        },
                    });
                }
            }
        }
    }

    /// Monuments in a province, and those of its owner in its area and
    /// region
    fn province_monuments(&self, sink: &mut Sink<'_, 'w, 'g>, id: ProvinceId, owner: CountryTag) {
        let provinces = &self.ws.query.save().game.provinces;
        let geo = self.world.geo(id);
        for monument in &self.world.monuments {
            if monument.tier == 0 {
                continue;
            }
            let Some(at) = provinces.get(&monument.province) else {
                continue;
            };
            let at_geo = self.world.geo(monument.province);
            let here = monument.province == id;
            let same_owner = at.owner == Some(owner);
            let same_area = geo.area.is_some() && geo.area == at_geo.area;
            let same_region = geo.region.is_some() && geo.region == at_geo.region;
            if !(here || (same_owner && (same_area || same_region))) {
                continue;
            }

            let scope = std::mem::replace(&mut sink.scope, Scope::Province(monument.province, at));
            for row in self.catalog().source(Kind::GreatProject, &monument.name) {
                let applies = match row.scope() {
                    ModifierScope::Province | ModifierScope::Any => here,
                    ModifierScope::Area => same_owner && same_area,
                    ModifierScope::Region => same_owner && same_region,
                    _ => false,
                };
                if applies && row.part() == monument.tier {
                    let start = sink.out.len();
                    sink.add(row, ONE);
                    sink.keep_mixed(start, row, true);
                }
            }
            sink.scope = scope;
        }
    }
}
