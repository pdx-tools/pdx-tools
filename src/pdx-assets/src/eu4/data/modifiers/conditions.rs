//! Compile trigger blocks into postfix programs for a three-valued stack
//! machine. See `ConditionOp` in eu4.fbs for the word layout.

use super::fixed_point;
use jomini::{
    Encoding, Windows1252Encoding,
    text::{
        Operator,
        syntax::{Block, Field, Item, Parse, Value},
    },
};
use schemas::eu4::ConditionOp as Op;
use std::collections::HashMap;

const MAX_OPERAND: u32 = (1 << 24) - 1;

/// How deep scripted triggers may nest before the compiler gives up on one.
const MAX_INLINE_DEPTH: usize = 16;

#[derive(Clone, Copy)]
enum Atom {
    Str(Op),
    Bool(Op),
    Num(Op),
    Province(Op),
    Estate(Op),
}

fn atom(key: &[u8]) -> Option<Atom> {
    use Atom::*;
    let atom = match key {
        b"has_dlc" => Str(Op::HasDlc),
        b"tag" => Str(Op::Tag),
        b"was_tag" => Str(Op::WasTag),
        b"has_country_flag" => Str(Op::HasCountryFlag),
        b"has_global_flag" => Str(Op::HasGlobalFlag),
        b"has_province_flag" => Str(Op::HasProvinceFlag),
        b"has_government_mechanic" => Str(Op::HasGovernmentMechanic),
        b"has_government_attribute" => Str(Op::HasGovernmentAttribute),
        b"has_reform" => Str(Op::HasReform),
        b"government" => Str(Op::Government),
        b"religion" => Str(Op::Religion),
        b"religion_group" => Str(Op::ReligionGroup),
        b"secondary_religion" => Str(Op::SecondaryReligion),
        b"dominant_religion" => Str(Op::DominantReligion),
        b"primary_culture" => Str(Op::PrimaryCulture),
        b"culture" => Str(Op::Culture),
        b"culture_group" => Str(Op::CultureGroup),
        b"technology_group" => Str(Op::TechnologyGroup),
        b"has_idea" => Str(Op::HasIdea),
        b"has_idea_group" => Str(Op::HasIdeaGroup),
        b"full_idea_group" => Str(Op::FullIdeaGroup),
        b"has_estate" => Str(Op::HasEstate),
        b"has_estate_privilege" => Str(Op::HasEstatePrivilege),
        b"has_country_modifier" => Str(Op::HasCountryModifier),
        b"has_province_modifier" => Str(Op::HasProvinceModifier),
        b"mission_completed" => Str(Op::MissionCompleted),
        b"current_age" => Str(Op::CurrentAge),
        b"continent" => Str(Op::Continent),
        b"region" => Str(Op::Region),
        b"superregion" => Str(Op::Superregion),
        b"area" => Str(Op::Area),
        b"trade_goods" => Str(Op::TradeGoods),
        b"has_building" => Str(Op::HasBuilding),
        b"has_church_aspect" => Str(Op::HasChurchAspect),
        b"has_personal_deity" => Str(Op::HasPersonalDeity),
        b"has_institution" => Str(Op::HasInstitution),
        b"is_institution_enabled" => Str(Op::IsInstitutionEnabled),
        b"is_religion_enabled" => Str(Op::IsReligionEnabled),
        b"hre_religion" => Str(Op::HreReligion),
        b"hre_reform_passed" => Str(Op::HreReformPassed),
        b"has_harmonized_with" => Str(Op::HasHarmonizedWith),
        b"controlled_by" => Str(Op::ControlledBy),
        b"owned_by" => Str(Op::OwnedBy),
        b"national_focus" => Str(Op::NationalFocus),
        b"has_terrain" => Str(Op::HasTerrain),
        b"has_climate" => Str(Op::HasClimate),
        b"accepted_culture" => Str(Op::AcceptedCulture),
        b"secondary_religion_group" => Str(Op::SecondaryReligionGroup),
        b"is_subject_of_type" => Str(Op::IsSubjectOfType),

        b"province_id" => Province(Op::ProvinceId),
        b"owns" => Province(Op::Owns),
        b"owns_core_province" => Province(Op::OwnsCoreProvince),
        b"controls" => Province(Op::Controls),
        b"has_discovered" => Province(Op::HasDiscovered),
        b"capital" => Province(Op::Capital),

        b"ai" => Bool(Op::Ai),
        b"is_at_war" => Bool(Op::IsAtWar),
        b"is_capital" => Bool(Op::IsCapital),
        b"is_emperor" => Bool(Op::IsEmperor),
        b"is_emperor_of_china" => Bool(Op::IsEmperorOfChina),
        b"is_elector" => Bool(Op::IsElector),
        b"is_part_of_hre" => Bool(Op::IsPartOfHre),
        b"is_subject" => Bool(Op::IsSubject),
        b"is_revolutionary" => Bool(Op::IsRevolutionary),
        b"is_religion_reformed" => Bool(Op::IsReligionReformed),
        b"is_excommunicated" => Bool(Op::IsExcommunicated),
        b"is_great_power" => Bool(Op::IsGreatPower),
        b"is_monarch_leader" => Bool(Op::IsMonarchLeader),
        b"has_owner_religion" => Bool(Op::HasOwnerReligion),
        b"has_owner_culture" => Bool(Op::HasOwnerCulture),
        b"has_owner_accepted_culture" => Bool(Op::HasOwnerAcceptedCulture),
        b"has_port" => Bool(Op::HasPort),
        b"is_city" => Bool(Op::IsCity),
        b"is_state" => Bool(Op::IsState),
        b"is_island" => Bool(Op::IsIsland),
        b"hre_religion_locked" => Bool(Op::HreReligionLocked),
        b"normal_or_historical_nations" => Bool(Op::NormalOrHistoricalNations),
        b"is_federation_nation" => Bool(Op::IsFederationNation),
        b"revolution_target_exists" => Bool(Op::RevolutionTargetExists),

        b"stability" => Num(Op::Stability),
        b"prestige" => Num(Op::Prestige),
        b"legitimacy" => Num(Op::Legitimacy),
        b"army_tradition" => Num(Op::ArmyTradition),
        b"navy_tradition" => Num(Op::NavyTradition),
        b"army_professionalism" => Num(Op::ArmyProfessionalism),
        b"mercantilism" => Num(Op::Mercantilism),
        b"piety" => Num(Op::Piety),
        b"patriarch_authority" => Num(Op::PatriarchAuthority),
        b"absolutism" => Num(Op::Absolutism),
        b"development" => Num(Op::Development),
        b"total_development" => Num(Op::TotalDevelopment),
        b"num_of_cities" => Num(Op::NumOfCities),
        b"num_of_ports" => Num(Op::NumOfPorts),
        b"devastation" => Num(Op::Devastation),
        b"is_year" => Num(Op::IsYear),
        b"meritocracy" => Num(Op::Meritocracy),
        b"power_projection" => Num(Op::PowerProjection),
        b"adm_tech" => Num(Op::AdmTech),
        b"dip_tech" => Num(Op::DipTech),
        b"mil_tech" => Num(Op::MilTech),
        b"adm" => Num(Op::Adm),
        b"dip" => Num(Op::Dip),
        b"mil" => Num(Op::Mil),

        b"estate_loyalty" => Estate(Op::EstateLoyalty),
        b"estate_influence" => Estate(Op::EstateInfluence),
        _ => return None,
    };
    Some(atom)
}

pub fn word(op: Op, operand: u32) -> u32 {
    debug_assert!(operand <= MAX_OPERAND);
    (u32::from(op.0) << 24) | operand
}

/// The interned condition programs of a catalog. Condition 0 is the empty,
/// unconditional program.
#[derive(Debug)]
pub struct Conditions {
    pub programs: Vec<Vec<u32>>,
    ids: HashMap<Vec<u32>, u32>,
    pub strings: Vec<String>,
    string_ids: HashMap<String, u32>,
    pub numbers: Vec<i32>,
    number_ids: HashMap<i32, u32>,
}

impl Default for Conditions {
    fn default() -> Self {
        Self {
            programs: vec![Vec::new()],
            ids: HashMap::from([(Vec::new(), 0)]),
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

    /// Intern a program and return its condition id
    pub fn add(&mut self, program: Vec<u32>) -> u32 {
        if let Some(&id) = self.ids.get(&program) {
            return id;
        }
        let id = self.programs.len() as u32;
        self.programs.push(program.clone());
        self.ids.insert(program, id);
        id
    }

    /// Compile the conjunction of trigger blocks. An empty conjunction is
    /// condition 0.
    pub fn compile<'t, 'a>(
        &mut self,
        scripted: &ScriptedTriggers<'t, 'a>,
        blocks: &[Block<'t, 'a>],
    ) -> anyhow::Result<u32> {
        let mut compiler = Compiler {
            conditions: self,
            scripted,
            words: Vec::new(),
            params: Vec::new(),
        };
        let mut pushed = 0;
        for block in blocks {
            pushed += compiler.items(block.items())?;
        }
        if pushed > 1 {
            compiler.push(Op::And, pushed as u32);
        }
        let words = compiler.words;
        Ok(self.add(words))
    }
}

/// The trigger bodies of common/scripted_triggers by name.
#[derive(Debug)]
pub struct ScriptedTriggers<'t, 'a> {
    triggers: HashMap<&'a [u8], Block<'t, 'a>>,
}

impl<'t, 'a> ScriptedTriggers<'t, 'a> {
    pub fn new(parses: &'t [Parse<'a>]) -> Self {
        let triggers = parses
            .iter()
            .flat_map(|parse| parse.ast().fields())
            .filter_map(|field| Some((field.key().as_bytes(), field.value()?.as_block()?)))
            .collect();
        Self { triggers }
    }
}

struct Compiler<'c, 's, 't, 'a> {
    conditions: &'c mut Conditions,
    scripted: &'s ScriptedTriggers<'t, 'a>,
    words: Vec<u32>,
    /// The arguments of each scripted trigger being inlined
    params: Vec<HashMap<Vec<u8>, Vec<u8>>>,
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
    fn items(&mut self, items: impl Iterator<Item = Item<'t, 'a>>) -> anyhow::Result<usize> {
        let mut statements = Vec::new();
        self.statements(items, &mut statements);
        let mut pushed = 0;
        let mut iter = statements.into_iter().peekable();
        while let Some(statement) = iter.next() {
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
        }
        Ok(pushed)
    }

    /// Push one value for the conjunction of a block's statements.
    fn conjunction(&mut self, block: Block<'t, 'a>) -> anyhow::Result<()> {
        match self.items(block.items())? {
            0 => self.push(Op::True, 0),
            1 => {}
            n => self.push(Op::And, n as u32),
        }
        Ok(())
    }

    /// An `if`, `else_if`, ..., `else` chain is true when the body of the
    /// first branch whose limit holds is true, or when no limit holds and
    /// there is no `else`.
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
            has_else |= branch.key_is(b"else");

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
            pushed += self.items(body)?;
            match pushed {
                0 => self.push(Op::True, 0),
                1 => {}
                n => self.push(Op::And, n as u32),
            }
            terms += 1;
            if let Some(limit) = limit {
                limits.push(limit);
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
        match key {
            // The game reads the logic keys in any case
            b"AND" | b"OR" | b"NOT" | b"NOR" | b"NAND" | b"and" | b"or" | b"not" => {
                let Some(block) = block else {
                    self.unsupported(key)?;
                    return Ok(true);
                };
                match key {
                    b"AND" | b"and" => self.conjunction(block)?,
                    b"NAND" => {
                        self.conjunction(block)?;
                        self.push(Op::Not, 1);
                    }
                    b"OR" | b"or" => match self.items(block.items())? {
                        0 => self.push(Op::False, 0),
                        n => self.push(Op::Or, n as u32),
                    },
                    _ => {
                        let n = self.items(block.items())?;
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
                let enter = if key == b"owner" {
                    Op::EnterOwner
                } else {
                    Op::EnterCapital
                };
                self.push(enter, 0);
                self.conjunction(block)?;
                self.push(Op::ExitScope, 0);
            }
            b"always" => match self.scalar(value).as_deref() {
                Some(b"yes") => self.push(Op::True, 0),
                Some(b"no") => self.push(Op::False, 0),
                _ => self.unsupported(key)?,
            },
            _ => {
                if let Some(&body) = self.scripted.triggers.get(key) {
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
                let Some(text) = self.scalar(value).filter(|_| equal) else {
                    return self.unsupported(key);
                };
                // A scope as the value, like `religion = ROOT`, compares
                // with a scope that the program does not track.
                let scope_value = matches!(
                    text.as_slice(),
                    b"ROOT" | b"FROM" | b"PREV" | b"THIS" | b"PREVPREV" | b"owner" | b"controller"
                ) || text.contains(&b'$');
                if scope_value {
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
                let name = op.variant_name().unwrap_or("comparison");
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
