//! Collectors: one function per kind of source that reads where the save
//! keeps the source and adds its active rows, scaled by what the save
//! records. This is the only code that knows the layout of the save.

use super::{Certainty, Contribution, ModifierResolver, Scope, Truth, climate_name, fixed};
use eu4game::modifiers::{
    MODIFIER_VALUE_SCALE, ModifierRole, ModifierRow, ModifierScale, ModifierScope,
    ModifierSourceKind as Kind, ScaleArg,
};
use eu4save::{
    CountryTag, Eu4Date, ProvinceId,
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
                let condition = self.resolver.catalog().condition(condition);
                match self.resolver.evaluate(condition, self.scope) {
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
                    until: None,
                });
            }
        }
    }

    /// Set when the contributions since `start` end. Saves date a modifier
    /// that does not end in year -1.
    fn end(&mut self, start: usize, date: Option<Eu4Date>) {
        let today = self.resolver.ws.query.save().meta.date;
        let until = date.filter(|x| *x > today);
        for x in &mut self.out[start..] {
            x.until = until;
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
                    // Autonomy takes its share, like that of buildings
                    "land_forcelimit",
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
        self.government(&mut sink, tag, country);
        self.advisors(&mut sink, country);
        self.ruler_personalities(&mut sink, country);
        self.religion(&mut sink, tag, country);
        self.institutions(&mut sink, country);
        self.hegemonies(&mut sink, tag);
        self.empires(&mut sink, tag, country);
        self.country_monuments(&mut sink, tag);
        // A level 3 port is also good for the navy
        for (&id, province) in &self.ws.query.save().game.provinces {
            if province.owner == Some(tag) {
                self.center_of_trade(&mut sink, id, province, countrywide);
            }
        }
        self.trade_company_owner(&mut sink, tag);
        self.owner_of_triggered(&mut sink, tag);

        for ability in &country.active_age_abilities {
            sink.source(Kind::AgeAbility, ability, countrywide);
        }
        for &goods in &country.traded_bonus {
            // 0 is no goods
            if let Some(i) = usize::from(goods).checked_sub(1)
                && let Some(goods) = self.catalog().numbered(Kind::TradeGood).nth(i)
            {
                sink.source(Kind::TradeGood, goods, |row| {
                    row.role() == ModifierRole::TradingIn
                });
            }
        }
        for disaster in &country.active_disasters {
            sink.source(Kind::Disaster, disaster, countrywide);
        }
        // Only the leader of a federation lists it, but its advancements are
        // for every member
        let countries = self.ws.query.save().game.countries.iter();
        let federations = countries.filter_map(|(_, x)| x.native.as_ref()?.federation.as_ref());
        for federation in federations.filter(|x| x.members.contains(&tag)) {
            for advancement in &federation.advancements {
                sink.source(Kind::FederationAdvancement, advancement, countrywide);
            }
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
        sink.scaled_static("all_nations", ONE);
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
        let kind = self.world.overlords.get(&tag).map(|(_, x)| x.as_str());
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

        let at_war = self.world.enemies.contains_key(&tag);
        sink.scaled_static(if at_war { "war" } else { "peace" }, ONE);
        if country.is_great_power {
            sink.scaled_static("is_great_power", ONE);
        }
        if save.game.empire.as_ref().and_then(|x| x.emperor) == Some(tag) {
            sink.scaled_static("emperor", ONE);
            // Each other member, by the province of its capital
            let provinces = &save.game.provinces;
            let members = save.game.countries.iter().filter(|(member, x)| {
                *member != tag
                    && x.num_of_cities > 0
                    && provinces.get(&x.capital).is_some_and(|p| p.hre)
            });
            let (mut free_cities, mut states) = (0, 0);
            for (_, member) in members {
                let reforms = member.government.as_ref().map(|x| &x.reform_stack.reforms);
                if reforms.is_some_and(|x| x.iter().any(|x| x == "free_city")) {
                    free_cities += 1;
                } else {
                    states += 1;
                }
            }
            sink.scaled_static("free_cities_in_hre", free_cities * ONE);
            sink.scaled_static("states_in_hre", states * ONE);
        }
        // The leader of a league is its first member, and counts as one
        for league in &save.game.trade_leagues {
            match league.members.iter().position(|x| *x == tag) {
                Some(0) => {
                    let members = league.members.len() as i32;
                    sink.scaled_static("scaled_trade_league_leader", members * ONE);
                }
                Some(_) => sink.scaled_static("in_trade_league", ONE),
                None => {}
            }
        }
        if save.game.revolution.as_ref().and_then(|x| x.target) == Some(tag) {
            sink.scaled_static("revolution_target", ONE);
        }
        // From -1 at 0 unity to 1 at 100. The catalog row applies only to hordes
        sink.scaled_static("horde_unity", fixed((country.horde_unity - 50.0) / 50.0));
        // Full at 100 zeal. The catalog row applies only to reforms that use zeal
        for row in self
            .catalog()
            .source(Kind::Revolution, "revolutionary_zeal")
        {
            sink.add(row, percent(country.revolutionary_zeal));
        }
        if country.invasion_nation {
            sink.scaled_static("invasion_nation", ONE);
        }
        // For BANKRUPTCY_DURATION years
        let bankrupt = country.last_bankrupt.map(|x| x.add_days(5 * 365));
        if let Some(end) = bankrupt.filter(|end| save.meta.date < *end) {
            let first = sink.out.len();
            sink.scaled_static("bankruptcy", ONE);
            sink.end(first, Some(end));
        }
        if let Some(start) = country.golden_era_date {
            let months = 50 * 12 + country.extra_golden_era_months;
            let end = start.add_days(months * 365 / 12);
            if start <= save.meta.date && save.meta.date < end {
                let first = sink.out.len();
                sink.scaled_static("in_golden_era", ONE);
                sink.end(first, Some(end));
            }
        }

        // Countries of a primitive technology group are primitive until they
        // reform their religion, which takes all of its reforms first. With
        // them, or with a native government, what paid prices show is unclear.
        let reforms = || country.active_religious_reform.iter().flat_map(|x| &x.1);
        let native = country
            .government
            .as_ref()
            .is_some_and(|x| x.government == "native");
        let certainty = if reforms().any(|&x| x == 0) {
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

        if let Some((_, kind)) = self.world.overlords.get(&tag) {
            sink.source(Kind::SubjectType, kind, |row| {
                row.role() == ModifierRole::Subject
            });
        }
        for (subject, kind) in self.world.subjects.get(&tag).into_iter().flatten() {
            let overlord = ModifierRole::Overlord;
            sink.out
                .extend(self.collect_from_subject(*subject, kind, overlord));
        }

        if let Some(rank) = [1, 2, 3]
            .into_iter()
            .find(|&x| x == country.government_rank)
        {
            sink.source(Kind::GovernmentRank, &rank.to_string(), countrywide);
        }
    }

    /// What a subject's type gives its overlord in a role, like modifiers
    /// or a share of its force limit. The conditions are on the subject,
    /// like the cities of a colony.
    pub(super) fn collect_from_subject(
        &self,
        subject: CountryTag,
        kind: &str,
        role: ModifierRole,
    ) -> Vec<Contribution> {
        let Some((subject, country)) = self.country(subject) else {
            return Vec::new();
        };
        let mut sink = Sink {
            resolver: self,
            scope: Scope::Country(subject, country),
            out: Vec::new(),
        };
        sink.source(Kind::SubjectType, kind, |row| row.role() == role);
        sink.out
    }

    /// Event and timed modifiers. Those that saves list can also be static
    /// modifiers, at their full value, and the issues that a parliament passed.
    fn country_modifiers_of_events(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        for modifier in &country.modifiers {
            let start = sink.out.len();
            let name = modifier.modifier.as_str();
            let defines = |kind| self.catalog().source(kind, name).next().is_some();
            if defines(Kind::EventModifier) {
                sink.source(Kind::EventModifier, name, countrywide);
            } else if defines(Kind::ParliamentIssue) {
                sink.source(Kind::ParliamentIssue, name, countrywide);
            } else {
                sink.scaled_static(name, ONE);
            }
            sink.end(start, modifier.date);
        }
        if let Some(issue) = self.enacted_issue(country) {
            sink.source(Kind::ParliamentIssue, issue, countrywide);
        }
    }

    /// The issue a parliament last passed. Since 1.36 it lasts until the
    /// next one passes, and saves list it apart from the country's
    /// modifiers, where one passed before 1.36 may still be.
    fn enacted_issue<'c>(&self, country: &'c Country) -> Option<&'c str> {
        if self.ws.query.save().meta.savegame_version.second < 36 {
            return None;
        }
        let issue = country
            .parliament
            .as_ref()?
            .enacted_parliament_issue
            .as_deref()?;
        let listed = country.modifiers.iter().any(|x| x.modifier == issue);
        (!listed).then_some(issue)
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
                let condition = self.catalog().condition(x);
                self.evaluate(condition, sink.scope) != Truth::False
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
            if unlocked >= needed
                && let Some(name) = self
                    .catalog()
                    .numbered(Kind::CustomIdea)
                    .nth(usize::from(idea.index))
            {
                for row in self.catalog().source(Kind::CustomIdea, name) {
                    sink.add(row, i32::from(idea.level) * ONE);
                }
            }
        }
    }

    fn government(&self, sink: &mut Sink<'_, 'w, 'g>, tag: CountryTag, country: &Country) {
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
                let certainty = match row.role() {
                    ModifierRole::Assimilation => self.assimilation(&row, tag, country),
                    // The first side, like the statists, is in power below 0
                    // and the second, like the monarchists, above
                    ModifierRole::StatesGeneral => match country.statists_vs_monarchists {
                        0.0 => Some(Certainty::Uncertain),
                        x => ((x > 0.0) == (row.part() == 1)).then_some(Certainty::Certain),
                    },
                    _ => Some(Certainty::Certain),
                };
                if let Some(certainty) = certainty {
                    sink.add_as(row, ONE, certainty);
                }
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

        // Only the faction in power gives its modifiers
        let in_power = country
            .factions
            .iter()
            .max_by(|a, b| a.influence.total_cmp(&b.influence));
        if let Some(faction) = in_power {
            sink.source(Kind::Faction, &faction.kind, countrywide);
        }
    }

    /// Whether a country has the bonus for a culture group. A group is listed
    /// once a country owns all of its provinces, and can stay listed after it
    /// loses some. The envoys of countries that own none show that the bonus
    /// is gone.
    fn assimilation(
        &self,
        row: &ModifierRow,
        tag: CountryTag,
        country: &Country,
    ) -> Option<Certainty> {
        let save = self.ws.query.save();
        let mut owned = save
            .game
            .provinces
            .values()
            .filter(|p| {
                let culture = p.culture.as_deref();
                culture.and_then(|x| self.world.culture_group(x)) == row.subject()
            })
            .map(|p| p.owner == Some(tag));
        if save.meta.savegame_version.second >= 31 {
            // Numbered from 1
            let mut groups = self.catalog().numbered(Kind::CultureGroup).zip(1..);
            let number = groups.find(|(x, _)| Some(*x) == row.subject());
            let assimilated =
                number.is_some_and(|(_, x)| country.assimilated_culture_groups.contains(&x));
            return (assimilated && owned.any(|x| x)).then_some(Certainty::Certain);
        }
        // Earlier saves do not list the groups
        let owned: Vec<_> = owned.collect();
        match (owned.contains(&true), owned.contains(&false)) {
            (true, true) => Some(Certainty::Uncertain),
            (true, false) => Some(Certainty::Certain),
            (false, _) => None,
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

        let issues = country
            .modifiers
            .iter()
            .map(|x| (x.modifier.as_str(), x.date));
        let enacted = self.enacted_issue(country).map(|x| (x, None));
        for (issue, date) in issues.chain(enacted) {
            for row in self.catalog().source(Kind::ParliamentIssue, issue) {
                if row.scale() != ModifierScale::EstateInfluence {
                    continue;
                }
                let influence = influences
                    .iter()
                    .find(|(estate, _)| row.subject() == Some(&estate._type));
                if let Some(&(_, influence)) = influence {
                    let start = sink.out.len();
                    sink.add(row, influence);
                    sink.end(start, date);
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
                // Before 1.30 the tiers were one static modifier
                if self
                    .catalog()
                    .sources(Kind::DefenderOfFaith)
                    .next()
                    .is_none()
                {
                    sink.scaled_static("defender_of_faith", ONE);
                }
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
        // The blessings of Coptic and Zoroastrian countries are church
        // aspects too, which the save lists apart
        let aspects = country.church.iter().flat_map(|x| &x.aspects);
        for aspect in aspects.chain(&country.blessings) {
            sink.source(Kind::ChurchAspect, aspect, countrywide);
        }
        for active in country.fervor.iter().flat_map(|x| &x.actives) {
            sink.source(Kind::Fervor, active, countrywide);
        }
        for (group, passed) in &country.active_religious_reform {
            for row in self.catalog().sources(Kind::ReligiousReform) {
                let position = usize::from(row.part());
                if row.subject() == Some(group) && passed.get(position) == Some(&1) {
                    sink.add(row, ONE);
                }
            }
        }
        for ancestor in &country.ancestors {
            if let Some(personality) = &ancestor.personality {
                sink.source(Kind::AncestorPersonality, personality, countrywide);
            }
        }
        // The thresholds KARMA_TOO_HIGH and KARMA_TOO_LOW. The catalog rows apply
        // only to religions that use karma
        let karma = match country.karma {
            x if x > 33.0 => "karma_too_high",
            x if x < -33.0 => "karma_too_low",
            _ => "karma_just_right",
        };
        sink.scaled_static(karma, ONE);
        // Legalism is above zero and mysticism below
        let piety = fixed(country.piety);
        sink.scaled_static("positive_piety", piety.max(0));
        sink.scaled_static("negative_piety", (-piety).max(0));
        if country.religion.as_deref() == Some("orthodox")
            && let Some(icon) = country
                .current_icon
                .and_then(|x| usize::try_from(x).ok())
                .and_then(|x| self.catalog().numbered(Kind::OrthodoxIcon).nth(x))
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
                .and_then(|x| self.catalog().numbered(Kind::Isolationism).nth(x))
        {
            sink.source(Kind::Isolationism, level, countrywide);
        }
    }

    fn institutions(&self, sink: &mut Sink<'_, 'w, 'g>, country: &Country) {
        let names = self.catalog().numbered(Kind::Institution);
        for (name, embraced) in names.zip(&country.institutions) {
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
            if let Some(terrain) = game_province.terrain {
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
            let start = sink.out.len();
            let name = modifier.modifier.as_str();
            if catalog.source(Kind::EventModifier, name).next().is_some() {
                sink.source(Kind::EventModifier, name, local);
            } else {
                sink.scaled_static(name, ONE);
            }
            sink.end(start, modifier.date);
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
                sink.source(Kind::StateEdict, &edict.which, local);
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

    /// The center of trade of a province, and those of its state
    fn centers_of_trade(&self, sink: &mut Sink<'_, 'w, 'g>, id: ProvinceId, owner: CountryTag) {
        let provinces = &self.ws.query.save().game.provinces;
        let in_state = self.world.state(id, owner).is_some();
        let state = self
            .world
            .area(id)
            .filter(|_| in_state)
            .map(|area| area.provinces.as_slice())
            .unwrap_or_default();
        let others = state.iter().copied().filter(|&p| p != id);
        for center in std::iter::once(id).chain(others) {
            let Some(province) = provinces.get(&center) else {
                continue;
            };
            if province.owner == Some(owner) {
                self.center_of_trade(sink, center, province, |row| match row.scope() {
                    ModifierScope::Province => center == id,
                    ModifierScope::State => true,
                    _ => false,
                });
            }
        }
    }

    /// The rows of a center of trade that pass a filter. Each level has
    /// coastal and inland ones, with conditions on its province.
    fn center_of_trade(
        &self,
        sink: &mut Sink<'_, 'w, 'g>,
        id: ProvinceId,
        province: &'w Province,
        filter: impl Fn(&ModifierRow) -> bool,
    ) {
        let scope = std::mem::replace(&mut sink.scope, Scope::Province(id, province));
        for row in self.catalog().sources(Kind::CenterOfTrade) {
            if row.part() == province.center_of_trade && filter(&row) {
                sink.add(row, ONE);
            }
        }
        sink.scope = scope;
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
