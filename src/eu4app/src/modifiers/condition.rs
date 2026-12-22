//! A three-valued evaluator of the catalog's condition programs. An atom
//! that the save cannot answer is unknown, and so is a conjunction or
//! disjunction that depends on it.

use super::{MODIFIER_VALUE_SCALE, ModifierResolver, fixed};
use eu4game::modifiers::{
    ConditionInstruction, ConditionOp, ConditionOperand, ConditionProgram, ConditionScope,
    ModifierSourceKind as Kind,
};
use eu4save::{
    CountryTag, PdsDate, ProvinceId,
    models::{Country, Province},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Truth {
    False,
    True,
    Unknown,
}

impl From<bool> for Truth {
    fn from(value: bool) -> Self {
        if value { Truth::True } else { Truth::False }
    }
}

/// Combine the values of a connective in Kleene's logic: a known value
/// that decides the result wins over an unknown one. `Not` is a NOR.
fn combine(op: ConditionOp, values: &[Truth]) -> Truth {
    let any = |t| values.contains(&t);
    match op {
        ConditionOp::And if any(Truth::False) => Truth::False,
        ConditionOp::Or if any(Truth::True) => Truth::True,
        ConditionOp::Not if any(Truth::True) => Truth::False,
        _ if any(Truth::Unknown) => Truth::Unknown,
        ConditionOp::Or => Truth::False,
        _ => Truth::True,
    }
}

/// What a condition is evaluated against.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Scope<'w> {
    Country(CountryTag, &'w Country),
    Province(ProvinceId, &'w Province),
    /// An advisor of a country. Every atom in it is unknown.
    Advisor(CountryTag, &'w Country),
    /// Any of the countries that the country of the program has no war or
    /// truce with. The save does not tell which of them it knows, so every
    /// other atom is unknown.
    Stranger,
    /// A scope the program cannot enter, like the owner of an unowned
    /// province. Every atom in it is unknown.
    Invalid,
}

/// The country that ROOT refers to, if any
type Root<'w> = Option<(CountryTag, &'w Country)>;

impl<'g> ModifierResolver<'_, 'g> {
    pub(crate) fn evaluate(&self, program: ConditionProgram<'g>, scope: Scope<'_>) -> Truth {
        let root = match (program.scope(), scope) {
            (ConditionScope::Country, Scope::Country(tag, c)) => Some((tag, c)),
            _ => None,
        };
        // A country's advisors, and the owner of a province's source
        let scope = match (program.scope(), scope) {
            (ConditionScope::Advisor, Scope::Country(tag, c)) => Scope::Advisor(tag, c),
            (ConditionScope::Country, Scope::Province(..)) => self.owner(scope),
            (ConditionScope::Province, Scope::Country(..)) => Scope::Invalid,
            _ => scope,
        };
        let instructions: Vec<_> = program.instructions().collect();
        self.run(&instructions, scope, root)
    }

    fn run(
        &self,
        mut program: &[ConditionInstruction<'g>],
        scope: Scope<'_>,
        root: Root<'_>,
    ) -> Truth {
        let mut stack: Vec<Truth> = Vec::new();
        let mut scopes = vec![scope];
        let mut arg = None;
        while let Some((ins, rest)) = program.split_first() {
            program = rest;
            let scope = *scopes.last().unwrap_or(&Scope::Invalid);
            let value = match ins.op {
                ConditionOp::And | ConditionOp::Or | ConditionOp::Not => {
                    let ConditionOperand::Count(n) = ins.operand else {
                        return Truth::Unknown;
                    };
                    let at = stack.len().saturating_sub(n as usize);
                    combine(ins.op, &stack.split_off(at))
                }
                ConditionOp::EnterOwner => {
                    scopes.push(self.owner(scope));
                    continue;
                }
                ConditionOp::EnterCapital => {
                    let capital = match scope {
                        Scope::Country(_, country) => self.province_scope(country.capital),
                        _ => Scope::Invalid,
                    };
                    scopes.push(capital);
                    continue;
                }
                ConditionOp::ExitScope => {
                    scopes.pop();
                    continue;
                }
                ConditionOp::StringArg => {
                    arg = match ins.operand {
                        ConditionOperand::String(s) => Some(s),
                        _ => None,
                    };
                    continue;
                }
                ConditionOp::AnyCountry
                | ConditionOp::AnyProvince
                | ConditionOp::CrusadeTarget
                | ConditionOp::Overlord
                | ConditionOp::AnySubject
                | ConditionOp::AnyAlly
                | ConditionOp::AnyOwnedProvince => {
                    let body = match ins.operand {
                        ConditionOperand::Count(n) => program.split_at_checked(n as usize),
                        _ => None,
                    };
                    let Some((body, rest)) = body else {
                        return Truth::Unknown;
                    };
                    program = rest;
                    self.quantify(ins.op, body, scope, root)
                }
                _ => self.atom(ins, scope, arg.take(), root),
            };
            stack.push(value);
        }

        match stack.as_slice() {
            [] => Truth::True,
            [value] => *value,
            _ => Truth::Unknown,
        }
    }

    /// Whether the body of a quantifier is true in any of its scopes
    fn quantify(
        &self,
        op: ConditionOp,
        body: &[ConditionInstruction<'g>],
        scope: Scope<'_>,
        root: Root<'_>,
    ) -> Truth {
        let game = &self.ws.query.save().game;
        let dependencies = &game.diplomacy.dependencies;
        let country = |tag| self.country(tag).map(|(tag, c)| Scope::Country(tag, c));
        // The program of a province or an advisor has no ROOT country
        let scopes: &mut dyn Iterator<Item = Scope> = match (op, scope, &root) {
            (ConditionOp::CrusadeTarget, _, Some((_, root))) => {
                let religions = &game.religion_instance_data;
                let religion = root.religion.as_ref().and_then(|x| religions.get(x));
                let papacy = religion.and_then(|x| x.papacy.as_ref());
                let target = papacy.and_then(|x| country(x.crusade_target?));
                &mut target.into_iter()
            }
            (ConditionOp::AnyProvince, _, Some(_)) => {
                let provinces = game.provinces.iter();
                &mut provinces.map(|(id, p)| Scope::Province(*id, p))
            }
            (ConditionOp::AnyCountry, _, Some((tag, _))) => {
                // ROOT surely knows those that it is at war or in a truce with
                let known = [&self.world.enemies, &self.world.truces];
                let tags = known.into_iter().filter_map(|x| x.get(tag)).flatten();
                &mut tags
                    .filter_map(|tag| self.country(*tag))
                    .filter(|(_, c)| c.num_of_cities > 0)
                    .map(|(tag, c)| Scope::Country(tag, c))
                    .chain([Scope::Stranger])
            }
            (ConditionOp::Overlord, Scope::Country(tag, _), _) => {
                let overlords = dependencies.iter().filter(move |x| x.second == tag);
                &mut overlords.filter_map(|x| country(x.first))
            }
            (ConditionOp::AnySubject, Scope::Country(tag, _), _) => {
                let subjects = self.world.subjects.get(&tag).into_iter().flatten();
                &mut subjects.filter_map(|(tag, _)| country(*tag))
            }
            (ConditionOp::AnyAlly, Scope::Country(tag, _), _) => {
                let allies = game.diplomacy.alliances.iter().filter_map(move |x| {
                    if x.first == tag {
                        Some(x.second)
                    } else {
                        (x.second == tag).then_some(x.first)
                    }
                });
                &mut allies.filter_map(country)
            }
            (ConditionOp::AnyOwnedProvince, Scope::Country(tag, _), _) => {
                let provinces = game.provinces.iter();
                let owned = provinces.filter(move |(_, p)| p.owner == Some(tag));
                &mut owned.map(|(id, p)| Scope::Province(*id, p))
            }
            _ => return Truth::Unknown,
        };

        let mut truth = Truth::False;
        for scope in scopes {
            match self.run(body, scope, root) {
                Truth::False => {}
                // ROOT may know none of the strangers
                Truth::True if !matches!(scope, Scope::Stranger) => return Truth::True,
                _ => truth = Truth::Unknown,
            }
        }
        truth
    }

    fn owner<'s>(&'s self, scope: Scope<'s>) -> Scope<'s> {
        match scope {
            Scope::Province(_, province) => province
                .owner
                .and_then(|tag| self.country(tag))
                .map_or(Scope::Invalid, |(tag, c)| Scope::Country(tag, c)),
            Scope::Advisor(tag, country) => Scope::Country(tag, country),
            Scope::Country(..) | Scope::Stranger | Scope::Invalid => Scope::Invalid,
        }
    }

    /// The ruler of a country. History entries of a person are snapshots
    /// of their latest state.
    pub(crate) fn ruler<'c>(&self, country: &'c Country) -> Option<&'c eu4save::models::Monarch> {
        let id = country.monarch.as_ref()?.id;
        country
            .history
            .events
            .iter()
            .rev()
            .filter_map(|(_, event)| event.as_monarch())
            .find(|m| m.id.id == id)
    }

    pub(crate) fn province_scope(&self, id: ProvinceId) -> Scope<'_> {
        self.ws
            .query
            .save()
            .game
            .provinces
            .get(&id)
            .map_or(Scope::Invalid, |p| Scope::Province(id, p))
    }

    fn atom(
        &self,
        ins: &ConditionInstruction<'g>,
        scope: Scope<'_>,
        arg: Option<&str>,
        root: Root<'_>,
    ) -> Truth {
        use ConditionOp as Op;
        let save = self.ws.query.save();
        let string = match ins.operand {
            ConditionOperand::String("ROOT") => {
                let root = root.as_ref();
                let value = match ins.op {
                    Op::ControlledBy | Op::WarWith | Op::TruceWith | Op::WarDefender => {
                        root.map(|(tag, _)| tag.as_str())
                    }
                    Op::Religion => root.and_then(|(_, c)| c.religion.as_deref()),
                    _ => None,
                };
                let Some(value) = value else {
                    return Truth::Unknown;
                };
                value
            }
            ConditionOperand::String(s) => s,
            _ => "",
        };
        let number = match ins.operand {
            ConditionOperand::Number(n) => n,
            _ => 0,
        };
        let province_operand = match ins.operand {
            ConditionOperand::Province(id) => Some(id),
            _ => None,
        };
        let institution = || {
            let mut names = self.catalog.numbered(Kind::Institution);
            names.position(|x| x == string)
        };
        let at_least = |value: f32| Truth::from(fixed(value) >= number);

        // Scope independent atoms
        match ins.op {
            Op::True => return Truth::True,
            Op::False => return Truth::False,
            Op::HasDlc => return save.meta.dlc_enabled.iter().any(|x| x == string).into(),
            Op::CurrentAge => return (save.game.current_age == string).into(),
            Op::IsYear => {
                return Truth::from(i32::from(save.meta.date.year()) * 10_000 >= number);
            }
            Op::HreReformPassed => {
                let passed = save.game.empire.as_ref().map(|x| &x.passed_reforms);
                return passed.is_some_and(|x| x.iter().any(|r| r == string)).into();
            }
            Op::RevolutionTargetExists => {
                let target = save.game.revolution.as_ref().and_then(|x| x.target);
                return target.is_some_and(|x| !x.is_none()).into();
            }
            Op::IsInstitutionEnabled => {
                return match institution() {
                    Some(i) => save.game.institutions.get(i).is_some_and(|&x| x > 0).into(),
                    None => Truth::Unknown,
                };
            }
            _ => {}
        }

        match scope {
            Scope::Stranger => match ins.op {
                Op::WarWith | Op::TruceWith
                    if root.is_some_and(|(tag, _)| tag.as_str() == string) =>
                {
                    Truth::False
                }
                _ => Truth::Unknown,
            },
            Scope::Invalid | Scope::Advisor(..) => Truth::Unknown,
            Scope::Country(tag, country) => {
                let in_capital = |f: &dyn Fn(ProvinceId) -> Truth| f(country.capital);
                match ins.op {
                    Op::Tag => (tag.as_str() == string).into(),
                    Op::WasTag => (tag.as_str() == string
                        || country
                            .previous_country_tags
                            .iter()
                            .any(|x| x.as_str() == string))
                    .into(),
                    Op::HasCountryFlag => (country.flags.iter().any(|(f, _)| f == string)
                        || country.hidden_flags.iter().any(|(f, _)| f == string))
                    .into(),
                    Op::HasGovernmentMechanic => {
                        let mechanics = country.government.as_ref().map(|x| &x.mechanics);
                        if mechanics.is_some_and(|x| x.iter().any(|m| m.mechanic_type == string)) {
                            Truth::True
                        } else {
                            // Mechanics without powers are not in the save
                            Truth::Unknown
                        }
                    }
                    Op::HasReform => country
                        .government
                        .as_ref()
                        .is_some_and(|g| g.reform_stack.reforms.iter().any(|r| r == string))
                        .into(),
                    Op::Government => country
                        .government
                        .as_ref()
                        .is_some_and(|g| g.government == string)
                        .into(),
                    Op::Religion => (country.religion.as_deref() == Some(string)).into(),
                    Op::ReligionGroup => {
                        self.religion_group_is(country.religion.as_deref(), string)
                    }
                    Op::SecondaryReligion => {
                        (country.secondary_religion.as_deref() == Some(string)).into()
                    }
                    Op::SecondaryReligionGroup => {
                        self.religion_group_is(country.secondary_religion.as_deref(), string)
                    }
                    Op::DominantReligion => {
                        (country.dominant_religion.as_deref() == Some(string)).into()
                    }
                    Op::PrimaryCulture => {
                        (country.primary_culture.as_deref() == Some(string)).into()
                    }
                    Op::CultureGroup => {
                        self.culture_group_is(country.primary_culture.as_deref(), string)
                    }
                    Op::AcceptedCulture => (country.primary_culture.as_deref() == Some(string)
                        || country.accepted_cultures.iter().any(|x| x == string))
                    .into(),
                    Op::TechnologyGroup => {
                        (country.technology_group.as_deref() == Some(string)).into()
                    }
                    Op::HasIdeaGroup => country
                        .active_idea_groups
                        .iter()
                        .any(|(g, _)| g == string)
                        .into(),
                    Op::FullIdeaGroup => country
                        .active_idea_groups
                        .iter()
                        .any(|(g, n)| g == string && *n >= 7)
                        .into(),
                    Op::HasEstate => country.estates.iter().any(|e| e._type == string).into(),
                    Op::HasEstatePrivilege => country
                        .estates
                        .iter()
                        .flat_map(|e| &e.granted_privileges)
                        .any(|(p, _)| p == string)
                        .into(),
                    Op::HasCountryModifier => country
                        .modifiers
                        .iter()
                        .any(|m| m.modifier == string)
                        .into(),
                    Op::MissionCompleted => country
                        .completed_missions
                        .iter()
                        .any(|m| m == string)
                        .into(),
                    Op::HasChurchAspect => country
                        .church
                        .as_ref()
                        .is_some_and(|c| c.aspects.iter().any(|a| a == string))
                        .into(),
                    Op::HasPersonalDeity => {
                        (country.personal_deity.as_deref() == Some(string)).into()
                    }
                    Op::HasInstitution => match institution() {
                        Some(i) => country.institutions.get(i).is_some_and(|&x| x > 0).into(),
                        None => Truth::Unknown,
                    },
                    Op::NationalFocus => {
                        use eu4save::models::NationalFocus as F;
                        let focus = match country.national_focus {
                            F::Adm => "ADM",
                            F::Dip => "DIP",
                            F::Mil => "MIL",
                            _ => "none",
                        };
                        (focus == string).into()
                    }
                    Op::IsSubjectOfType => self
                        .world
                        .subject_types
                        .get(&tag)
                        .is_some_and(|x| x == string)
                        .into(),
                    Op::Owns => province_operand
                        .and_then(|id| save.game.provinces.get(&id))
                        .is_some_and(|p| p.owner == Some(tag))
                        .into(),
                    Op::OwnsCoreProvince => province_operand
                        .and_then(|id| save.game.provinces.get(&id))
                        .is_some_and(|p| p.owner == Some(tag) && p.cores.contains(&tag))
                        .into(),
                    Op::Controls => province_operand
                        .and_then(|id| save.game.provinces.get(&id))
                        .is_some_and(|p| p.controller == Some(tag))
                        .into(),
                    Op::Capital => (Some(country.capital) == province_operand).into(),
                    Op::Ai => (!country.human).into(),
                    Op::IsAtWar => self.world.enemies.contains_key(&tag).into(),
                    Op::WarWith => {
                        let mut enemies = self.world.enemies.get(&tag).into_iter().flatten();
                        enemies.any(|x| x.as_str() == string).into()
                    }
                    Op::TruceWith => {
                        let mut truces = self.world.truces.get(&tag).into_iter().flatten();
                        truces.any(|x| x.as_str() == string).into()
                    }
                    // Only for the country itself. Another defender needs a war that
                    // both are in, which is not modeled
                    Op::WarDefender if tag.as_str() == string => {
                        self.world.defenders.contains(&tag).into()
                    }
                    Op::Exists => (country.num_of_cities > 0).into(),
                    Op::IsEmperor => {
                        (save.game.empire.as_ref().and_then(|x| x.emperor) == Some(tag)).into()
                    }
                    Op::IsEmperorOfChina => {
                        let emperor = save.game.celestial_empire.as_ref().and_then(|x| x.emperor);
                        (emperor == Some(tag)).into()
                    }
                    Op::IsElector => save
                        .game
                        .empire
                        .as_ref()
                        .is_some_and(|x| x.electors.contains(&tag))
                        .into(),
                    Op::IsSubject => self.world.subject_types.contains_key(&tag).into(),
                    Op::IsExcommunicated => country.excommunicated.into(),
                    Op::IsGreatPower => country.is_great_power.into(),
                    Op::IsMonarchLeader => match self.ruler(country) {
                        Some(ruler) => ruler.leader.is_some().into(),
                        None => Truth::False,
                    },
                    Op::Continent | Op::Region | Op::Superregion | Op::Area | Op::IsPartOfHre => {
                        // The capital answers geographic triggers of a country
                        in_capital(&|id| match self.province_scope(id) {
                            scope @ Scope::Province(..) => self.atom(ins, scope, arg, root),
                            _ => Truth::Unknown,
                        })
                    }
                    Op::Stability => at_least(country.stability),
                    Op::Prestige => at_least(country.prestige),
                    Op::Legitimacy => at_least(country.legitimacy),
                    Op::ArmyTradition => at_least(country.army_tradition),
                    Op::NavyTradition => at_least(country.navy_tradition),
                    Op::ArmyProfessionalism => at_least(country.army_professionalism),
                    Op::Mercantilism => at_least(country.mercantilism),
                    Op::Piety => at_least(country.piety),
                    Op::PatriarchAuthority => at_least(country.patriarch_authority),
                    Op::Absolutism => at_least(country.absolutism),
                    Op::Meritocracy => at_least(country.meritocracy),
                    Op::PowerProjection => at_least(country.current_power_projection),
                    Op::TotalDevelopment => at_least(country.raw_development),
                    Op::DevelopmentOfOverlordFraction => {
                        let dependencies = &save.game.diplomacy.dependencies;
                        let dependency = dependencies.iter().find(|x| x.second == tag);
                        match dependency.and_then(|x| self.country(x.first)) {
                            // Compare before the ratio is rounded to ten-thousandths
                            Some((_, overlord)) => {
                                let least = f64::from(overlord.raw_development) * f64::from(number);
                                (f64::from(country.raw_development)
                                    * f64::from(MODIFIER_VALUE_SCALE)
                                    >= least)
                                    .into()
                            }
                            None => Truth::Unknown,
                        }
                    }
                    Op::NumOfCities => at_least(country.num_of_cities as f32),
                    Op::NumOfPorts => at_least(country.num_of_total_ports as f32),
                    Op::LandMaintenance => at_least(country.land_maintenance),
                    Op::AdmTech => at_least(f32::from(country.technology.adm_tech)),
                    Op::DipTech => at_least(f32::from(country.technology.dip_tech)),
                    Op::MilTech => at_least(f32::from(country.technology.mil_tech)),
                    Op::Adm | Op::Dip | Op::Mil => match self.ruler(country) {
                        Some(ruler) => {
                            let skill = match ins.op {
                                Op::Adm => ruler.adm,
                                Op::Dip => ruler.dip,
                                _ => ruler.mil,
                            };
                            at_least(f32::from(skill))
                        }
                        None => Truth::Unknown,
                    },
                    Op::EstateLoyalty => {
                        let estate =
                            arg.and_then(|a| country.estates.iter().find(|e| e._type == a));
                        match estate {
                            Some(estate) => at_least(estate.loyalty),
                            None => Truth::Unknown,
                        }
                    }
                    _ => Truth::Unknown,
                }
            }
            Scope::Province(id, province) => {
                let geo = self.world.geo(id);
                let owner = province.owner.and_then(|tag| self.country(tag));
                match ins.op {
                    Op::ProvinceId => (Some(id) == province_operand).into(),
                    Op::HasProvinceFlag => province.flags.iter().any(|(f, _)| f == string).into(),
                    Op::HasProvinceModifier => province
                        .modifiers
                        .iter()
                        .any(|m| m.modifier == string)
                        .into(),
                    Op::Religion => (province.religion.as_deref() == Some(string)).into(),
                    Op::ReligionGroup => {
                        self.religion_group_is(province.religion.as_deref(), string)
                    }
                    Op::Culture => (province.culture.as_deref() == Some(string)).into(),
                    Op::CultureGroup => self.culture_group_is(province.culture.as_deref(), string),
                    Op::Continent => (self.world.name(geo.continent) == Some(string)).into(),
                    Op::Region => (self.world.name(geo.region) == Some(string)).into(),
                    Op::Superregion => (self.world.name(geo.superregion) == Some(string)).into(),
                    Op::Area => (self.world.area_name(id) == Some(string)).into(),
                    Op::TradeGoods => (province.trade_goods.as_deref() == Some(string)).into(),
                    Op::HasBuilding => province.buildings.contains_key(string).into(),
                    Op::OwnedBy => (province.owner.is_some_and(|x| x.as_str() == string)).into(),
                    Op::ControlledBy => {
                        (province.controller.is_some_and(|x| x.as_str() == string)).into()
                    }
                    Op::HasClimate => match (self.ws.game.get_province(&id), string) {
                        (Some(game), "tropical" | "arid" | "arctic" | "temperate") => {
                            (super::climate_name(game.climate) == string).into()
                        }
                        // Winters and monsoons are not in the game data
                        _ => Truth::Unknown,
                    },
                    Op::IsCapital => owner.is_some_and(|(_, c)| c.capital == id).into(),
                    Op::IsCity => province.is_city.into(),
                    Op::IsIsland => match self.ws.game.get_province(&id) {
                        Some(game) => game.province_is_on_an_island.into(),
                        None => Truth::Unknown,
                    },
                    Op::IsPartOfHre => province.hre.into(),
                    Op::IsState => match province.owner {
                        Some(tag) => self.world.state(id, tag).is_some().into(),
                        None => Truth::False,
                    },
                    // Game data only has the historical New World
                    Op::HasPort
                        if save.meta.is_random_new_world
                            && !matches!(
                                self.world.name(geo.continent),
                                Some("europe" | "asia" | "africa" | "oceania")
                            ) =>
                    {
                        Truth::Unknown
                    }
                    Op::HasPort => match self.ws.game.get_province(&id) {
                        Some(province) => province.has_port.into(),
                        None => Truth::Unknown,
                    },
                    Op::HasOwnerReligion => match owner {
                        Some((_, c)) => {
                            (c.religion.is_some() && c.religion == province.religion).into()
                        }
                        None => Truth::False,
                    },
                    Op::HasOwnerCulture => match owner {
                        Some((_, c)) => (c.primary_culture.is_some()
                            && c.primary_culture == province.culture)
                            .into(),
                        None => Truth::False,
                    },
                    Op::HasOwnerAcceptedCulture => match (owner, province.culture.as_deref()) {
                        (Some((_, c)), Some(culture)) => (c.primary_culture.as_deref()
                            == Some(culture)
                            || c.accepted_cultures.iter().any(|x| x == culture))
                        .into(),
                        _ => Truth::False,
                    },
                    Op::Development => at_least(
                        (province.base_tax + province.base_production + province.base_manpower)
                            .floor(),
                    ),
                    Op::Devastation => at_least(province.devastation),
                    _ => Truth::Unknown,
                }
            }
        }
    }

    fn religion_group_is(&self, religion: Option<&str>, group: &str) -> Truth {
        match religion.map(|r| self.ws.game.religion_group(r)) {
            Some(Some(x)) => (x == group).into(),
            Some(None) => Truth::Unknown,
            None => Truth::False,
        }
    }

    fn culture_group_is(&self, culture: Option<&str>, group: &str) -> Truth {
        match culture {
            Some(culture) => match self.world.culture_group(culture) {
                Some(x) => (x == group).into(),
                None => Truth::Unknown,
            },
            None => Truth::False,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Eu4Workspace;
    use eu4game::shared::Eu4Parser;
    use eu4save::models::{DiplomacyDependency, DiplomacyRelationship, Relation};

    #[test]
    fn connectives_are_three_valued() {
        use Truth::{False as F, True as T, Unknown as U};
        let cases = [
            (ConditionOp::And, &[T, U][..], U),
            (ConditionOp::And, &[F, U], F),
            (ConditionOp::And, &[T, T], T),
            (ConditionOp::Or, &[F, U], U),
            (ConditionOp::Or, &[T, U], T),
            (ConditionOp::Or, &[F, F], F),
            (ConditionOp::Not, &[F, U], U),
            (ConditionOp::Not, &[T, U], F),
            (ConditionOp::Not, &[F, F], T),
        ];
        for (op, values, expected) in cases {
            assert_eq!(combine(op, values), expected, "{op:?} {values:?}");
        }
    }

    /// The world is at peace, and only Austria lists its truce with Lüneburg.
    /// Other countries are strangers, so what is asked of them besides their
    /// wars and truces depends on which ones are known.
    #[test]
    fn strangers_are_unknown() {
        let data = std::fs::read(pdx_fixtures::request("eu4", "Lippe.eu4")).unwrap();
        let mut out = Eu4Parser::new().parse(&data).unwrap();
        let [austria, luneburg, bohemia] = ["HAB", "LUN", "BOH"].map(|x| x.parse().unwrap());
        out.save.game.active_wars.clear();
        for (tag, country) in &mut out.save.game.countries {
            country.active_relations.clear();
            if *tag == austria {
                let truce = (luneburg, Relation { truce: true });
                country.active_relations.push(truce);
            }
        }
        let ws = Eu4Workspace::embedded(out.save, out.encoding);
        let resolver = ws.modifiers();

        let any_country = |root, body: &[_]| {
            let root = resolver.country(root);
            resolver.quantify(ConditionOp::AnyCountry, body, Scope::Invalid, root)
        };
        let atom = |op, country| ConditionInstruction {
            op,
            operand: ConditionOperand::String(country),
        };
        let connective = |op, n| ConditionInstruction {
            op,
            operand: ConditionOperand::Count(n),
        };
        let at_war = atom(ConditionOp::WarWith, "ROOT");
        let religion = atom(ConditionOp::Religion, "ROOT");
        let in_truce = atom(ConditionOp::TruceWith, "ROOT");
        let cases = [
            (vec![at_war], Truth::False),
            (vec![in_truce], Truth::False),
            (vec![atom(ConditionOp::WarWith, "FRA")], Truth::Unknown),
            (vec![religion], Truth::Unknown),
            (
                vec![religion, at_war, connective(ConditionOp::And, 2)],
                Truth::False,
            ),
            // Not even whether any country is at peace with ROOT, which may know
            // none of them
            (
                vec![at_war, connective(ConditionOp::Not, 1)],
                Truth::Unknown,
            ),
        ];
        for (body, expected) in cases {
            assert_eq!(any_country(bohemia, &body), expected, "{body:?}");
        }
        // A truce is on both sides, though only one side lists it
        assert_eq!(any_country(luneburg, &[in_truce]), Truth::True);
        assert_eq!(any_country(austria, &[in_truce]), Truth::True);
        let other_truce = atom(ConditionOp::TruceWith, "FRA");
        assert_eq!(any_country(luneburg, &[other_truce]), Truth::Unknown);
        let no_root = resolver.quantify(ConditionOp::AnyCountry, &[at_war], Scope::Invalid, None);
        assert_eq!(no_root, Truth::Unknown);
    }

    /// Conditions on other countries follow the relations of the country in
    /// scope, also those within each other
    #[test]
    fn conditions_follow_relations() {
        let data = std::fs::read(pdx_fixtures::request("eu4", "Lippe.eu4")).unwrap();
        let mut out = Eu4Parser::new().parse(&data).unwrap();
        let [austria, luneburg, bohemia] = ["HAB", "LUN", "BOH"].map(|x| x.parse().unwrap());
        let diplomacy = &mut out.save.game.diplomacy;
        let march = |second| DiplomacyDependency {
            first: austria,
            second,
            start_date: None,
            end_date: None,
            subject_type: String::from("march"),
        };
        diplomacy.dependencies = vec![march(luneburg), march(bohemia)];
        diplomacy.alliances = vec![DiplomacyRelationship {
            first: bohemia,
            second: austria,
            start_date: None,
            end_date: None,
            is_enforced: false,
        }];
        for (tag, country) in &mut out.save.game.countries {
            if *tag == austria {
                country.raw_development = 6_001.0;
                country.religion = Some(String::from("catholic"));
            } else if *tag == luneburg {
                country.raw_development = 1_500.0;
                country.religion = Some(String::from("protestant"));
            } else if *tag == bohemia {
                country.raw_development = 1_500.25;
            }
        }
        let ws = Eu4Workspace::embedded(out.save, out.encoding);
        let resolver = ws.modifiers();
        let run = |tag, program: &[_]| {
            let (tag, country) = resolver.country(tag).unwrap();
            resolver.run(program, Scope::Country(tag, country), Some((tag, country)))
        };

        let op = |op, operand| ConditionInstruction { op, operand };
        let count = ConditionOperand::Count;
        let is_austria = op(ConditionOp::Tag, ConditionOperand::String("HAB"));
        let owns_vienna = op(ConditionOp::ProvinceId, {
            ConditionOperand::Province(ProvinceId::from(134))
        });
        let overlord = [op(ConditionOp::Overlord, count(1)), is_austria];
        let subject = [
            op(ConditionOp::AnySubject, count(2)),
            overlord[0],
            overlord[1],
        ];
        let religion_of_root = op(ConditionOp::Religion, ConditionOperand::String("ROOT"));
        let same_religion = [overlord[0], religion_of_root];
        let allied = |tag| {
            let tag = op(ConditionOp::Tag, ConditionOperand::String(tag));
            [op(ConditionOp::AnyAlly, count(1)), tag]
        };
        let ally = [
            op(ConditionOp::AnyAlly, count(2)),
            op(ConditionOp::AnyOwnedProvince, count(1)),
            owns_vienna,
        ];
        let fraction = |x| {
            let number = ConditionOperand::Number(x);
            [op(ConditionOp::DevelopmentOfOverlordFraction, number)]
        };
        let cases = [
            (luneburg, &overlord[..], Truth::True),
            (luneburg, &same_religion, Truth::False),
            // Those without an overlord
            (austria, &overlord, Truth::False),
            (austria, &subject, Truth::True),
            (luneburg, &subject, Truth::False),
            // An alliance is of both sides
            (bohemia, &allied("HAB"), Truth::True),
            (austria, &allied("BOH"), Truth::True),
            (bohemia, &ally, Truth::True),
            (austria, &ally, Truth::False),
            // 1500 of 6001 is just under a quarter
            (luneburg, &fraction(2_499), Truth::True),
            (luneburg, &fraction(2_500), Truth::False),
            (austria, &fraction(2_500), Truth::Unknown),
            // Bohemia has exactly a quarter of Austria's
            (bohemia, &fraction(2_500), Truth::True),
        ];
        for (tag, program, expected) in cases {
            assert_eq!(run(tag, program), expected, "{tag} {program:?}");
        }
    }
}
