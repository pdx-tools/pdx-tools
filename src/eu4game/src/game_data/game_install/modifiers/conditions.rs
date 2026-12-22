//! Compile trigger blocks into condition trees. See `ConditionNode` in the game
//! data model for the layout.

use super::{
    fixed_point,
    sources::{decode, sub, subs},
};
use crate::game_data::{
    ConditionNode as Node, ConditionScope as Scope, FlagTrigger as Flag, NameTrigger as Name,
    NumberTrigger as Number, ProvinceTrigger as Province, Relation,
};
use jomini::text::{
    Operator,
    syntax::{Block, Field, Item, Parse, Value},
};
use std::collections::{HashMap, HashSet};

/// How deep scripted triggers may nest before the compiler gives up on one.
const MAX_INLINE_DEPTH: usize = 16;

/// The nodes of one condition
pub type Tree = Vec<Node<String>>;

fn group(node: impl FnOnce(u32) -> Node<String>, children: Vec<Tree>) -> Tree {
    let descendants = children.iter().map(Vec::len).sum::<usize>();
    let mut tree = vec![node(descendants as u32)];
    tree.extend(children.into_iter().flatten());
    tree
}

/// The conjunction of conditions, without those that are always true
pub fn all(mut children: Vec<Tree>) -> Tree {
    children.retain(|x| *x != [Node::Always(true)]);
    match children.len() {
        0 => vec![Node::Always(true)],
        1 => children.remove(0),
        _ => group(Node::All, children),
    }
}

pub fn any(mut children: Vec<Tree>) -> Tree {
    match children.len() {
        0 => vec![Node::Always(false)],
        1 => children.remove(0),
        _ => group(Node::Any, children),
    }
}

pub fn none(children: Vec<Tree>) -> Tree {
    group(Node::None, children)
}

pub fn at_least(trigger: Number, number: i32) -> Tree {
    vec![Node::AtLeast(trigger, number)]
}

/// Whether a country or province has any of the names
pub fn any_name(trigger: Name, names: impl IntoIterator<Item = String>) -> Tree {
    let names = names.into_iter();
    any(names.map(|x| vec![Node::Name(trigger, x)]).collect())
}

/// The triggers that are modeled, by key and by what they compare with. Any
/// other is unsupported.
const NAMES: &[(&[u8], Name)] = &[
    (b"has_dlc", Name::HasDlc),
    (b"tag", Name::Tag),
    (b"was_tag", Name::WasTag),
    (b"has_country_flag", Name::HasCountryFlag),
    (b"has_province_flag", Name::HasProvinceFlag),
    (b"has_government_mechanic", Name::HasGovernmentMechanic),
    (b"has_reform", Name::HasReform),
    (b"government", Name::Government),
    (b"religion", Name::Religion),
    (b"religion_group", Name::ReligionGroup),
    (b"secondary_religion", Name::SecondaryReligion),
    (b"dominant_religion", Name::DominantReligion),
    (b"primary_culture", Name::PrimaryCulture),
    (b"culture", Name::Culture),
    (b"culture_group", Name::CultureGroup),
    (b"technology_group", Name::TechnologyGroup),
    (b"has_idea_group", Name::HasIdeaGroup),
    (b"full_idea_group", Name::FullIdeaGroup),
    (b"has_estate", Name::HasEstate),
    (b"has_estate_privilege", Name::HasEstatePrivilege),
    (b"has_country_modifier", Name::HasCountryModifier),
    (b"has_province_modifier", Name::HasProvinceModifier),
    (b"mission_completed", Name::MissionCompleted),
    (b"current_age", Name::CurrentAge),
    (b"continent", Name::Continent),
    (b"region", Name::Region),
    (b"superregion", Name::Superregion),
    (b"area", Name::Area),
    (b"trade_goods", Name::TradeGoods),
    (b"has_building", Name::HasBuilding),
    (b"has_church_aspect", Name::HasChurchAspect),
    (b"has_personal_deity", Name::HasPersonalDeity),
    (b"has_institution", Name::HasInstitution),
    (b"is_institution_enabled", Name::IsInstitutionEnabled),
    (b"hre_reform_passed", Name::HreReformPassed),
    (b"controlled_by", Name::ControlledBy),
    (b"owned_by", Name::OwnedBy),
    (b"national_focus", Name::NationalFocus),
    (b"has_climate", Name::HasClimate),
    (b"accepted_culture", Name::AcceptedCulture),
    (b"secondary_religion_group", Name::SecondaryReligionGroup),
    (b"is_subject_of_type", Name::IsSubjectOfType),
    (b"war_with", Name::WarWith),
    (b"truce_with", Name::TruceWith),
];

const FLAGS: &[(&[u8], Flag)] = &[
    (b"ai", Flag::Ai),
    (b"is_at_war", Flag::IsAtWar),
    (b"is_capital", Flag::IsCapital),
    (b"is_emperor", Flag::IsEmperor),
    (b"is_emperor_of_china", Flag::IsEmperorOfChina),
    (b"is_elector", Flag::IsElector),
    (b"is_part_of_hre", Flag::IsPartOfHre),
    (b"is_subject", Flag::IsSubject),
    (b"is_excommunicated", Flag::IsExcommunicated),
    (b"is_great_power", Flag::IsGreatPower),
    (b"is_monarch_leader", Flag::IsMonarchLeader),
    (b"has_owner_religion", Flag::HasOwnerReligion),
    (b"has_owner_culture", Flag::HasOwnerCulture),
    (b"has_owner_accepted_culture", Flag::HasOwnerAcceptedCulture),
    (b"has_port", Flag::HasPort),
    (b"is_city", Flag::IsCity),
    (b"is_state", Flag::IsState),
    (b"is_island", Flag::IsIsland),
    (b"revolution_target_exists", Flag::RevolutionTargetExists),
    (b"exists", Flag::Exists),
];

const PROVINCES: &[(&[u8], Province)] = &[
    (b"province_id", Province::ProvinceId),
    (b"owns", Province::Owns),
    (b"owns_core_province", Province::OwnsCoreProvince),
    (b"controls", Province::Controls),
    (b"capital", Province::Capital),
];

const NUMBERS: &[(&[u8], Number)] = &[
    (b"stability", Number::Stability),
    (b"prestige", Number::Prestige),
    (b"legitimacy", Number::Legitimacy),
    (b"army_tradition", Number::ArmyTradition),
    (b"navy_tradition", Number::NavyTradition),
    (b"army_professionalism", Number::ArmyProfessionalism),
    (b"mercantilism", Number::Mercantilism),
    (b"piety", Number::Piety),
    (b"patriarch_authority", Number::PatriarchAuthority),
    (b"absolutism", Number::Absolutism),
    (b"development", Number::Development),
    (b"total_development", Number::TotalDevelopment),
    (b"num_of_cities", Number::NumOfCities),
    (b"num_of_ports", Number::NumOfPorts),
    (b"devastation", Number::Devastation),
    (b"is_year", Number::IsYear),
    (b"meritocracy", Number::Meritocracy),
    (b"power_projection", Number::PowerProjection),
    (b"adm_tech", Number::AdmTech),
    (b"dip_tech", Number::DipTech),
    (b"mil_tech", Number::MilTech),
    (b"adm", Number::Adm),
    (b"dip", Number::Dip),
    (b"mil", Number::Mil),
    (
        b"development_of_overlord_fraction",
        Number::DevelopmentOfOverlordFraction,
    ),
    (b"land_maintenance", Number::LandMaintenance),
];

/// The scopes that a key opens a block of triggers in
const RELATIONS: &[(&[u8], Relation)] = &[
    (b"owner", Relation::Owner),
    (b"capital_scope", Relation::Capital),
    (b"overlord", Relation::Overlord),
    (b"any_subject_country", Relation::Subject),
    (b"any_ally", Relation::Ally),
    (b"any_owned_province", Relation::OwnedProvince),
    (b"crusade_target", Relation::CrusadeTarget),
    (b"any_country", Relation::Country),
    (b"any_known_country", Relation::Country),
    (b"any_province", Relation::Province),
];

/// The game reads trigger keys in any case, as `TAG = AIR`.
fn lookup<T: Copy>(table: &[(&[u8], T)], key: &[u8]) -> Option<T> {
    let mut entries = table.iter();
    let entry = entries.find(|(name, _)| name.eq_ignore_ascii_case(key));
    entry.map(|&(_, value)| value)
}

/// Whether a trigger's value can be a scope, as in `religion = ROOT`. The
/// value of any other trigger is a name that may look like a scope, as in
/// `has_dlc = "Emperor"`.
fn compares_scopes(trigger: Name) -> bool {
    matches!(
        trigger,
        Name::Tag
            | Name::WasTag
            | Name::ControlledBy
            | Name::OwnedBy
            | Name::WarWith
            | Name::TruceWith
            | Name::WarDefender
            | Name::Religion
            | Name::ReligionGroup
            | Name::SecondaryReligion
            | Name::SecondaryReligionGroup
            | Name::DominantReligion
            | Name::PrimaryCulture
            | Name::AcceptedCulture
            | Name::Culture
            | Name::CultureGroup
            | Name::TechnologyGroup
            | Name::Continent
            | Name::Region
            | Name::Superregion
            | Name::Area
            | Name::TradeGoods
    )
}

fn is_scope(value: &[u8]) -> bool {
    let value = value.to_ascii_lowercase();
    matches!(
        value.as_slice(),
        b"root"
            | b"from"
            | b"fromfrom"
            | b"fromfromfrom"
            | b"prev"
            | b"prevprev"
            | b"this"
            | b"owner"
            | b"controller"
            | b"emperor"
            | b"capital"
    ) || value.starts_with(b"event_target:")
}

/// The distinct conditions of a catalog. Condition 0 is always true.
#[derive(Debug)]
pub struct Conditions {
    /// The scope that each condition starts in, and its tree
    pub trees: Vec<(Scope, Tree)>,
    ids: HashMap<(Scope, Tree), u32>,
}

impl Default for Conditions {
    fn default() -> Self {
        Self {
            trees: vec![(Scope::Country, vec![Node::Always(true)])],
            ids: HashMap::new(),
        }
    }
}

impl Conditions {
    /// The id of a condition
    pub fn add(&mut self, scope: Scope, tree: Tree) -> u32 {
        if tree == [Node::Always(true)] {
            return 0;
        }
        let key = (scope, tree);
        if let Some(&id) = self.ids.get(&key) {
            return id;
        }
        let id = self.trees.len() as u32;
        self.trees.push(key.clone());
        self.ids.insert(key, id);
        id
    }
}

/// The parts of the script that triggers refer to by name.
#[derive(Debug)]
pub struct Script<'t, 'a> {
    /// The bodies of common/scripted_triggers
    triggers: HashMap<&'a [u8], Block<'t, 'a>>,
    /// The reforms of common/government_reforms that give each custom
    /// attribute. Without the attributes that another reform takes away, as it
    /// is not known which reform prevails.
    attributes: HashMap<&'a [u8], Vec<Giver<'t, 'a>>>,
}

/// A reform that gives an attribute, and the trigger that it does so under
type Giver<'t, 'a> = (&'a [u8], Option<Block<'t, 'a>>);

impl<'t, 'a> Script<'t, 'a> {
    pub fn new(triggers: &'t [Parse<'a>], reforms: &'t [Parse<'a>]) -> Self {
        fn blocks<'t, 'a>(
            parses: &'t [Parse<'a>],
        ) -> impl Iterator<Item = (&'a [u8], Block<'t, 'a>)> {
            let fields = parses.iter().flat_map(|parse| parse.ast().fields());
            fields.filter_map(|x| Some((x.key().as_bytes(), x.value()?.as_block()?)))
        }

        // Of duplicate definitions the first is kept, as for modifier sources
        let mut trigger_blocks = HashMap::new();
        for (name, block) in blocks(triggers) {
            trigger_blocks.entry(name).or_insert(block);
        }

        let mut attributes = HashMap::<_, Vec<_>>::new();
        let mut taken = HashSet::new();
        for (reform, block) in blocks(reforms) {
            let conditional = subs(block, b"conditional");
            let conditional = conditional.map(|x| (sub(x, b"allow"), x));
            for (allow, block) in std::iter::once((None, block)).chain(conditional) {
                let fields = subs(block, b"custom_attributes").flat_map(|x| x.fields());
                for field in fields {
                    let attribute = field.key().as_bytes();
                    let value = field.value().and_then(|x| x.as_scalar_token());
                    if value.is_some_and(|x| x.as_bytes() == b"yes") {
                        attributes
                            .entry(attribute)
                            .or_default()
                            .push((reform, allow));
                    } else {
                        taken.insert(attribute);
                    }
                }
            }
        }
        attributes.retain(|attribute, _| !taken.contains(attribute));

        Self {
            triggers: trigger_blocks,
            attributes,
        }
    }

    /// The conjunction of the triggers of a block
    pub fn compile(&self, block: Block<'t, 'a>) -> Tree {
        let mut compiler = Compiler {
            script: self,
            params: Vec::new(),
            attributes: Vec::new(),
        };
        compiler.conjunction(block)
    }
}

struct Compiler<'s, 't, 'a> {
    script: &'s Script<'t, 'a>,
    /// The arguments of each scripted trigger being inlined
    params: Vec<HashMap<Vec<u8>, Vec<u8>>>,
    /// The government attributes whose reforms are being inlined
    attributes: Vec<Vec<u8>>,
}

enum Statement<'t, 'a> {
    Field(Field<'t, 'a>),
    /// A bare value, as a `$trigger$` parameter in a block
    Value(Value<'t, 'a>),
}

fn unsupported(name: &[u8]) -> Tree {
    vec![Node::Unsupported(decode(name))]
}

impl<'t, 'a> Compiler<'_, 't, 'a> {
    /// The statements of a block, with the bodies of `[[param]]` blocks of a
    /// scripted trigger flattened by its arguments.
    fn statements(
        &self,
        items: impl Iterator<Item = Item<'t, 'a>>,
        out: &mut Vec<Statement<'t, 'a>>,
    ) {
        let args = self.params.last();
        let has_param = |name: &[u8]| args.is_some_and(|args| args.contains_key(name));
        for item in items {
            match item {
                Item::Field(field) => out.push(Statement::Field(field)),
                Item::Value(value) => out.push(Statement::Value(value)),
                Item::Parameter(param)
                    if param.name().is_some_and(|name| has_param(name.as_bytes())) =>
                {
                    self.statements(param.items(), out);
                }
                Item::UndefinedParameter(param)
                    if param.name().is_some_and(|name| !has_param(name.as_bytes())) =>
                {
                    self.statements(param.items(), out);
                }
                _ => {}
            }
        }
    }

    /// The condition of each statement
    fn items(&mut self, items: impl Iterator<Item = Item<'t, 'a>>) -> Vec<Tree> {
        let mut statements = Vec::new();
        self.statements(items, &mut statements);
        let mut trees = Vec::new();
        let mut iter = statements.into_iter().peekable();
        while let Some(statement) = iter.next() {
            let field = match statement {
                Statement::Field(field) => field,
                Statement::Value(value) => {
                    let text = value.as_scalar_token().map(|x| x.as_bytes());
                    trees.push(unsupported(text.unwrap_or(b"{")));
                    continue;
                }
            };
            if !field.key_is(b"if") {
                trees.extend(self.field(field));
                continue;
            }

            let mut branches = vec![field];
            while let Some(Statement::Field(next)) = iter.next_if(
                |x| matches!(x, Statement::Field(x) if x.key_is(b"else_if") || x.key_is(b"else")),
            ) {
                branches.push(next);
                if next.key_is(b"else") {
                    break;
                }
            }
            trees.push(self.if_chain(&branches));
        }
        trees
    }

    fn conjunction(&mut self, block: Block<'t, 'a>) -> Tree {
        all(self.items(block.items()))
    }

    /// An `if`, `else_if`, ..., `else` chain is true when the body of the
    /// first branch whose limit holds is true, or when no limit holds and
    /// there is no `else`. A branch without a limit always holds, like an
    /// `else`.
    fn if_chain(&mut self, branches: &[Field<'t, 'a>]) -> Tree {
        let mut terms = Vec::new();
        // That the limits of the branches so far do not hold
        let mut failed = Vec::new();
        for branch in branches {
            let Some(block) = branch.value().and_then(|x| x.as_block()) else {
                return unsupported(b"if");
            };
            let limit = block.get(b"limit").and_then(|x| x.value()?.as_block());
            let limit = limit.map(|x| self.conjunction(x));
            let body = block
                .items()
                .filter(|item| item.as_field().is_none_or(|field| !field.key_is(b"limit")));
            let mut term = failed.clone();
            term.extend(limit.clone());
            term.extend(self.items(body));
            terms.push(all(term));
            match limit {
                Some(limit) if !branch.key_is(b"else") => failed.push(none(vec![limit])),
                _ => return any(terms),
            }
        }
        terms.push(all(failed));
        any(terms)
    }

    /// The text of a scalar with the arguments of the scripted trigger being
    /// inlined substituted for its `$param$`s. None if a parameter has no
    /// argument.
    fn substitute(&self, text: &[u8]) -> Option<Vec<u8>> {
        if !text.contains(&b'$') {
            return Some(text.to_vec());
        }
        let args = self.params.last()?;
        let mut out = Vec::with_capacity(text.len());
        let mut parts = text.split(|&b| b == b'$');
        out.extend_from_slice(parts.next()?);
        while let Some(name) = parts.next() {
            let rest = parts.next()?;
            out.extend_from_slice(args.get(name)?);
            out.extend_from_slice(rest);
        }
        Some(out)
    }

    fn scalar(&self, value: Option<Value<'t, 'a>>) -> Option<Vec<u8>> {
        let token = value?.as_scalar_token()?;
        self.substitute(token.as_bytes())
    }

    /// The condition of a field, or None when it is only for display
    fn field(&mut self, field: Field<'t, 'a>) -> Option<Tree> {
        let key = field.key().as_bytes();
        let value = field.value();
        let block = value.and_then(|v| v.as_block());
        if let Some(relation) = lookup(RELATIONS, key) {
            return Some(match block {
                Some(block) => group(|n| Node::In(relation, n), vec![self.conjunction(block)]),
                None => unsupported(key),
            });
        }

        // The game reads trigger keys in any case
        let lower = key.to_ascii_lowercase();
        let tree = match (lower.as_slice(), block) {
            (b"tooltip" | b"desc", _) => return None,
            (b"and" | b"custom_trigger_tooltip" | b"hidden_trigger", Some(block)) => {
                self.conjunction(block)
            }
            (b"nand", Some(block)) => none(vec![self.conjunction(block)]),
            (b"or", Some(block)) => any(self.items(block.items())),
            // NOT is a NOR
            (b"not" | b"nor", Some(block)) => none(self.items(block.items())),
            (b"is_in_war", Some(block)) => {
                let mut fields = block.fields();
                match (fields.next(), fields.next()) {
                    (Some(field), None) if field.key_is(b"defenders") => self
                        .name(Name::WarDefender, field)
                        .unwrap_or_else(|| unsupported(key)),
                    _ => unsupported(key),
                }
            }
            (b"has_government_attribute", _) => self.government_attribute(key, value),
            (b"always", _) => match self.scalar(value).as_deref() {
                Some(b"yes") => vec![Node::Always(true)],
                Some(b"no") => vec![Node::Always(false)],
                _ => unsupported(key),
            },
            _ => {
                let scripted = self.script.triggers.get(key);
                let scripted = scripted.or_else(|| self.script.triggers.get(lower.as_slice()));
                if let Some(&body) = scripted {
                    self.inline(key, body, value)
                } else {
                    self.trigger(field).unwrap_or_else(|| unsupported(key))
                }
            }
        };
        Some(tree)
    }

    /// Whether a country has a reform that gives an attribute
    fn government_attribute(&mut self, key: &[u8], value: Option<Value<'t, 'a>>) -> Tree {
        let attribute = self.scalar(value).unwrap_or_default();
        let reforms = self.script.attributes.get(attribute.as_slice());
        // An allow can ask for the attribute that it gives
        let repeated = self.attributes.contains(&attribute);
        let deep = self.params.len() >= MAX_INLINE_DEPTH;
        let Some(reforms) = reforms.filter(|_| !repeated && !deep) else {
            return unsupported(key);
        };
        self.attributes.push(attribute);
        let mut trees = Vec::new();
        for &(reform, allow) in reforms {
            let mut tree = vec![vec![Node::Name(Name::HasReform, decode(reform))]];
            if let Some(allow) = allow {
                // A script of its own, without the arguments of a caller
                self.params.push(HashMap::new());
                tree.push(self.conjunction(allow));
                self.params.pop();
            }
            trees.push(all(tree));
        }
        self.attributes.pop();
        any(trees)
    }

    fn inline(&mut self, key: &[u8], body: Block<'t, 'a>, value: Option<Value<'t, 'a>>) -> Tree {
        if self.params.len() >= MAX_INLINE_DEPTH {
            return unsupported(key);
        }

        let (args, negate) = match value {
            Some(Value::Block(block)) => {
                let mut args = HashMap::new();
                for field in block.fields() {
                    let Some(arg) = self.scalar(field.value()) else {
                        return unsupported(key);
                    };
                    args.insert(field.key().as_bytes().to_vec(), arg);
                }
                (args, false)
            }
            _ => match self.scalar(value).as_deref() {
                Some(b"yes") => (HashMap::new(), false),
                Some(b"no") => (HashMap::new(), true),
                _ => return unsupported(key),
            },
        };

        self.params.push(args);
        let tree = self.conjunction(body);
        self.params.pop();
        if negate { none(vec![tree]) } else { tree }
    }

    /// What a field is equal to
    fn equal(&self, field: Field<'t, 'a>) -> Option<Vec<u8>> {
        self.scalar(field.value())
            .filter(|_| field.op() == Some(Operator::Equal))
    }

    /// A trigger that compares with a value, or None when it is not modeled
    fn trigger(&self, field: Field<'t, 'a>) -> Option<Tree> {
        let key = field.key().as_bytes();
        if let Some(name) = lookup(NAMES, key) {
            self.name(name, field)
        } else if let Some(flag) = lookup(FLAGS, key) {
            let flag = vec![Node::Flag(flag)];
            match self.equal(field)?.as_slice() {
                b"yes" => Some(flag),
                b"no" => Some(none(vec![flag])),
                _ => None,
            }
        } else if let Some(province) = lookup(PROVINCES, key) {
            let id = std::str::from_utf8(&self.equal(field)?)
                .ok()?
                .parse()
                .ok()?;
            Some(vec![Node::Province(province, id)])
        } else if let Some(number) = lookup(NUMBERS, key) {
            self.compare(field, |x| Node::AtLeast(number, x))
        } else if key.eq_ignore_ascii_case(b"estate_loyalty") {
            let block = field.value()?.as_block()?;
            let estate = decode(&self.scalar(block.get(b"estate")?.value())?);
            self.compare(block.get(b"loyalty")?, |x| Node::EstateLoyalty(estate, x))
        } else {
            None
        }
    }

    fn name(&self, trigger: Name, field: Field<'t, 'a>) -> Option<Tree> {
        let name = self.equal(field)?;
        // A condition tracks only the scope it starts in, so ROOT is the only
        // scope it can compare with, like `religion = ROOT`
        if name.eq_ignore_ascii_case(b"root")
            && matches!(
                trigger,
                Name::Religion
                    | Name::ReligionGroup
                    | Name::ControlledBy
                    | Name::WarWith
                    | Name::TruceWith
                    | Name::WarDefender
            )
        {
            return Some(vec![Node::NameOfRoot(trigger)]);
        }
        let unknown = (compares_scopes(trigger) && is_scope(&name)) || name.contains(&b'$');
        (!unknown).then(|| vec![Node::Name(trigger, decode(&name))])
    }

    /// A comparison with a number, by a node that is true when a value is at
    /// least a number
    fn compare(
        &self,
        field: Field<'t, 'a>,
        at_least: impl FnOnce(i32) -> Node<String>,
    ) -> Option<Tree> {
        let number = self.scalar(field.value())?;
        let number = fixed_point(std::str::from_utf8(&number).ok()?).ok()??;
        let next = number.saturating_add(1);
        match field.op()? {
            Operator::Equal | Operator::GreaterThanEqual => Some(vec![at_least(number)]),
            Operator::GreaterThan => Some(vec![at_least(next)]),
            Operator::LessThan => Some(none(vec![vec![at_least(number)]])),
            Operator::LessThanEqual => Some(none(vec![vec![at_least(next)]])),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game_data::condition_text;
    use jomini::text::syntax;

    #[test]
    fn test_condition_compiler() {
        let triggers = [syntax::parse(
            b"is_big = { total_development = $amount$ }
            at_peace = { is_at_war = no }
            flags = { has_country_flag = a [[extra] has_country_flag = $extra$ ] [[!extra] has_country_flag = none ] }
            recursive = { recursive = yes }",
        )];
        let reforms = [syntax::parse(
            b"one = { custom_attributes = { common = yes lost = yes rare = yes } }
            two = {
                custom_attributes = { common = yes }
                conditional = { allow = { ai = yes } custom_attributes = { allowed = yes lost = no } }
            }
            three = {
                conditional = { allow = { has_government_attribute = itself } custom_attributes = { itself = yes } }
            }",
        )];
        let script = Script::new(&triggers, &reforms);
        let compile = |trigger: &str| {
            let data = format!("trigger = {{ {trigger} }}");
            let parse = syntax::parse(data.as_bytes());
            let block = parse.ast().get(b"trigger").unwrap().value().unwrap();
            condition_text(&script.compile(block.as_block().unwrap()))
        };

        let cases = [
            // Keys in any case, and a NOT is a NOR
            ("TAG = AIR", "Tag:AIR"),
            (
                "NOT = { tag = FRA religion = catholic }",
                "None(Tag:FRA, Religion:catholic)",
            ),
            (
                "NAND = { ai = yes is_at_war = yes }",
                "None(All(Ai, IsAtWar))",
            ),
            ("nor = { ai = yes }", "None(Ai)"),
            // Comparisons, as at least the number
            ("stability < 1", "None(Stability>=10000)"),
            ("prestige <= 50", "None(Prestige>=500001)"),
            ("stability > 0", "Stability>=1"),
            // Scripted triggers: arguments, optional blocks, negation, depth
            ("is_big = { amount = 100 }", "TotalDevelopment>=1000000"),
            ("at_peace = no", "None(None(IsAtWar))"),
            (
                "flags = { extra = b }",
                "All(HasCountryFlag:a, HasCountryFlag:b)",
            ),
            ("flags = yes", "All(HasCountryFlag:a, HasCountryFlag:none)"),
            ("recursive = yes", "Unsupported:recursive"),
            // Scopes and estates
            (
                "owner = { culture_group = x ai = yes }",
                "Owner(All(CultureGroup:x, Ai))",
            ),
            // Quantifiers, with the length of their body
            (
                "overlord = { ai = yes is_at_war = yes }",
                "Overlord(All(Ai, IsAtWar))",
            ),
            (
                "any_ally = { any_owned_province = { has_port = yes } }",
                "Ally(OwnedProvince(HasPort))",
            ),
            ("any_subject_country = { ai = yes }", "Subject(Ai)"),
            ("overlord = FRA", "Unsupported:overlord"),
            // Only some comparisons with ROOT are modeled
            (
                "religion_group = ROOT culture = ROOT",
                "All(ReligionGroup:ROOT, Unsupported:culture)",
            ),
            (
                "estate_loyalty = { estate = estate_nobles loyalty = 50 }",
                "EstateLoyalty:estate_nobles>=500000",
            ),
            // A branch without a limit always holds
            ("if = { prestige = 10 }", "Prestige>=100000"),
            (
                "if = { limit = { ai = yes } stability = 2 }
                 else_if = { limit = { is_at_war = yes } stability = 1 }
                 else = { stability > 0 }",
                "Any(All(Ai, Stability>=20000), All(None(Ai), IsAtWar, Stability>=10000), All(None(Ai), None(IsAtWar), Stability>=1))",
            ),
            (
                "if = { limit = { ai = yes } stability = 2 }",
                "Any(All(Ai, Stability>=20000), None(Ai))",
            ),
            // Quantifiers hold the length of their body
            (
                "any_known_country = {
                    NOT = { religion = root }
                    OR = { war_with = root truce_with = FRA }
                }
                ai = yes",
                "All(Country(All(None(Religion:ROOT), Any(WarWith:ROOT, TruceWith:FRA))), Ai)",
            ),
            (
                "crusade_target = { any_province = { controlled_by = ROOT } exists = yes }",
                "CrusadeTarget(All(Province(ControlledBy:ROOT), Exists))",
            ),
            // The only part of a war that is modeled
            ("is_in_war = { defenders = ROOT }", "WarDefender:ROOT"),
            (
                "is_in_war = { defenders = ROOT casus_belli = cb_crusade }",
                "Unsupported:is_in_war",
            ),
            ("is_in_war = { attackers = ROOT }", "Unsupported:is_in_war"),
            // Attributes by the reforms that give them, unless one takes them
            ("has_government_attribute = rare", "HasReform:one"),
            (
                "has_government_attribute = common",
                "Any(HasReform:one, HasReform:two)",
            ),
            (
                "has_government_attribute = allowed",
                "All(HasReform:two, Ai)",
            ),
            (
                "has_government_attribute = lost",
                "Unsupported:has_government_attribute",
            ),
            // Comparisons with other scopes are not modeled, but a name can look
            // like a scope
            (
                "tag = emperor culture = event_target:x",
                "All(Unsupported:tag, Unsupported:culture)",
            ),
            (
                "has_dlc = \"Emperor\" has_country_flag = owner",
                "All(HasDlc:Emperor, HasCountryFlag:owner)",
            ),
            // Always true folds away from a conjunction
            (
                "always = yes OR = { always = yes ai = yes }",
                "Any(true, Ai)",
            ),
            ("always = yes", "true"),
        ];
        for (trigger, expected) in cases {
            assert_eq!(compile(trigger), expected, "{trigger}");
        }

        // An attribute that its own allow asks for is not inlined again
        assert_eq!(
            compile("has_government_attribute = itself"),
            "All(HasReform:three, Unsupported:has_government_attribute)"
        );
    }
}
