//! Compile trigger blocks into postfix programs for a three-valued stack
//! machine. See `ConditionOp` in the game data model for the word layout.

use super::{
    fixed_point,
    sources::{sub, subs},
};
use crate::game_data::{ConditionOp as Op, ConditionScope as Scope};
use jomini::{
    Encoding, Windows1252Encoding,
    text::{
        Operator,
        syntax::{Block, Field, Item, Parse, Value},
    },
};
use std::collections::{HashMap, HashSet};

const MAX_OPERAND: u32 = (1 << 24) - 1;

/// How deep scripted triggers may nest before the compiler gives up on one.
const MAX_INLINE_DEPTH: usize = 16;

#[derive(Debug, Clone, Copy)]
enum Atom {
    Str(Op),
    Bool(Op),
    Num(Op),
    Province(Op),
    Estate(Op),
}

/// The triggers that the compiler models, by key.
const ATOMS: &[(&[u8], Atom)] = &[
    (b"has_dlc", Atom::Str(Op::HasDlc)),
    (b"tag", Atom::Str(Op::Tag)),
    (b"was_tag", Atom::Str(Op::WasTag)),
    (b"has_country_flag", Atom::Str(Op::HasCountryFlag)),
    (b"has_global_flag", Atom::Str(Op::HasGlobalFlag)),
    (b"has_province_flag", Atom::Str(Op::HasProvinceFlag)),
    (
        b"has_government_mechanic",
        Atom::Str(Op::HasGovernmentMechanic),
    ),
    (b"has_reform", Atom::Str(Op::HasReform)),
    (b"government", Atom::Str(Op::Government)),
    (b"religion", Atom::Str(Op::Religion)),
    (b"religion_group", Atom::Str(Op::ReligionGroup)),
    (b"secondary_religion", Atom::Str(Op::SecondaryReligion)),
    (b"dominant_religion", Atom::Str(Op::DominantReligion)),
    (b"primary_culture", Atom::Str(Op::PrimaryCulture)),
    (b"culture", Atom::Str(Op::Culture)),
    (b"culture_group", Atom::Str(Op::CultureGroup)),
    (b"technology_group", Atom::Str(Op::TechnologyGroup)),
    (b"has_idea", Atom::Str(Op::HasIdea)),
    (b"has_idea_group", Atom::Str(Op::HasIdeaGroup)),
    (b"full_idea_group", Atom::Str(Op::FullIdeaGroup)),
    (b"has_estate", Atom::Str(Op::HasEstate)),
    (b"has_estate_privilege", Atom::Str(Op::HasEstatePrivilege)),
    (b"has_country_modifier", Atom::Str(Op::HasCountryModifier)),
    (b"has_province_modifier", Atom::Str(Op::HasProvinceModifier)),
    (b"mission_completed", Atom::Str(Op::MissionCompleted)),
    (b"current_age", Atom::Str(Op::CurrentAge)),
    (b"continent", Atom::Str(Op::Continent)),
    (b"region", Atom::Str(Op::Region)),
    (b"superregion", Atom::Str(Op::Superregion)),
    (b"area", Atom::Str(Op::Area)),
    (b"trade_goods", Atom::Str(Op::TradeGoods)),
    (b"has_building", Atom::Str(Op::HasBuilding)),
    (b"has_church_aspect", Atom::Str(Op::HasChurchAspect)),
    (b"has_personal_deity", Atom::Str(Op::HasPersonalDeity)),
    (b"has_institution", Atom::Str(Op::HasInstitution)),
    (
        b"is_institution_enabled",
        Atom::Str(Op::IsInstitutionEnabled),
    ),
    (b"is_religion_enabled", Atom::Str(Op::IsReligionEnabled)),
    (b"hre_religion", Atom::Str(Op::HreReligion)),
    (b"hre_reform_passed", Atom::Str(Op::HreReformPassed)),
    (b"has_harmonized_with", Atom::Str(Op::HasHarmonizedWith)),
    (b"controlled_by", Atom::Str(Op::ControlledBy)),
    (b"owned_by", Atom::Str(Op::OwnedBy)),
    (b"national_focus", Atom::Str(Op::NationalFocus)),
    (b"has_climate", Atom::Str(Op::HasClimate)),
    (b"accepted_culture", Atom::Str(Op::AcceptedCulture)),
    (
        b"secondary_religion_group",
        Atom::Str(Op::SecondaryReligionGroup),
    ),
    (b"is_subject_of_type", Atom::Str(Op::IsSubjectOfType)),
    (b"war_with", Atom::Str(Op::WarWith)),
    (b"truce_with", Atom::Str(Op::TruceWith)),
    (b"province_id", Atom::Province(Op::ProvinceId)),
    (b"owns", Atom::Province(Op::Owns)),
    (b"owns_core_province", Atom::Province(Op::OwnsCoreProvince)),
    (b"controls", Atom::Province(Op::Controls)),
    (b"has_discovered", Atom::Province(Op::HasDiscovered)),
    (b"capital", Atom::Province(Op::Capital)),
    (b"ai", Atom::Bool(Op::Ai)),
    (b"is_at_war", Atom::Bool(Op::IsAtWar)),
    (b"is_capital", Atom::Bool(Op::IsCapital)),
    (b"is_emperor", Atom::Bool(Op::IsEmperor)),
    (b"is_emperor_of_china", Atom::Bool(Op::IsEmperorOfChina)),
    (b"is_elector", Atom::Bool(Op::IsElector)),
    (b"is_part_of_hre", Atom::Bool(Op::IsPartOfHre)),
    (b"is_subject", Atom::Bool(Op::IsSubject)),
    (b"is_revolutionary", Atom::Bool(Op::IsRevolutionary)),
    (b"is_religion_reformed", Atom::Bool(Op::IsReligionReformed)),
    (b"is_excommunicated", Atom::Bool(Op::IsExcommunicated)),
    (b"is_great_power", Atom::Bool(Op::IsGreatPower)),
    (b"is_monarch_leader", Atom::Bool(Op::IsMonarchLeader)),
    (b"has_owner_religion", Atom::Bool(Op::HasOwnerReligion)),
    (b"has_owner_culture", Atom::Bool(Op::HasOwnerCulture)),
    (
        b"has_owner_accepted_culture",
        Atom::Bool(Op::HasOwnerAcceptedCulture),
    ),
    (b"has_port", Atom::Bool(Op::HasPort)),
    (b"is_city", Atom::Bool(Op::IsCity)),
    (b"is_state", Atom::Bool(Op::IsState)),
    (b"is_island", Atom::Bool(Op::IsIsland)),
    (b"hre_religion_locked", Atom::Bool(Op::HreReligionLocked)),
    (
        b"normal_or_historical_nations",
        Atom::Bool(Op::NormalOrHistoricalNations),
    ),
    (b"is_federation_nation", Atom::Bool(Op::IsFederationNation)),
    (
        b"revolution_target_exists",
        Atom::Bool(Op::RevolutionTargetExists),
    ),
    (b"exists", Atom::Bool(Op::Exists)),
    (b"stability", Atom::Num(Op::Stability)),
    (b"prestige", Atom::Num(Op::Prestige)),
    (b"legitimacy", Atom::Num(Op::Legitimacy)),
    (b"army_tradition", Atom::Num(Op::ArmyTradition)),
    (b"navy_tradition", Atom::Num(Op::NavyTradition)),
    (b"army_professionalism", Atom::Num(Op::ArmyProfessionalism)),
    (b"mercantilism", Atom::Num(Op::Mercantilism)),
    (b"piety", Atom::Num(Op::Piety)),
    (b"patriarch_authority", Atom::Num(Op::PatriarchAuthority)),
    (b"absolutism", Atom::Num(Op::Absolutism)),
    (b"development", Atom::Num(Op::Development)),
    (b"total_development", Atom::Num(Op::TotalDevelopment)),
    (b"num_of_cities", Atom::Num(Op::NumOfCities)),
    (b"num_of_ports", Atom::Num(Op::NumOfPorts)),
    (b"devastation", Atom::Num(Op::Devastation)),
    (b"is_year", Atom::Num(Op::IsYear)),
    (b"meritocracy", Atom::Num(Op::Meritocracy)),
    (b"power_projection", Atom::Num(Op::PowerProjection)),
    (b"adm_tech", Atom::Num(Op::AdmTech)),
    (b"dip_tech", Atom::Num(Op::DipTech)),
    (b"mil_tech", Atom::Num(Op::MilTech)),
    (b"adm", Atom::Num(Op::Adm)),
    (b"dip", Atom::Num(Op::Dip)),
    (b"mil", Atom::Num(Op::Mil)),
    (
        b"development_of_overlord_fraction",
        Atom::Num(Op::DevelopmentOfOverlordFraction),
    ),
    (b"land_maintenance", Atom::Num(Op::LandMaintenance)),
    (b"estate_loyalty", Atom::Estate(Op::EstateLoyalty)),
    (b"estate_influence", Atom::Estate(Op::EstateInfluence)),
];

/// The atom of a trigger key. The game reads trigger keys in any case, as
/// `TAG = AIR`.
fn atom(key: &[u8]) -> Option<Atom> {
    ATOMS
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case(key))
        .map(|&(_, atom)| atom)
}

/// Whether a trigger's value can be a scope, as in `religion = ROOT`. The
/// value of any other trigger is a name that may look like a scope, as in
/// `has_dlc = "Emperor"`.
fn compares_scopes(op: Op) -> bool {
    matches!(
        op,
        Op::Tag
            | Op::WasTag
            | Op::ControlledBy
            | Op::OwnedBy
            | Op::WarWith
            | Op::TruceWith
            | Op::WarDefender
            | Op::Religion
            | Op::ReligionGroup
            | Op::SecondaryReligion
            | Op::SecondaryReligionGroup
            | Op::DominantReligion
            | Op::HreReligion
            | Op::HasHarmonizedWith
            | Op::PrimaryCulture
            | Op::AcceptedCulture
            | Op::Culture
            | Op::CultureGroup
            | Op::TechnologyGroup
            | Op::Continent
            | Op::Region
            | Op::Superregion
            | Op::Area
            | Op::TradeGoods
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

pub fn word(op: Op, operand: u32) -> u32 {
    debug_assert!(operand <= MAX_OPERAND);
    (u32::from(op as u8) << 24) | operand
}

/// The interned condition programs of a catalog. Condition 0 is the empty,
/// unconditional program.
#[derive(Debug)]
pub struct Conditions {
    pub programs: Vec<Vec<u32>>,
    /// The scope that each program starts in
    pub scopes: Vec<Scope>,
    ids: HashMap<(Scope, Vec<u32>), u32>,
    pub strings: Vec<String>,
    string_ids: HashMap<String, u32>,
    pub numbers: Vec<i32>,
    number_ids: HashMap<i32, u32>,
}

impl Default for Conditions {
    fn default() -> Self {
        Self {
            programs: vec![Vec::new()],
            scopes: vec![Scope::Country],
            ids: HashMap::new(),
            strings: Vec::new(),
            string_ids: HashMap::new(),
            numbers: Vec::new(),
            number_ids: HashMap::new(),
        }
    }
}

impl Conditions {
    pub fn string(&mut self, s: &str) -> anyhow::Result<u32> {
        if let Some(&id) = self.string_ids.get(s) {
            return Ok(id);
        }
        let id = self.strings.len() as u32;
        anyhow::ensure!(id <= MAX_OPERAND, "too many condition strings");
        self.strings.push(s.to_string());
        self.string_ids.insert(s.to_string(), id);
        Ok(id)
    }

    fn number(&mut self, value: i32) -> anyhow::Result<u32> {
        if let Some(&id) = self.number_ids.get(&value) {
            return Ok(id);
        }
        let id = self.numbers.len() as u32;
        anyhow::ensure!(id <= MAX_OPERAND, "too many condition numbers");
        self.numbers.push(value);
        self.number_ids.insert(value, id);
        Ok(id)
    }

    /// A numeric atom that is true when the value is at least the number
    pub fn at_least(&mut self, op: Op, number: i32) -> anyhow::Result<u32> {
        Ok(word(op, self.number(number)?))
    }

    /// Intern a program and return its condition id. A program that is
    /// always true is condition 0.
    pub fn add(&mut self, scope: Scope, program: Vec<u32>) -> u32 {
        if program.is_empty() || program == [word(Op::True, 0)] {
            return 0;
        }
        let key = (scope, program);
        if let Some(&id) = self.ids.get(&key) {
            return id;
        }
        let id = self.programs.len() as u32;
        self.programs.push(key.1.clone());
        self.scopes.push(scope);
        self.ids.insert(key, id);
        id
    }

    /// Compile the conjunction of atoms and trigger blocks that starts in a
    /// scope.
    pub fn compile<'t, 'a>(
        &mut self,
        script: &Script<'t, 'a>,
        scope: Scope,
        atoms: &[u32],
        blocks: &[Block<'t, 'a>],
    ) -> anyhow::Result<u32> {
        let mut compiler = Compiler {
            conditions: self,
            script,
            words: atoms.to_vec(),
            params: Vec::new(),
            attributes: Vec::new(),
        };
        let mut pushed = atoms.len();
        for block in blocks {
            pushed += compiler.items(block.items(), Fold::True)?;
        }
        if pushed > 1 {
            compiler.push(Op::And, pushed as u32);
        }
        let words = compiler.words;
        Ok(self.add(scope, words))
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
}

struct Compiler<'c, 's, 't, 'a> {
    conditions: &'c mut Conditions,
    script: &'s Script<'t, 'a>,
    words: Vec<u32>,
    /// The arguments of each scripted trigger being inlined
    params: Vec<HashMap<Vec<u8>, Vec<u8>>>,
    /// The government attributes whose reforms are being inlined
    attributes: Vec<Vec<u8>>,
}

/// Whether a list of statements drops the ones that are always true, as a
/// conjunction may.
#[derive(Clone, Copy, PartialEq)]
enum Fold {
    True,
    None,
}

enum Statement<'t, 'a> {
    Field(Field<'t, 'a>),
    /// A bare value, as a `$trigger$` parameter in a block
    Value(Value<'t, 'a>),
}

impl<'t, 'a> Compiler<'_, '_, 't, 'a> {
    fn push(&mut self, op: Op, operand: u32) {
        self.words.push(word(op, operand));
    }

    fn unsupported(&mut self, name: &[u8]) -> anyhow::Result<()> {
        let name = Windows1252Encoding::new().decode(name);
        let id = self.conditions.string(&name)?;
        self.push(Op::Unsupported, id);
        Ok(())
    }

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

    /// Compile each statement and return how many values were pushed.
    fn items(
        &mut self,
        items: impl Iterator<Item = Item<'t, 'a>>,
        fold: Fold,
    ) -> anyhow::Result<usize> {
        let mut statements = Vec::new();
        self.statements(items, &mut statements);
        let mut pushed = 0;
        let mut iter = statements.into_iter().peekable();
        while let Some(statement) = iter.next() {
            let start = self.words.len();
            let field = match statement {
                Statement::Field(field) => field,
                Statement::Value(value) => {
                    let text = value
                        .as_scalar_token()
                        .map(|x| x.as_bytes())
                        .unwrap_or(b"{");
                    self.unsupported(text)?;
                    pushed += 1;
                    continue;
                }
            };

            if field.key_is(b"if") {
                let mut branches = vec![field];
                while let Some(Statement::Field(next)) = iter.peek() {
                    if !(next.key_is(b"else_if") || next.key_is(b"else")) {
                        break;
                    }
                    let is_else = next.key_is(b"else");
                    let Some(Statement::Field(next)) = iter.next() else {
                        unreachable!()
                    };
                    branches.push(next);
                    if is_else {
                        break;
                    }
                }
                self.if_chain(&branches)?;
                pushed += 1;
            } else if self.field(field)? {
                pushed += 1;
            }
            if fold == Fold::True && self.words[start..] == [word(Op::True, 0)] {
                self.words.truncate(start);
                pushed -= 1;
            }
        }
        Ok(pushed)
    }

    /// Push one value for the conjunction of a block's statements.
    fn conjunction(&mut self, block: Block<'t, 'a>) -> anyhow::Result<()> {
        match self.items(block.items(), Fold::True)? {
            0 => self.push(Op::True, 0),
            1 => {}
            n => self.push(Op::And, n as u32),
        }
        Ok(())
    }

    /// An `if`, `else_if`, ..., `else` chain is true when the body of the
    /// first branch whose limit holds is true, or when no limit holds and
    /// there is no `else`. A branch without a limit always holds, like an
    /// `else`.
    fn if_chain(&mut self, branches: &[Field<'t, 'a>]) -> anyhow::Result<()> {
        let Some(blocks) = branches
            .iter()
            .map(|branch| branch.value()?.as_block())
            .collect::<Option<Vec<_>>>()
        else {
            return self.unsupported(b"if");
        };

        let mut limits = Vec::new();
        let mut terms = 0;
        let mut has_else = false;
        for (branch, block) in branches.iter().zip(blocks) {
            let limit = block.get(b"limit").and_then(|x| x.value()?.as_block());
            let always = branch.key_is(b"else") || limit.is_none();

            // Earlier limits that failed
            for &earlier in &limits {
                self.conjunction(earlier)?;
                self.push(Op::Not, 1);
            }
            let mut pushed = limits.len();
            if let Some(limit) = limit {
                self.conjunction(limit)?;
                pushed += 1;
            }
            let body = block
                .items()
                .filter(|item| item.as_field().is_none_or(|field| !field.key_is(b"limit")));
            pushed += self.items(body, Fold::True)?;
            match pushed {
                0 => self.push(Op::True, 0),
                1 => {}
                n => self.push(Op::And, n as u32),
            }
            terms += 1;
            match limit {
                Some(limit) if !always => limits.push(limit),
                _ => {
                    has_else = true;
                    break;
                }
            }
        }

        if !has_else {
            for &limit in &limits {
                self.conjunction(limit)?;
                self.push(Op::Not, 1);
            }
            match limits.len() {
                0 => self.push(Op::True, 0),
                1 => {}
                n => self.push(Op::And, n as u32),
            }
            terms += 1;
        }

        if terms > 1 {
            self.push(Op::Or, terms);
        }
        Ok(())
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

    /// Compile a field. Return whether it pushed a value.
    fn field(&mut self, field: Field<'t, 'a>) -> anyhow::Result<bool> {
        let key = field.key().as_bytes();
        let value = field.value();
        let block = value.and_then(|v| v.as_block());
        // The game reads trigger keys in any case
        let lower = key.to_ascii_lowercase();
        match lower.as_slice() {
            b"and" | b"or" | b"not" | b"nor" | b"nand" => {
                let Some(block) = block else {
                    self.unsupported(key)?;
                    return Ok(true);
                };
                match lower.as_slice() {
                    b"and" => self.conjunction(block)?,
                    b"nand" => {
                        self.conjunction(block)?;
                        self.push(Op::Not, 1);
                    }
                    b"or" => match self.items(block.items(), Fold::None)? {
                        0 => self.push(Op::False, 0),
                        n => self.push(Op::Or, n as u32),
                    },
                    // NOT is a NOR
                    _ => {
                        let n = self.items(block.items(), Fold::None)?;
                        self.push(Op::Not, n as u32);
                    }
                }
            }
            b"custom_trigger_tooltip" | b"hidden_trigger" => match block {
                Some(block) => self.conjunction(block)?,
                None => self.unsupported(key)?,
            },
            b"tooltip" | b"desc" => return Ok(false),
            b"owner" | b"capital_scope" => {
                let Some(block) = block else {
                    self.unsupported(key)?;
                    return Ok(true);
                };
                let enter = if lower == b"owner" {
                    Op::EnterOwner
                } else {
                    Op::EnterCapital
                };
                self.push(enter, 0);
                self.conjunction(block)?;
                self.push(Op::ExitScope, 0);
            }
            b"any_country"
            | b"any_known_country"
            | b"any_province"
            | b"crusade_target"
            | b"overlord"
            | b"any_subject_country"
            | b"any_ally"
            | b"any_owned_province" => {
                let Some(block) = block else {
                    self.unsupported(key)?;
                    return Ok(true);
                };
                let op = match lower.as_slice() {
                    b"any_province" => Op::AnyProvince,
                    b"crusade_target" => Op::CrusadeTarget,
                    b"overlord" => Op::Overlord,
                    b"any_subject_country" => Op::AnySubject,
                    b"any_ally" => Op::AnyAlly,
                    b"any_owned_province" => Op::AnyOwnedProvince,
                    _ => Op::AnyCountry,
                };
                let start = self.words.len();
                self.push(op, 0);
                self.conjunction(block)?;
                let body = self.words.len() - start - 1;
                self.words[start] = word(op, body as u32);
            }
            b"is_in_war" => {
                let mut fields = block.into_iter().flat_map(|x| x.fields());
                match (fields.next(), fields.next()) {
                    (Some(field), None) if field.key_is(b"defenders") => {
                        self.atom(key, Atom::Str(Op::WarDefender), field.op(), field.value())?;
                    }
                    _ => self.unsupported(key)?,
                }
            }
            b"has_government_attribute" => {
                let attribute = self.scalar(value).unwrap_or_default();
                let reforms = self.script.attributes.get(attribute.as_slice());
                // An allow can ask for the attribute that it gives
                let repeated = self.attributes.contains(&attribute);
                let deep = self.params.len() >= MAX_INLINE_DEPTH;
                let Some(reforms) = reforms.filter(|_| !repeated && !deep) else {
                    self.unsupported(key)?;
                    return Ok(true);
                };
                self.attributes.push(attribute);
                for &(reform, allow) in reforms {
                    let reform = Windows1252Encoding::new().decode(reform);
                    let reform = self.conditions.string(&reform)?;
                    self.push(Op::HasReform, reform);
                    if let Some(allow) = allow {
                        // A script of its own, without the arguments of a caller
                        self.params.push(HashMap::new());
                        let result = self.conjunction(allow);
                        self.params.pop();
                        result?;
                        self.push(Op::And, 2);
                    }
                }
                if reforms.len() > 1 {
                    self.push(Op::Or, reforms.len() as u32);
                }
                self.attributes.pop();
            }
            b"always" => match self.scalar(value).as_deref() {
                Some(b"yes") => self.push(Op::True, 0),
                Some(b"no") => self.push(Op::False, 0),
                _ => self.unsupported(key)?,
            },
            _ => {
                let scripted = self.script.triggers.get(key);
                let scripted = scripted.or_else(|| self.script.triggers.get(lower.as_slice()));
                if let Some(&body) = scripted {
                    self.inline(key, body, value)?;
                } else if let Some(atom) = atom(key) {
                    self.atom(key, atom, field.op(), value)?;
                } else {
                    self.unsupported(key)?;
                }
            }
        }
        Ok(true)
    }

    fn inline(
        &mut self,
        key: &[u8],
        body: Block<'t, 'a>,
        value: Option<Value<'t, 'a>>,
    ) -> anyhow::Result<()> {
        if self.params.len() >= MAX_INLINE_DEPTH {
            return self.unsupported(key);
        }

        let (args, negate) = match value {
            Some(Value::Block(block)) => {
                let mut args = HashMap::new();
                for field in block.fields() {
                    let Some(arg) = self.scalar(field.value()) else {
                        return self.unsupported(key);
                    };
                    args.insert(field.key().as_bytes().to_vec(), arg);
                }
                (args, false)
            }
            _ => match self.scalar(value).as_deref() {
                Some(b"yes") => (HashMap::new(), false),
                Some(b"no") => (HashMap::new(), true),
                _ => return self.unsupported(key),
            },
        };

        self.params.push(args);
        let result = self.conjunction(body);
        self.params.pop();
        result?;
        if negate {
            self.push(Op::Not, 1);
        }
        Ok(())
    }

    fn atom(
        &mut self,
        key: &[u8],
        atom: Atom,
        operator: Option<Operator>,
        value: Option<Value<'t, 'a>>,
    ) -> anyhow::Result<()> {
        let equal = matches!(operator, Some(Operator::Equal));
        match atom {
            Atom::Str(op) => {
                let Some(mut text) = self.scalar(value).filter(|_| equal) else {
                    return self.unsupported(key);
                };
                // A program tracks only the scope it starts in, so ROOT is the
                // only scope it can compare with, like `religion = ROOT`
                if compares_scopes(op) && text.eq_ignore_ascii_case(b"root") {
                    text.make_ascii_uppercase();
                } else if (compares_scopes(op) && is_scope(&text)) || text.contains(&b'$') {
                    return self.unsupported(key);
                }
                let id = self
                    .conditions
                    .string(&Windows1252Encoding::new().decode(&text))?;
                self.push(op, id);
            }
            Atom::Bool(op) => match self.scalar(value).filter(|_| equal).as_deref() {
                Some(b"yes") => self.push(op, 0),
                Some(b"no") => {
                    self.push(op, 0);
                    self.push(Op::Not, 1);
                }
                _ => return self.unsupported(key),
            },
            Atom::Province(op) => {
                let id = self
                    .scalar(value)
                    .filter(|_| equal)
                    .and_then(|text| std::str::from_utf8(&text).ok()?.parse::<u32>().ok())
                    .filter(|&id| id <= MAX_OPERAND);
                match id {
                    Some(id) => self.push(op, id),
                    None => return self.unsupported(key),
                }
            }
            Atom::Num(op) => {
                let number = self
                    .scalar(value)
                    .and_then(|text| fixed_point(std::str::from_utf8(&text).ok()?).ok().flatten());
                let Some(number) = number else {
                    return self.unsupported(key);
                };
                self.compare(op, operator, number)?;
            }
            Atom::Estate(op) => {
                let block = value.and_then(|v| v.as_block());
                let estate = block.and_then(|b| self.scalar(b.get(b"estate")?.value()));
                let field = block.and_then(|b| {
                    b.fields()
                        .find(|f| f.key_is(b"loyalty") || f.key_is(b"influence"))
                });
                let number = field.and_then(|f| {
                    let text = self.scalar(f.value())?;
                    fixed_point(std::str::from_utf8(&text).ok()?).ok().flatten()
                });
                let (Some(estate), Some(field), Some(number)) = (estate, field, number) else {
                    return self.unsupported(key);
                };
                let estate = self
                    .conditions
                    .string(&Windows1252Encoding::new().decode(&estate))?;
                self.push(Op::StringArg, estate);
                self.compare(op, field.op(), number)?;
            }
        }
        Ok(())
    }

    /// Push a numeric atom, true when the value is at least the number, with
    /// the operator expressed through it.
    fn compare(&mut self, op: Op, operator: Option<Operator>, number: i32) -> anyhow::Result<()> {
        let (number, negate) = match operator {
            Some(Operator::Equal | Operator::GreaterThanEqual) => (number, false),
            Some(Operator::GreaterThan) => (number.saturating_add(1), false),
            Some(Operator::LessThan) => (number, true),
            Some(Operator::LessThanEqual) => (number.saturating_add(1), true),
            _ => {
                let name = op.variant_name();
                return self.unsupported(name.as_bytes());
            }
        };
        let id = self.conditions.number(number)?;
        self.push(op, id);
        if negate {
            self.push(Op::Not, 1);
        }
        Ok(())
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::game_data::ConditionOperandKind;
    use jomini::text::syntax;

    /// A condition program as text, like `Tag:FRA Not(1)`
    pub fn program(conditions: &Conditions, id: u32) -> String {
        conditions.programs[id as usize]
            .iter()
            .map(|word| {
                let op = Op::from_u8((word >> 24) as u8).unwrap();
                let operand = (word & 0x00FF_FFFF) as usize;
                let name = op.variant_name();
                match op.operand_kind() {
                    ConditionOperandKind::None => name.to_string(),
                    ConditionOperandKind::Count => format!("{name}({operand})"),
                    ConditionOperandKind::String => {
                        format!("{name}:{}", conditions.strings[operand])
                    }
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
        let mut conditions = Conditions::default();
        let mut compile = |trigger: &str| {
            let data = format!("trigger = {{ {trigger} }}");
            let parse = syntax::parse(data.as_bytes());
            let block = parse.ast().get(b"trigger").unwrap().value().unwrap();
            let block = block.as_block().unwrap();
            let id = conditions
                .compile(&script, Scope::Country, &[], &[block])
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
            // Quantifiers, with the length of their body
            (
                "overlord = { ai = yes is_at_war = yes }",
                "Overlord(3) Ai IsAtWar And(2)",
            ),
            (
                "any_ally = { any_owned_province = { has_port = yes } }",
                "AnyAlly(2) AnyOwnedProvince(1) HasPort",
            ),
            ("any_subject_country = { ai = yes }", "AnySubject(1) Ai"),
            ("overlord = FRA", "Unsupported:overlord"),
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
            // Quantifiers hold the length of their body
            (
                "any_known_country = {
                    NOT = { religion = root }
                    OR = { war_with = root truce_with = FRA }
                }
                ai = yes",
                "AnyCountry(6) Religion:ROOT Not(1) WarWith:ROOT TruceWith:FRA Or(2) And(2) \
                 Ai And(2)",
            ),
            (
                "crusade_target = { any_province = { controlled_by = ROOT } exists = yes }",
                "CrusadeTarget(4) AnyProvince(1) ControlledBy:ROOT Exists And(2)",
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
                "HasReform:one HasReform:two Or(2)",
            ),
            (
                "has_government_attribute = allowed",
                "HasReform:two Ai And(2)",
            ),
            (
                "has_government_attribute = lost",
                "Unsupported:has_government_attribute",
            ),
            // Comparisons with other scopes are not modeled, but a name can look
            // like a scope
            (
                "tag = emperor culture = event_target:x",
                "Unsupported:tag Unsupported:culture And(2)",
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

        // An attribute that its own allow asks for is not inlined again
        assert_eq!(
            compile("has_government_attribute = itself"),
            "HasReform:three Unsupported:has_government_attribute And(2)"
        );
    }

    #[test]
    fn test_atoms_match_their_operand_kind() {
        for (key, atom) in ATOMS {
            let (op, kind) = match *atom {
                Atom::Str(op) => (op, ConditionOperandKind::String),
                Atom::Bool(op) => (op, ConditionOperandKind::None),
                Atom::Num(op) | Atom::Estate(op) => (op, ConditionOperandKind::Number),
                Atom::Province(op) => (op, ConditionOperandKind::Province),
            };
            assert_eq!(op.operand_kind(), kind, "{}", String::from_utf8_lossy(key));
        }
    }
}
