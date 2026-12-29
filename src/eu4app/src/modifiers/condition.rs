//! A three-valued evaluator of the catalog's conditions. A trigger that the
//! save cannot answer is unknown, and so is a group that depends on it.

use super::{ModifierResolver, fixed};
use eu4game::modifiers::{
    Condition, ConditionNode, ConditionScope, FlagTrigger as Flag, NameTrigger as Name,
    NumberTrigger as Number, ProvinceTrigger, Relation, condition_trees,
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

impl From<Option<bool>> for Truth {
    fn from(value: Option<bool>) -> Self {
        match value {
            Some(true) => Truth::True,
            Some(false) => Truth::False,
            None => Truth::Unknown,
        }
    }
}

impl std::ops::Not for Truth {
    type Output = Truth;

    fn not(self) -> Truth {
        match self {
            Truth::True => Truth::False,
            Truth::False => Truth::True,
            Truth::Unknown => Truth::Unknown,
        }
    }
}

impl Truth {
    /// True when a value is, or else unknown when a value is
    fn any(values: impl IntoIterator<Item = Truth>) -> Truth {
        let mut result = Truth::False;
        for value in values {
            match value {
                Truth::True => return Truth::True,
                Truth::Unknown => result = Truth::Unknown,
                Truth::False => {}
            }
        }
        result
    }

    /// False when a value is, or else unknown when a value is
    fn all(values: impl IntoIterator<Item = Truth>) -> Truth {
        !Self::any(values.into_iter().map(|x| !x))
    }
}

/// What a condition is evaluated against.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Scope<'w> {
    Country(CountryTag, &'w Country),
    Province(ProvinceId, &'w Province),
    /// An advisor of a country, of which nothing is known
    Advisor(CountryTag, &'w Country),
    /// Any of the countries that ROOT has no war or truce with. The save does
    /// not tell which of them it knows, so nothing else is known of them.
    Stranger,
}

/// The country that ROOT refers to, if any
type Root<'w> = Option<(CountryTag, &'w Country)>;

type Nodes<'g> = &'g [ConditionNode<&'g str>];

impl<'g> ModifierResolver<'_, 'g> {
    pub(crate) fn evaluate(&self, condition: Condition<'g>, scope: Scope<'_>) -> Truth {
        let root = match (condition.scope, scope) {
            (ConditionScope::Country, Scope::Country(tag, c)) => Some((tag, c)),
            _ => None,
        };
        // A country's advisors, and the owner of a province's source
        let scope = match (condition.scope, scope) {
            (ConditionScope::Advisor, Scope::Country(tag, c)) => Scope::Advisor(tag, c),
            (ConditionScope::Country, Scope::Province(_, province)) => {
                match province.owner.and_then(|tag| self.country(tag)) {
                    Some((tag, c)) => Scope::Country(tag, c),
                    None => return Truth::Unknown,
                }
            }
            (ConditionScope::Province, Scope::Country(..)) => return Truth::Unknown,
            _ => scope,
        };
        self.holds(condition.nodes, scope, root)
    }

    /// Whether a tree of nodes is true in a scope
    fn holds(&self, tree: Nodes<'_>, scope: Scope<'_>, root: Root<'_>) -> Truth {
        let Some((node, children)) = tree.split_first() else {
            return Truth::True;
        };
        let values = || condition_trees(children).map(|x| self.holds(x, scope, root));
        let at_least = |value: f32, number| fixed(value) >= number;
        let known = match *node {
            ConditionNode::All(_) => return Truth::all(values()),
            ConditionNode::Any(_) => return Truth::any(values()),
            ConditionNode::None(_) => return !Truth::any(values()),
            ConditionNode::In(relation, _) => return self.related(relation, children, scope, root),
            ConditionNode::Always(x) => Some(x),
            ConditionNode::Unsupported(_) => None,
            ConditionNode::Flag(flag) => self.flag(flag, scope),
            ConditionNode::Name(trigger, name) => self.name(trigger, name, scope, root),
            ConditionNode::NameOfRoot(trigger) => root.and_then(|(tag, country)| {
                let name = match trigger {
                    Name::ControlledBy | Name::WarWith | Name::TruceWith | Name::WarDefender => {
                        tag.as_str()
                    }
                    Name::Religion => country.religion.as_deref()?,
                    Name::ReligionGroup => {
                        self.ws.game.religion_group(country.religion.as_deref()?)?
                    }
                    _ => return None,
                };
                self.name(trigger, name, scope, root)
            }),
            ConditionNode::Province(trigger, id) => {
                self.province_trigger(trigger, ProvinceId::new(id), scope)
            }
            ConditionNode::AtLeast(trigger, number) => {
                self.number(trigger, scope).map(|x| at_least(x, number))
            }
            ConditionNode::EstateLoyalty(estate, number) => match scope {
                Scope::Country(_, country) => {
                    let estate = country.estates.iter().find(|x| x._type == estate);
                    estate.map(|x| at_least(x.loyalty, number))
                }
                _ => None,
            },
        };
        known.into()
    }

    /// Whether a tree is true in any of the scopes that a scope leads to. It is
    /// false when there are none, like the overlord of an independent country.
    fn related(
        &self,
        relation: Relation,
        tree: Nodes<'_>,
        scope: Scope<'_>,
        root: Root<'_>,
    ) -> Truth {
        let game = &self.ws.query.save().game;
        let holds = |scope| self.holds(tree, scope, root);
        let country = |tag| match self.country(tag) {
            Some((tag, country)) => holds(Scope::Country(tag, country)),
            None => Truth::Unknown,
        };
        match (relation, scope) {
            (Relation::Owner, Scope::Province(_, province)) => {
                Truth::any(province.owner.map(country))
            }
            (Relation::Owner, Scope::Advisor(tag, employer)) => {
                holds(Scope::Country(tag, employer))
            }
            (Relation::Capital, Scope::Country(_, country)) => {
                let capital = game.provinces.get(&country.capital);
                capital.map_or(Truth::Unknown, |x| {
                    holds(Scope::Province(country.capital, x))
                })
            }
            (Relation::Overlord, Scope::Country(tag, _)) => {
                let overlord = self.world.overlords.get(&tag);
                Truth::any(overlord.map(|(tag, _)| country(*tag)))
            }
            (Relation::Subject, Scope::Country(tag, _)) => {
                let subjects = self.world.subjects.get(&tag).into_iter().flatten();
                Truth::any(subjects.map(|(tag, _)| country(*tag)))
            }
            (Relation::Ally, Scope::Country(tag, _)) => {
                let allies = game.diplomacy.alliances.iter().filter_map(|x| {
                    if x.first == tag {
                        Some(x.second)
                    } else {
                        (x.second == tag).then_some(x.first)
                    }
                });
                Truth::any(allies.map(country))
            }
            (Relation::OwnedProvince, Scope::Country(tag, _)) => {
                let provinces = game.provinces.iter();
                let owned = provinces.filter(|(_, x)| x.owner == Some(tag));
                Truth::any(owned.map(|(id, x)| holds(Scope::Province(*id, x))))
            }
            (Relation::CrusadeTarget, Scope::Country(_, crusader)) => {
                let religions = &game.religion_instance_data;
                let religion = crusader.religion.as_ref().and_then(|x| religions.get(x));
                let papacy = religion.and_then(|x| x.papacy.as_ref());
                Truth::any(papacy.and_then(|x| x.crusade_target).map(country))
            }
            // Strangers are those of ROOT
            (Relation::Country, Scope::Country(tag, _)) if root.is_some_and(|x| x.0 == tag) => {
                // A country surely knows those that it is at war or in a truce with
                let known = [&self.world.enemies, &self.world.truces];
                let known = known.into_iter().filter_map(|x| x.get(&tag)).flatten();
                let known = known
                    .filter_map(|tag| self.country(*tag))
                    .filter(|(_, x)| x.num_of_cities > 0)
                    .map(|(tag, x)| holds(Scope::Country(tag, x)));
                // It may know none of the strangers
                let strangers = std::iter::once_with(|| match holds(Scope::Stranger) {
                    Truth::True => Truth::Unknown,
                    x => x,
                });
                Truth::any(known.chain(strangers))
            }
            (Relation::Province, _) => {
                let provinces = game.provinces.iter();
                Truth::any(provinces.map(|(id, x)| holds(Scope::Province(*id, x))))
            }
            _ => Truth::Unknown,
        }
    }

    /// The ruler of a country, whom a union's junior partner may have only in
    /// the history of its senior. History entries of a person are snapshots of
    /// their latest state.
    pub(crate) fn ruler<'c>(
        &'c self,
        country: &'c Country,
    ) -> Option<&'c eu4save::models::Monarch> {
        let id = country.monarch.as_ref()?.id;
        let countries = self.ws.query.save().game.countries.iter();
        let own = country.history.events.iter().rev();
        own.chain(countries.flat_map(|(_, country)| &country.history.events))
            .filter_map(|(_, event)| event.as_monarch())
            .find(|m| m.id.id == id)
    }

    /// The capital, which answers the geographic triggers of a country
    fn capital(&self, country: &Country) -> Option<Scope<'_>> {
        let provinces = &self.ws.query.save().game.provinces;
        let capital = provinces.get(&country.capital)?;
        Some(Scope::Province(country.capital, capital))
    }

    /// Whether a flag is set, or None when the save does not tell
    fn flag(&self, flag: Flag, scope: Scope<'_>) -> Option<bool> {
        let save = self.ws.query.save();
        let empire = save.game.empire.as_ref();
        if flag == Flag::RevolutionTargetExists {
            let target = save.game.revolution.as_ref().and_then(|x| x.target);
            return Some(target.is_some_and(|x| !x.is_none()));
        }
        match scope {
            Scope::Stranger | Scope::Advisor(..) => None,
            Scope::Country(tag, country) => match flag {
                Flag::Ai => Some(!country.human),
                Flag::IsAtWar => Some(self.world.enemies.contains_key(&tag)),
                Flag::Exists => Some(country.num_of_cities > 0),
                Flag::IsEmperor => Some(empire.and_then(|x| x.emperor) == Some(tag)),
                Flag::IsEmperorOfChina => {
                    let empire = save.game.celestial_empire.as_ref();
                    Some(empire.and_then(|x| x.emperor) == Some(tag))
                }
                Flag::IsElector => Some(empire.is_some_and(|x| x.electors.contains(&tag))),
                Flag::IsSubject => Some(self.world.overlords.contains_key(&tag)),
                Flag::IsExcommunicated => Some(country.excommunicated),
                Flag::IsGreatPower => Some(country.is_great_power),
                Flag::IsMonarchLeader => {
                    Some(self.ruler(country).is_some_and(|x| x.leader.is_some()))
                }
                Flag::IsPartOfHre => self.flag(flag, self.capital(country)?),
                _ => None,
            },
            Scope::Province(id, province) => {
                let owner = province.owner.and_then(|tag| self.country(tag));
                let owner = owner.map(|(_, country)| country);
                match flag {
                    Flag::IsCapital => Some(owner.is_some_and(|x| x.capital == id)),
                    Flag::IsCity => Some(province.is_city),
                    Flag::IsIsland => {
                        let province = self.ws.game.get_province(&id)?;
                        Some(province.province_is_on_an_island)
                    }
                    Flag::IsPartOfHre => Some(province.hre),
                    Flag::IsState => {
                        let state = province.owner.and_then(|tag| self.world.state(id, tag));
                        Some(state.is_some())
                    }
                    Flag::HasPort => {
                        // Game data only has the historical New World
                        let old_world = ["europe", "asia", "africa", "oceania"];
                        let continent = self.world.name(self.world.geo(id).continent);
                        if save.meta.is_random_new_world
                            && !continent.is_some_and(|x| old_world.contains(&x))
                        {
                            return None;
                        }
                        Some(self.ws.game.get_province(&id)?.has_port)
                    }
                    Flag::HasOwnerReligion => {
                        Some(owner.is_some_and(|x| {
                            x.religion.is_some() && x.religion == province.religion
                        }))
                    }
                    Flag::HasOwnerCulture => Some(owner.is_some_and(|x| {
                        x.primary_culture.is_some() && x.primary_culture == province.culture
                    })),
                    Flag::HasOwnerAcceptedCulture => {
                        let culture = owner.zip(province.culture.as_deref());
                        Some(culture.is_some_and(|(x, culture)| accepts(x, culture)))
                    }
                    _ => None,
                }
            }
        }
    }

    /// Whether a scope has a name, or None when the save does not tell
    fn name(&self, trigger: Name, name: &str, scope: Scope<'_>, root: Root<'_>) -> Option<bool> {
        let save = self.ws.query.save();
        let institution = || {
            let mut institutions = self.ws.game.institutions(&save.game);
            institutions.find(|x| x.name() == Some(name))
        };
        match trigger {
            Name::HasDlc => return Some(save.meta.dlc_enabled.iter().any(|x| x == name)),
            Name::CurrentAge => return Some(save.game.current_age == name),
            Name::HreReformPassed => {
                let empire = save.game.empire.as_ref();
                return Some(empire.is_some_and(|x| x.passed_reforms.iter().any(|x| x == name)));
            }
            Name::IsInstitutionEnabled => {
                return Some(institution()?.has_spawned(&save.game));
            }
            _ => {}
        }

        let is = |x: Option<&str>| Some(x == Some(name));
        let is_tag = |x: Option<CountryTag>| Some(x.is_some_and(|x| x.as_str() == name));
        let has_tag = |tags: Option<&Vec<CountryTag>>| {
            Some(tags.is_some_and(|x| x.iter().any(|x| x.as_str() == name)))
        };
        match scope {
            Scope::Advisor(..) => None,
            Scope::Stranger => {
                let relation = matches!(trigger, Name::WarWith | Name::TruceWith);
                (relation && root?.0.as_str() == name).then_some(false)
            }
            Scope::Country(tag, country) => match trigger {
                Name::Tag => is_tag(Some(tag)),
                Name::WasTag => {
                    let mut tags = country.previous_country_tags.iter();
                    Some(tag.as_str() == name || tags.any(|x| x.as_str() == name))
                }
                Name::HasCountryFlag => {
                    let mut flags = country.flags.iter().chain(&country.hidden_flags);
                    Some(flags.any(|(x, _)| x == name))
                }
                Name::HasGovernmentMechanic => {
                    // Mechanics without powers are not in the save
                    let mut mechanics = country.government.iter().flat_map(|x| &x.mechanics);
                    mechanics.any(|x| x.mechanic_type == name).then_some(true)
                }
                Name::HasReform => {
                    let government = country.government.iter();
                    let mut reforms = government.flat_map(|x| &x.reform_stack.reforms);
                    Some(reforms.any(|x| x == name))
                }
                Name::Government => is(country.government.as_ref().map(|x| x.government.as_str())),
                Name::Religion => is(country.religion.as_deref()),
                Name::ReligionGroup => self.religion_group_is(country.religion.as_deref(), name),
                Name::SecondaryReligion => is(country.secondary_religion.as_deref()),
                Name::SecondaryReligionGroup => {
                    self.religion_group_is(country.secondary_religion.as_deref(), name)
                }
                Name::DominantReligion => is(country.dominant_religion.as_deref()),
                Name::PrimaryCulture => is(country.primary_culture.as_deref()),
                Name::CultureGroup => {
                    self.culture_group_is(country.primary_culture.as_deref(), name)
                }
                Name::AcceptedCulture => Some(accepts(country, name)),
                Name::TechnologyGroup => is(country.technology_group.as_deref()),
                Name::HasIdeaGroup => {
                    Some(country.active_idea_groups.iter().any(|(x, _)| x == name))
                }
                Name::FullIdeaGroup => {
                    let mut groups = country.active_idea_groups.iter();
                    Some(groups.any(|(x, ideas)| x == name && *ideas >= 7))
                }
                Name::HasEstate => Some(country.estates.iter().any(|x| x._type == name)),
                Name::HasEstatePrivilege => {
                    let mut privileges = country.estates.iter().flat_map(|x| &x.granted_privileges);
                    Some(privileges.any(|(x, _)| x == name))
                }
                Name::HasCountryModifier => {
                    Some(country.modifiers.iter().any(|x| x.modifier == name))
                }
                Name::MissionCompleted => {
                    Some(country.completed_missions.iter().any(|x| x == name))
                }
                Name::HasChurchAspect => {
                    let mut aspects = country.church.iter().flat_map(|x| &x.aspects);
                    Some(aspects.any(|x| x == name))
                }
                Name::HasPersonalDeity => is(country.personal_deity.as_deref()),
                Name::HasInstitution => Some(institution()?.is_embraced(country)),
                Name::NationalFocus => {
                    use eu4save::models::NationalFocus as F;
                    is(Some(match country.national_focus {
                        F::Adm => "ADM",
                        F::Dip => "DIP",
                        F::Mil => "MIL",
                        _ => "none",
                    }))
                }
                Name::IsSubjectOfType => {
                    is(self.world.overlords.get(&tag).map(|(_, x)| x.as_str()))
                }
                Name::WarWith => has_tag(self.world.enemies.get(&tag)),
                Name::TruceWith => has_tag(self.world.truces.get(&tag)),
                // Only for the country itself. Another defender needs a war that
                // both are in, which is not modeled
                Name::WarDefender => {
                    (tag.as_str() == name).then(|| self.world.defenders.contains(&tag))
                }
                Name::Continent | Name::Region | Name::Superregion | Name::Area => {
                    self.name(trigger, name, self.capital(country)?, root)
                }
                _ => None,
            },
            Scope::Province(id, province) => {
                let geo = self.world.geo(id);
                match trigger {
                    Name::HasProvinceFlag => Some(province.flags.iter().any(|(x, _)| x == name)),
                    Name::HasProvinceModifier => {
                        Some(province.modifiers.iter().any(|x| x.modifier == name))
                    }
                    Name::Religion => is(province.religion.as_deref()),
                    Name::ReligionGroup => {
                        self.religion_group_is(province.religion.as_deref(), name)
                    }
                    Name::Culture => is(province.culture.as_deref()),
                    Name::CultureGroup => self.culture_group_is(province.culture.as_deref(), name),
                    Name::Continent => is(self.world.name(geo.continent)),
                    Name::Region => is(self.world.name(geo.region)),
                    Name::Superregion => is(self.world.name(geo.superregion)),
                    Name::Area => is(self.world.area_name(id)),
                    Name::TradeGoods => is(province.trade_goods.as_deref()),
                    Name::HasBuilding => Some(province.buildings.contains_key(name)),
                    Name::OwnedBy => is_tag(province.owner),
                    Name::ControlledBy => is_tag(province.controller),
                    Name::HasClimate => {
                        // Winters and monsoons are not in the game data
                        let climate = super::climate_name(self.ws.game.get_province(&id)?.climate);
                        let climates = ["tropical", "arid", "arctic", "temperate"];
                        climates.contains(&name).then_some(climate == name)
                    }
                    _ => None,
                }
            }
        }
    }

    fn province_trigger(
        &self,
        trigger: ProvinceTrigger,
        id: ProvinceId,
        scope: Scope<'_>,
    ) -> Option<bool> {
        let province = || self.ws.query.save().game.provinces.get(&id);
        match (trigger, scope) {
            (ProvinceTrigger::ProvinceId, Scope::Province(x, _)) => Some(x == id),
            (ProvinceTrigger::Capital, Scope::Country(_, x)) => Some(x.capital == id),
            (ProvinceTrigger::Owns, Scope::Country(tag, _)) => {
                Some(province().is_some_and(|x| x.owner == Some(tag)))
            }
            (ProvinceTrigger::OwnsCoreProvince, Scope::Country(tag, _)) => {
                Some(province().is_some_and(|x| x.owner == Some(tag) && x.cores.contains(&tag)))
            }
            (ProvinceTrigger::Controls, Scope::Country(tag, _)) => {
                Some(province().is_some_and(|x| x.controller == Some(tag)))
            }
            _ => None,
        }
    }

    /// The number of a scope, or None when the save does not tell
    fn number(&self, trigger: Number, scope: Scope<'_>) -> Option<f32> {
        match (trigger, scope) {
            (Number::IsYear, _) => Some(f32::from(self.ws.query.save().meta.date.year())),
            (Number::Development, Scope::Province(_, x)) => {
                Some((x.base_tax + x.base_production + x.base_manpower).floor())
            }
            (Number::Devastation, Scope::Province(_, x)) => Some(x.devastation),
            (_, Scope::Country(tag, country)) => match trigger {
                Number::Stability => Some(country.stability),
                Number::Prestige => Some(country.prestige),
                Number::Legitimacy => Some(country.legitimacy),
                Number::ArmyTradition => Some(country.army_tradition),
                Number::NavyTradition => Some(country.navy_tradition),
                Number::ArmyProfessionalism => Some(country.army_professionalism),
                Number::Mercantilism => Some(country.mercantilism),
                Number::Piety => Some(country.piety),
                Number::PatriarchAuthority => Some(country.patriarch_authority),
                Number::Absolutism => Some(country.absolutism),
                Number::Meritocracy => Some(country.meritocracy),
                Number::PowerProjection => Some(country.current_power_projection),
                Number::TotalDevelopment => Some(country.raw_development),
                Number::DevelopmentOfOverlordFraction => {
                    let (overlord, _) = self.world.overlords.get(&tag)?;
                    let (_, overlord) = self.country(*overlord)?;
                    Some(country.raw_development / overlord.raw_development)
                }
                Number::NumOfCities => Some(country.num_of_cities as f32),
                Number::NumOfPorts => Some(country.num_of_total_ports as f32),
                Number::LandMaintenance => Some(country.land_maintenance),
                Number::AdmTech => Some(f32::from(country.technology.adm_tech)),
                Number::DipTech => Some(f32::from(country.technology.dip_tech)),
                Number::MilTech => Some(f32::from(country.technology.mil_tech)),
                Number::Adm => Some(f32::from(self.ruler(country)?.adm)),
                Number::Dip => Some(f32::from(self.ruler(country)?.dip)),
                Number::Mil => Some(f32::from(self.ruler(country)?.mil)),
                Number::Development | Number::Devastation | Number::IsYear => None,
            },
            _ => None,
        }
    }

    fn religion_group_is(&self, religion: Option<&str>, group: &str) -> Option<bool> {
        match religion {
            Some(religion) => Some(self.ws.game.religion_group(religion)? == group),
            None => Some(false),
        }
    }

    fn culture_group_is(&self, culture: Option<&str>, group: &str) -> Option<bool> {
        match culture {
            Some(culture) => Some(self.world.culture_group(culture)? == group),
            None => Some(false),
        }
    }
}

fn accepts(country: &Country, culture: &str) -> bool {
    country.primary_culture.as_deref() == Some(culture)
        || country.accepted_cultures.iter().any(|x| x == culture)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Eu4Workspace;
    use ConditionNode::{All, Always, AtLeast, In, NameOfRoot, Unsupported};
    use eu4game::shared::Eu4Parser;
    use eu4save::models::{DiplomacyDependency, DiplomacyRelationship, GameState, Relation as War};

    const UNKNOWN: ConditionNode<&str> = Unsupported("x");

    fn edited(edit: impl FnOnce(&mut GameState)) -> Eu4Workspace<'static> {
        let data = std::fs::read(pdx_fixtures::request("eu4", "Lippe.eu4")).unwrap();
        let mut out = Eu4Parser::new().parse(&data).unwrap();
        edit(&mut out.save.game);
        Eu4Workspace::embedded(out.save, out.encoding)
    }

    /// Evaluate a condition that starts at a country
    fn evaluate(ws: &Eu4Workspace, tag: &str, nodes: &[ConditionNode<&str>]) -> Truth {
        let resolver = ws.modifiers();
        let (tag, country) = resolver.country(tag.parse().unwrap()).unwrap();
        resolver.holds(nodes, Scope::Country(tag, country), Some((tag, country)))
    }

    fn name(trigger: Name, name: &str) -> ConditionNode<&str> {
        ConditionNode::Name(trigger, name)
    }

    #[test]
    fn groups_are_three_valued() {
        use Truth::{False as F, True as T, Unknown as U};
        // The values, whether all of them are true, and whether any is
        let cases = [
            (&[T, U][..], U, T),
            (&[U, F], F, U),
            (&[T, T], T, T),
            (&[F, F], F, F),
            (&[T, F], F, T),
            (&[], T, F),
        ];
        for (values, all, any) in cases {
            assert_eq!(Truth::all(values.to_vec()), all, "all of {values:?}");
            assert_eq!(Truth::any(values.to_vec()), any, "any of {values:?}");
        }
        assert_eq!([!T, !F, !U], [F, T, U]);
    }

    /// The world is at peace, and only Austria lists its truce with Lüneburg.
    /// Other countries are strangers, so what is asked of them besides their
    /// wars and truces depends on which ones are known.
    #[test]
    fn strangers_are_unknown() {
        let ws = edited(|game| {
            game.active_wars.clear();
            for (tag, country) in &mut game.countries {
                country.active_relations.clear();
                if tag.as_str() == "HAB" {
                    let truce = ("LUN".parse().unwrap(), War { truce: true });
                    country.active_relations.push(truce);
                }
            }
        });
        let any_country = |tag, body: &[_]| {
            let country = In(Relation::Country, body.len() as u32);
            evaluate(&ws, tag, &[&[country], body].concat())
        };
        let at_war = NameOfRoot(Name::WarWith);
        let in_truce = NameOfRoot(Name::TruceWith);
        let religion = NameOfRoot(Name::Religion);
        let cases = [
            (&[at_war][..], Truth::False),
            (&[in_truce], Truth::False),
            (&[name(Name::WarWith, "FRA")], Truth::Unknown),
            (&[religion], Truth::Unknown),
            (&[All(2), religion, at_war], Truth::False),
            // Not even whether any country is at peace with ROOT, which may know
            // none of them
            (&[ConditionNode::None(1), at_war], Truth::Unknown),
        ];
        for (body, expected) in cases {
            assert_eq!(any_country("BOH", body), expected, "{body:?}");
        }
        // A truce is on both sides, though only one side lists it
        assert_eq!(any_country("LUN", &[in_truce]), Truth::True);
        assert_eq!(any_country("HAB", &[in_truce]), Truth::True);
        let other_truce = name(Name::TruceWith, "FRA");
        assert_eq!(any_country("LUN", &[other_truce]), Truth::Unknown);
    }

    /// A relation leads from the scope that it is in, also within another, and
    /// ROOT stays the country that the condition starts at
    #[test]
    fn relations_lead_to_scopes() {
        let ws = edited(|game| {
            let [austria, luneburg, bohemia] = ["HAB", "LUN", "BOH"].map(|x| x.parse().unwrap());
            let march = |second| DiplomacyDependency {
                first: austria,
                second,
                start_date: None,
                end_date: None,
                subject_type: String::from("march"),
            };
            game.diplomacy.dependencies = vec![march(luneburg), march(bohemia)];
            game.diplomacy.alliances = vec![DiplomacyRelationship {
                first: bohemia,
                second: austria,
                start_date: None,
                end_date: None,
                is_enforced: false,
            }];
            for (tag, country) in &mut game.countries {
                let (development, religion) = match tag.as_str() {
                    "HAB" => (6_000.0, "catholic"),
                    "LUN" => (1_499.0, "protestant"),
                    "BOH" => (1_500.0, "catholic"),
                    _ => continue,
                };
                country.raw_development = development;
                country.religion = Some(religion.to_string());
            }
        });

        use Relation::{Ally, Capital, Overlord, OwnedProvince, Owner, Subject};
        use Truth::{False, True, Unknown};
        let is_austria = name(Name::Tag, "HAB");
        let is_vienna = ConditionNode::Province(ProvinceTrigger::ProvinceId, 134);
        let quarter = AtLeast(Number::DevelopmentOfOverlordFraction, 2_500);
        let cases = [
            ("LUN", &[In(Overlord, 1), is_austria][..], True),
            ("LUN", &[In(Overlord, 1), NameOfRoot(Name::Religion)], False),
            ("BOH", &[In(Overlord, 1), NameOfRoot(Name::Religion)], True),
            (
                "LUN",
                &[In(Overlord, 1), NameOfRoot(Name::ReligionGroup)],
                True,
            ),
            ("HAB", &[In(Subject, 2), In(Overlord, 1), is_austria], True),
            ("LUN", &[In(Subject, 1), Always(true)], False),
            // An alliance is of both sides
            ("BOH", &[In(Ally, 1), is_austria], True),
            ("HAB", &[In(Ally, 1), name(Name::Tag, "BOH")], True),
            ("BOH", &[In(Ally, 2), In(OwnedProvince, 1), is_vienna], True),
            (
                "HAB",
                &[In(Ally, 2), In(OwnedProvince, 1), is_vienna],
                False,
            ),
            ("BOH", &[In(Capital, 2), In(Owner, 1), is_austria], False),
            ("HAB", &[In(Capital, 2), In(Owner, 1), is_austria], True),
            // Nothing is true of an overlord that a country does not have
            ("HAB", &[In(Overlord, 1), Always(true)], False),
            ("HAB", &[In(Overlord, 1), UNKNOWN], False),
            ("LUN", &[In(Overlord, 1), UNKNOWN], Unknown),
            // NOT is a NOR
            (
                "HAB",
                &[ConditionNode::None(2), Always(true), UNKNOWN],
                False,
            ),
            // A country is in no province
            ("HAB", &[In(Owner, 1), Always(true)], Unknown),
            ("BOH", &[quarter], True),
            ("LUN", &[quarter], False),
            ("HAB", &[quarter], Unknown),
        ];
        for (tag, nodes, expected) in cases {
            assert_eq!(evaluate(&ws, tag, nodes), expected, "{tag} {nodes:?}");
        }
    }
}
