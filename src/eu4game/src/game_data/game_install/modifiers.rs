//! The modifier catalog: every source of modifiers in the game's script,
//! with its entries, the condition under which it applies, and the save
//! quantity that scales it.
//!
//! The vocabulary of modifier keys comes from blocks that hold only
//! modifiers, like static and event modifiers and the ideas of a group, and
//! from the keys that the game localizes as modifiers (`MODIFIER_<KEY>`). A
//! block that mixes modifiers with other fields, like a policy, keeps only
//! the fields whose key is in the vocabulary, and the compiler logs the
//! fields that it drops.

mod conditions;
mod sources;
mod technology;

use crate::game_data::{
    ConditionScope, ModifierRole as Role, ModifierScale as Scale, ModifierScope as Scope,
    ModifierSourceKind as Kind,
};
pub use conditions::{Conditions, Script, Tree, all};
use jomini::{
    Encoding, Windows1252Encoding,
    text::{
        Operator,
        syntax::{self, Block, Parse},
    },
};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use super::GameFileSource;

/// Modifier values and condition numbers are fixed point in ten-thousandths.
/// Thousandths do not suffice: 1.37 has values like `0.0025`.
pub const VALUE_SCALE: i64 = 10_000;

/// Parse a script number into ten-thousandths. Return `None` for text that
/// is not a number, and an error for a number that does not fit.
pub fn fixed_point(text: &str) -> anyhow::Result<Option<i32>> {
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let (int, frac) = digits.split_once('.').unwrap_or((digits, ""));
    let is_digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if (int.is_empty() && frac.is_empty()) || !is_digits(int) || !is_digits(frac) {
        return Ok(None);
    }

    let frac = frac.trim_end_matches('0');
    anyhow::ensure!(
        frac.len() <= 4,
        "{text} has more precision than ten-thousandths"
    );
    let int: i64 = if int.is_empty() { 0 } else { int.parse()? };
    let frac: i64 = format!("{frac:0<4}").parse()?;
    let value = int * VALUE_SCALE + frac;
    let value = if negative { -value } else { value };
    let value = i32::try_from(value).map_err(|_| anyhow::anyhow!("{text} is out of range"))?;
    Ok(Some(value))
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Origin {
    /// From a block that holds only modifiers, so the key is in the
    /// vocabulary
    Pure,
    /// Kept, but not evidence that the key is a modifier elsewhere, as the
    /// base values of a technology level
    Kept,
    /// From a block that mixes modifiers with other fields: kept when the
    /// key is in the vocabulary
    Mixed,
}

#[derive(Debug)]
struct Entry {
    key: String,
    /// A mixed field that is not a number of ten-thousandths is an error
    /// only if the key turns out to be a modifier.
    value: Result<i32, String>,
    origin: Origin,
}

/// A row as extractors build it, before the vocabulary is known.
#[derive(Debug)]
pub struct RawRow {
    kind: Kind,
    name: String,
    part: u8,
    role: Role,
    scope: Scope,
    scale: Scale,
    condition: u32,
    range: Option<(i32, i32)>,
    subject: Option<String>,
    /// The localization key of the row's label
    label: String,
    entries: Vec<Entry>,
}

/// Fields of a custom idea that are not modifiers: the cost of each level,
/// the maximum level, and the nation designer's default.
fn is_custom_idea_field(key: &[u8]) -> bool {
    let level_cost = key
        .strip_prefix(b"level_cost_")
        .is_some_and(|n| n.iter().all(u8::is_ascii_digit));
    level_cost || matches!(key, b"max_level" | b"default" | b"base_cost")
}

/// Fields of a block that holds only modifiers that are not modifiers.
const META_KEYS: &[&[u8]] = &[
    b"picture",
    b"religion",
    b"secondary_religion",
    b"religion_sub_modifier",
    b"expire_message_type",
    b"hidden",
    b"is_imperial_modifier",
    b"is_scholar_modifier",
];

/// Fields of a block that mixes modifiers with other fields that are not
/// modifiers. A field that is neither here nor in the vocabulary may be a
/// modifier that the catalog misses, so the compiler warns about it.
///
/// Before you add a field, look for it in the game's
/// `common/event_modifiers/02_test_modifiers.txt`, which lists most modifiers.
/// Of these fields it has only `immortal`, a dummy that sets an icon.
const NOT_MODIFIERS: &[&str] = &[
    "alliance_acceptance",
    "allow_banners",
    "allow_carolean",
    "allow_cawa",
    "allow_draft_transport_ships",
    "allow_migration",
    "allow_only_owner_religion",
    "building_budget_multiplier",
    "can_form_trade_league",
    "can_use_trade_post",
    "claim_states",
    "cooldown_years",
    "cost",
    "defence",
    "different_religion_war_multiplier",
    "duration",
    "easy_war_chance_multiplier",
    "election_on_death",
    "enemy_strength_multiplier",
    "fair_fights",
    "foreign_slave_rulers",
    "gift_chance",
    "has_devotion",
    "has_harem",
    "has_janissaries",
    "has_meritocracy",
    "has_parliament",
    "has_pashas",
    "has_term_election",
    "heathen_ally_acceptance",
    "heretic_ally_acceptance",
    "hidden",
    "immortal",
    "inland_sea",
    "inti_reforms_passed",
    "is_elective",
    "is_imperial_modifier",
    "is_water",
    "knowledge_sharing",
    "land_share",
    "lower_autonomy",
    "maya_reforms_passed",
    "militarised_society",
    "movement_cost",
    "nation_designer_cost",
    "nation_designer_cost_multiplier",
    "other_ai_help_us_multiplier",
    "other_ai_peace_term_bonus",
    "other_ai_war_chance_multiplier",
    "peace_desire",
    "random_insults",
    "raze_province",
    "razing",
    "royal_marriage_acceptance",
    "send_warning_desire",
    "sprite",
    "static",
    "trade_league_acceptance",
    "underestimate_ae",
    "wants_avoid_debase",
    "wants_avoid_loans",
    "wants_avoid_ugly_borders",
    "wants_betray_allies",
    "wants_colonies",
    "wants_condottieri",
    "wants_debase",
    "wants_disclose_attack",
    "wants_ecumenical_council",
    "wants_excommunicate",
    "wants_explorers",
    "wants_gold",
    "wants_heathen_land",
    "wants_heretic_land",
    "wants_land",
    "wants_loans",
    "wants_sell_provinces",
    "wants_threaten_war",
    "wants_to_appoint_cardinals_in_his_own_land",
    "war_chance_multiplier",
];

impl RawRow {
    pub fn part(&mut self, part: u8) -> &mut Self {
        self.part = part;
        self
    }

    pub fn role(&mut self, role: Role) -> &mut Self {
        self.role = role;
        self
    }

    pub fn scope(&mut self, scope: Scope) -> &mut Self {
        self.scope = scope;
        self
    }

    pub fn scale(&mut self, scale: Scale) -> &mut Self {
        self.scale = scale;
        self
    }

    pub fn condition(&mut self, condition: u32) -> &mut Self {
        self.condition = condition;
        self
    }

    pub fn range(&mut self, start: i32, end: i32) -> &mut Self {
        self.range = Some((start, end));
        self
    }

    pub fn subject(&mut self, subject: &str) -> &mut Self {
        self.subject = Some(subject.to_string());
        self
    }

    pub fn label(&mut self, label: impl Into<String>) -> &mut Self {
        self.label = label.into();
        self
    }

    /// Add a modifier that defines its key, like a normalized field
    pub fn entry(&mut self, key: &str, value: i32) -> &mut Self {
        self.push(key, Ok(value), Origin::Pure)
    }

    /// Add a value that is kept without defining its key as a modifier
    /// elsewhere, as a technology's base value
    pub fn kept(&mut self, key: &str, value: i32) -> &mut Self {
        self.push(key, Ok(value), Origin::Kept)
    }

    fn push(&mut self, key: &str, value: Result<i32, String>, origin: Origin) -> &mut Self {
        self.entries.push(Entry {
            key: key.to_string(),
            value,
            origin,
        });
        self
    }

    /// Add each field of a block that holds only modifiers. A block that
    /// marks itself as applying to special units, like
    /// `is_janissary_modifier = yes`, gets the unit scope and the unit as
    /// its subject.
    pub fn modifiers(&mut self, block: Block<'_, '_>) -> anyhow::Result<&mut Self> {
        self.scalars(block, Origin::Pure, &[])
    }

    /// As `modifiers`, without some fields that are not modifiers
    pub fn modifiers_except(
        &mut self,
        block: Block<'_, '_>,
        except: &[&[u8]],
    ) -> anyhow::Result<&mut Self> {
        self.scalars(block, Origin::Pure, except)
    }

    /// Add the fields of a block that mixes modifiers with other fields.
    pub fn mixed(&mut self, block: Block<'_, '_>) -> anyhow::Result<&mut Self> {
        self.scalars(block, Origin::Mixed, &[])
    }

    /// As `mixed`, without some fields that the caller reads
    pub fn mixed_except(
        &mut self,
        block: Block<'_, '_>,
        except: &[&[u8]],
    ) -> anyhow::Result<&mut Self> {
        self.scalars(block, Origin::Mixed, except)
    }

    fn scalars(
        &mut self,
        block: Block<'_, '_>,
        origin: Origin,
        except: &[&[u8]],
    ) -> anyhow::Result<&mut Self> {
        let pure = origin == Origin::Pure;
        let earlier = self.entries.len();
        for field in block.fields() {
            let key = field.key().as_bytes();
            if except.contains(&key) {
                continue;
            }
            let Some(token) = field.value().and_then(|v| v.as_scalar_token()) else {
                continue;
            };
            if field.op() != Some(Operator::Equal) || token.is_quoted() {
                continue;
            }
            let unit = key
                .strip_prefix(b"is_")
                .and_then(|x| x.strip_suffix(b"_modifier"))
                .filter(|_| pure && !META_KEYS.contains(&key));
            if let Some(unit) = unit {
                if token.as_bytes() == b"yes" {
                    // The unit applies to the whole row, so a block with it
                    // must be a row of its own.
                    anyhow::ensure!(
                        earlier == 0,
                        "{}: a unit modifier block shares a row",
                        self.name
                    );
                    self.scope = Scope::Unit;
                    self.subject = Some(String::from_utf8_lossy(unit).into_owned());
                }
                continue;
            }
            if (pure && META_KEYS.contains(&key))
                || (self.kind == Kind::CustomIdea && is_custom_idea_field(key))
            {
                continue;
            }
            let text = Windows1252Encoding::new().decode(token.as_bytes());
            let value = match text.as_ref() {
                "yes" => Ok(VALUE_SCALE as i32),
                "no" => continue,
                text => match fixed_point(text) {
                    Ok(Some(value)) => Ok(value),
                    Ok(None) => continue,
                    Err(e) if pure => {
                        let key = String::from_utf8_lossy(key);
                        anyhow::bail!("{}: {key}: {e}", self.name)
                    }
                    Err(e) => Err(e.to_string()),
                },
            };
            let key = Windows1252Encoding::new().decode(key);
            self.push(&key, value, origin);
        }
        Ok(self)
    }
}

/// Collects the rows of each source kind.
#[derive(Debug)]
pub struct Collector<'s, 't, 'a> {
    rows: Vec<RawRow>,
    conditions: Conditions,
    script: &'s Script<'t, 'a>,
    defined: HashSet<(Kind, String)>,
    /// The estate of each privilege, whose name privilege labels refer to
    pub privilege_estates: HashMap<String, String>,
    /// The sources of the kinds that saves refer to by a number, in order
    numbered: BTreeMap<Kind, Vec<String>>,
}

impl<'s, 't, 'a> Collector<'s, 't, 'a> {
    pub fn new(script: &'s Script<'t, 'a>) -> Self {
        Self {
            rows: Vec::new(),
            conditions: Conditions::default(),
            script,
            defined: HashSet::new(),
            privilege_estates: HashMap::new(),
            numbered: BTreeMap::new(),
        }
    }

    /// Whether this is the first definition of a source. The game keeps
    /// the first of duplicate definitions.
    pub fn define(&mut self, kind: Kind, name: &str) -> bool {
        self.defined.insert((kind, name.to_string()))
    }

    /// Give a source the next number by which saves refer to its kind.
    pub fn number(&mut self, kind: Kind, name: &str) {
        self.numbered
            .entry(kind)
            .or_default()
            .push(name.to_string());
    }

    /// Add a row for a country with no condition, part, or scale.
    pub fn row(&mut self, kind: Kind, name: &str) -> &mut RawRow {
        self.rows.push(RawRow {
            kind,
            name: name.to_string(),
            part: 0,
            role: Role::Base,
            scope: Scope::Country,
            scale: Scale::None,
            condition: 0,
            range: None,
            subject: None,
            label: name.to_string(),
            entries: Vec::new(),
        });
        self.rows.last_mut().unwrap()
    }

    /// The id of the conjunction of trigger blocks that start in a scope
    pub fn condition<'b>(&mut self, scope: ConditionScope, blocks: &[Block<'b, 'b>]) -> u32
    where
        't: 'b,
        'a: 'b,
    {
        let trees = blocks.iter().map(|x| self.compile(*x)).collect();
        self.add_condition(scope, all(trees))
    }

    pub fn compile<'b>(&self, block: Block<'b, 'b>) -> Tree
    where
        't: 'b,
        'a: 'b,
    {
        let script: &Script<'b, 'b> = self.script;
        script.compile(block)
    }

    pub fn add_condition(&mut self, scope: ConditionScope, tree: Tree) -> u32 {
        self.conditions.add(scope, tree)
    }

    /// The modifiers of the source's rows so far, as `(key, value)`
    pub fn entries_of(&self, kind: Kind, name: &str) -> Vec<(String, i32)> {
        self.rows
            .iter()
            .filter(|row| row.kind == kind && row.name == name)
            .flat_map(|row| &row.entries)
            .filter_map(|e| Some((e.key.clone(), *e.value.as_ref().ok()?)))
            .collect()
    }

    /// Resolve the vocabulary, drop what does not modify anything, and lay
    /// out the columns.
    pub fn finish(self, localization: &HashMap<String, String>) -> anyhow::Result<ModifierCatalog> {
        let localized_modifier = |key: &str| {
            let upper = key.to_uppercase();
            localization
                .get(&format!("MODIFIER_{upper}"))
                .or_else(|| localization.get(&upper))
        };
        let pure: HashSet<&str> = self
            .rows
            .iter()
            .flat_map(|row| &row.entries)
            .filter(|entry| entry.origin == Origin::Pure)
            .map(|entry| entry.key.as_str())
            .collect();
        let is_modifier = |entry: &Entry| {
            entry.origin != Origin::Mixed
                || pure.contains(entry.key.as_str())
                || localization.contains_key(&format!("MODIFIER_{}", entry.key.to_uppercase()))
        };

        let mut unknown: BTreeSet<(&str, &str)> = BTreeSet::new();
        let mut rows: Vec<(&RawRow, Vec<(&str, i32)>)> = Vec::with_capacity(self.rows.len());
        for row in &self.rows {
            let mut entries = Vec::new();
            for entry in &row.entries {
                if !is_modifier(entry) {
                    if !NOT_MODIFIERS.contains(&entry.key.as_str()) {
                        unknown.insert((entry.key.as_str(), row.kind.variant_name()));
                    }
                    continue;
                }
                let value = match &entry.value {
                    Ok(value) => *value,
                    Err(e) => anyhow::bail!("{}: {}: {e}", row.name, entry.key),
                };
                if value != 0 {
                    entries.push((entry.key.as_str(), value));
                }
            }
            if !entries.is_empty() {
                rows.push((row, entries));
            }
        }
        if !unknown.is_empty() {
            let fields = unknown
                .iter()
                .map(|(key, kind)| format!("{key} ({kind})"))
                .collect::<Vec<_>>();
            tracing::warn!(
                "modifier catalog: skipped unknown fields. Add those that are not modifiers to NOT_MODIFIERS: {}",
                fields.join(", ")
            );
        }
        rows.sort_by(|(a, _), (b, _)| {
            (a.kind, &a.name, a.part, a.role).cmp(&(b.kind, &b.name, b.part, b.role))
        });

        let keys: BTreeMap<&str, u16> = rows
            .iter()
            .flat_map(|(_, entries)| entries.iter().map(|(key, _)| (*key, 0)))
            .collect();
        anyhow::ensure!(
            keys.len() <= usize::from(u16::MAX),
            "too many modifier keys"
        );
        let keys: BTreeMap<&str, u16> = keys
            .into_keys()
            .enumerate()
            .map(|(id, key)| (key, id as u16))
            .collect();
        let key_labels = keys
            .keys()
            .map(|key| localized_modifier(key).cloned().unwrap_or_default())
            .collect();

        let labels = rows
            .iter()
            .map(|(row, _)| {
                // Some sources have no string under their own name
                let label = localization
                    .get(&row.label)
                    .or_else(|| {
                        let key = &row.label;
                        localization.get(&match row.kind {
                            Kind::GovernmentRank => format!("RANK_{key}"),
                            // Before 1.35, the tiers share a name
                            Kind::DefenderOfFaith => "DEFENDER_OF_FAITH".to_string(),
                            // An ancestor has the personality of a ruler
                            Kind::AncestorPersonality => key.replacen("ancestor_", "", 1),
                            // Like a decision, as an imperial reform
                            _ => format!("{key}_title"),
                        })
                    })
                    .map_or("", String::as_str);
                let estate = (row.kind == Kind::EstatePrivilege)
                    .then(|| self.privilege_estates.get(&row.name))
                    .flatten()
                    .and_then(|estate| localization.get(estate));
                clean_label(label, estate.map(String::as_str))
            })
            .collect::<Vec<_>>();

        // Names and labels are strings of each row, as a table of them with
        // an index for each row is larger. Subjects are few.
        let mut subjects: BTreeMap<&str, u16> = BTreeMap::from([("", 0)]);
        for (row, _) in &rows {
            if let Some(subject) = &row.subject {
                subjects.insert(subject, 0);
            }
        }
        anyhow::ensure!(
            subjects.len() <= usize::from(u16::MAX),
            "too many row subjects"
        );
        for (id, value) in subjects.values_mut().enumerate() {
            *value = id as u16;
        }

        // Keep only the conditions that remaining rows refer to
        let mut conditions = Conditions::default();
        let mut condition_ids = HashMap::from([(0u32, 0u32)]);
        let mut out_rows = Vec::with_capacity(rows.len());
        let mut entries = Vec::new();
        let mut scale_args = Vec::new();
        for ((row, row_entries), label) in rows.iter().zip(&labels) {
            let condition = match condition_ids.get(&row.condition) {
                Some(&id) => id,
                None => {
                    let (scope, tree) = &self.conditions.trees[row.condition as usize];
                    let id = conditions.add(*scope, tree.clone());
                    condition_ids.insert(row.condition, id);
                    id
                }
            };
            if let Some((start, end)) = row.range {
                scale_args.push(ScaleArg {
                    row: out_rows.len() as u32,
                    start,
                    end,
                });
            }
            out_rows.push(Row {
                kind: row.kind,
                name: row.name.clone(),
                part: row.part,
                role: row.role,
                scope: row.scope,
                scale: row.scale,
                condition: u16::try_from(condition)
                    .map_err(|_| anyhow::anyhow!("too many conditions"))?,
                entry_start: entries.len() as u32,
                label: label.clone(),
                subject: row.subject.as_deref().map_or(0, |x| subjects[x]),
            });
            entries.extend(row_entries.iter().map(|(key, value)| (keys[key], *value)));
        }

        Ok(ModifierCatalog {
            keys: keys.into_keys().map(String::from).collect(),
            key_labels,
            subjects: subjects.into_keys().map(String::from).collect(),
            rows: out_rows,
            entries,
            scale_args,
            conditions,
            numbered: self.numbered,
        })
    }
}

/// A localized label without its formatting: color codes like `§Y`, icons
/// like `£adm£`, and placeholders like `$VAL$`. A privilege's
/// `$ESTATE_NAME$` becomes the name of its estate.
fn clean_label(label: &str, estate: Option<&str>) -> String {
    let label = match estate {
        Some(estate) => label.replace("$ESTATE_NAME$", estate),
        None => label.to_string(),
    };
    let mut out = String::with_capacity(label.len());
    let mut chars = label.chars();
    let mut in_code = false;
    while let Some(c) = chars.next() {
        match c {
            '§' => {
                chars.next();
            }
            '$' | '£' => in_code = !in_code,
            // Codes leave the spaces on both of their sides
            ' ' if out.ends_with(' ') => {}
            _ if !in_code => out.push(c),
            _ => {}
        }
    }
    out.trim()
        .trim_end_matches(|c: char| c == ':' || c == '%' || c.is_whitespace())
        .to_string()
}

/// A row, whose subject is an index into the catalog's subjects
#[derive(Debug)]
pub struct Row {
    pub kind: Kind,
    pub name: String,
    pub part: u8,
    pub role: Role,
    pub scope: Scope,
    pub scale: Scale,
    pub condition: u16,
    pub entry_start: u32,
    pub label: String,
    pub subject: u16,
}

#[derive(Debug)]
pub struct ScaleArg {
    pub row: u32,
    pub start: i32,
    pub end: i32,
}

#[derive(Debug)]
pub struct ModifierCatalog {
    pub keys: Vec<String>,
    pub key_labels: Vec<String>,
    /// Sorted and unique, with the empty string first
    pub subjects: Vec<String>,
    pub rows: Vec<Row>,
    /// (key id, value) of each row, grouped by row
    pub entries: Vec<(u16, i32)>,
    pub scale_args: Vec<ScaleArg>,
    pub conditions: Conditions,
    pub numbered: BTreeMap<Kind, Vec<String>>,
}

impl ModifierCatalog {
    /// The catalog as columns of the game data model
    pub fn to_model(&self) -> crate::game_data::ModifierCatalog<'_> {
        fn strs(values: &[String]) -> Vec<&str> {
            values.iter().map(String::as_str).collect()
        }
        let trees = &self.conditions.trees;
        let mut condition_starts = Vec::with_capacity(trees.len());
        let mut condition_nodes = Vec::new();
        for (_, tree) in trees {
            condition_starts.push(condition_nodes.len() as u32);
            condition_nodes.extend(tree.iter().map(|x| x.as_deref()));
        }
        crate::game_data::ModifierCatalog {
            keys: strs(&self.keys),
            key_labels: strs(&self.key_labels),
            subjects: strs(&self.subjects),
            row_kinds: self.rows.iter().map(|x| x.kind).collect(),
            row_names: self.rows.iter().map(|x| x.name.as_str()).collect(),
            row_parts: self.rows.iter().map(|x| x.part).collect(),
            row_roles: self.rows.iter().map(|x| x.role).collect(),
            row_scopes: self.rows.iter().map(|x| x.scope).collect(),
            row_scales: self.rows.iter().map(|x| x.scale).collect(),
            row_conditions: self.rows.iter().map(|x| x.condition).collect(),
            row_entry_starts: self.rows.iter().map(|x| x.entry_start).collect(),
            row_labels: self.rows.iter().map(|x| x.label.as_str()).collect(),
            row_subjects: self.rows.iter().map(|x| x.subject).collect(),
            entry_keys: self.entries.iter().map(|x| x.0).collect(),
            entry_values: self.entries.iter().map(|x| x.1).collect(),
            scale_args: self
                .scale_args
                .iter()
                .map(|arg| crate::game_data::ModifierScaleArg {
                    row: arg.row,
                    start: arg.start,
                    end: arg.end,
                })
                .collect(),
            condition_starts,
            condition_scopes: trees.iter().map(|(scope, _)| *scope).collect(),
            condition_nodes,
            numberings: self
                .numbered
                .iter()
                .map(|(kind, names)| crate::game_data::ModifierNumbering {
                    kind: *kind,
                    names: strs(names),
                })
                .collect(),
        }
    }
}

/// Read the script files of a directory. A directory that the game version
/// does not have is empty.
fn read_dir<P: GameFileSource + ?Sized>(
    fs: &P,
    dir: &str,
) -> anyhow::Result<Vec<(String, Vec<u8>)>> {
    fs.scripts(dir)?
        .into_iter()
        .map(|path| {
            let data = fs.read_file(&path)?;
            Ok((path, data))
        })
        .collect()
}

/// Parse a script file. Any syntax error fails, even one that the parser
/// recovers from, as a stray `}` moves the fields after it out of their block.
fn parse<'a>(path: &str, data: &'a [u8]) -> anyhow::Result<Parse<'a>> {
    let parse = syntax::parse(data);
    if let Some(error) = parse.errors().first() {
        anyhow::bail!("{path}: {error}");
    }
    Ok(parse)
}

/// Sources that every game version has. Without these, the game source is
/// incomplete, like a bundle that predates the catalog.
const CORE_SOURCES: &[(Kind, &str)] = &[
    (Kind::StaticModifier, "common/static_modifiers"),
    (Kind::EventModifier, "common/event_modifiers"),
    (Kind::Idea, "common/ideas"),
    (Kind::Technology, "common/technologies"),
    (Kind::SubjectType, "common/subject_types"),
];

/// As `CORE_SOURCES`, for the kinds that saves refer to by a number
const NUMBERED_SOURCES: &[(Kind, &str)] = &[
    (Kind::CustomIdea, "common/custom_ideas"),
    (Kind::CultureGroup, "common/cultures"),
    (Kind::Institution, "common/institutions"),
    (Kind::Isolationism, "common/isolationism"),
    (Kind::OrthodoxIcon, "common/religions"),
    (Kind::TradeGood, "common/tradegoods"),
];

const INCOMPLETE: &str = "the game source is incomplete, so recreate its bundle";

/// Extract the modifier catalog of a game version.
pub fn extract<P: GameFileSource + ?Sized>(
    fs: &P,
    localization: &HashMap<String, String>,
) -> anyhow::Result<ModifierCatalog> {
    let triggers = read_dir(fs, "common/scripted_triggers")?;
    let reforms = read_dir(fs, "common/government_reforms")?;
    let [triggers, reforms] = [&triggers, &reforms].map(|files| {
        let parses = files.iter().map(|(path, data)| parse(path, data));
        parses.collect::<anyhow::Result<Vec<_>>>()
    });
    let (triggers, reforms) = (triggers?, reforms?);
    let script = Script::new(&triggers, &reforms);
    let mut collector = Collector::new(&script);
    sources::collect(fs, &mut collector)?;
    let catalog = collector.finish(localization)?;
    let no_rows = CORE_SOURCES
        .iter()
        .filter(|(kind, _)| !catalog.rows.iter().any(|row| row.kind == *kind));
    let no_numbers = NUMBERED_SOURCES
        .iter()
        .filter(|(kind, _)| !catalog.numbered.contains_key(kind));
    if let Some((kind, dir)) = no_rows.chain(no_numbers).next() {
        anyhow::bail!("no {kind:?} in {dir}: {INCOMPLETE}");
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game_data::condition_text;
    use crate::game_data::game_install::TestFiles;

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

    /// A file of each source that the catalog requires
    const CORE_FILES: [(&str, &str); 12] = [
        (
            "common/static_modifiers/core.txt",
            "base_values = { land_morale = 1 development_cost = 0 max_absolutism = 0 local_development_cost = 0 }
            prestige = { diplomatic_reputation = 1 }
            primitive_nation = { development_cost = 0.5 }
            core = { land_morale = 1 }",
        ),
        (
            "common/event_modifiers/core.txt",
            "core = { land_morale = 1 }",
        ),
        (
            "common/ideas/core.txt",
            "core_ideas = { idea = { land_morale = 1 } }",
        ),
        (
            "common/technologies/core.txt",
            "monarch_power = DIP technology = { land_morale = 1 }",
        ),
        (
            "common/technology.txt",
            "groups = { western = { start_level = 3 } andean = { is_primitive = yes } chinese = { }
                south_american = { is_primitive = yes } }",
        ),
        (
            "common/subject_types/core.txt",
            "vassal = { modifier_subject = { modifier = core } }",
        ),
        (
            "common/custom_ideas/core.txt",
            "core_ideas = { transports = { transport_power = 0.2 } }",
        ),
        ("common/cultures/core.txt", "germanic = { }"),
        ("common/institutions/core.txt", "renaissance = { }"),
        (
            "common/isolationism/core.txt",
            "open = { isolation_value = 0 }",
        ),
        (
            "common/religions/core.txt",
            "christian = { coptic = { country = { } orthodox_icons = { icon_michael = { } } } }",
        ),
        ("common/tradegoods/core.txt", "wool = { }"),
    ];

    fn catalog(files: &[(&str, &str)]) -> ModifierCatalog {
        try_catalog(&[&CORE_FILES, files].concat()).unwrap()
    }

    fn try_catalog(files: &[(&str, &str)]) -> anyhow::Result<ModifierCatalog> {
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
        extract(&TestFiles::new(files), &localization)
    }

    #[test]
    fn test_incomplete_source() {
        for (index, (path, _)) in CORE_FILES.iter().enumerate() {
            let mut files = CORE_FILES.to_vec();
            files.remove(index);
            let error = try_catalog(&files).unwrap_err().to_string();
            let dir = path.trim_end_matches("/core.txt");
            assert!(error.contains(dir) && error.contains(INCOMPLETE), "{error}");
        }
    }

    /// A technology category is its monarch power, which every table names
    #[test]
    fn test_technology_without_monarch_power() {
        let path = "common/technologies/adm.txt";
        let files = [
            &CORE_FILES[..],
            &[(path, "technology = { land_morale = 1 }")],
        ]
        .concat();
        let error = try_catalog(&files).unwrap_err().to_string();
        assert!(
            error.contains(path) && error.contains("monarch_power"),
            "{error}"
        );

        // A blank file is no table
        let files = [&CORE_FILES[..], &[(path, "# technology = {}")]].concat();
        try_catalog(&files).unwrap();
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

        fn condition(&self) -> String {
            condition_text(&self.catalog.conditions.trees[usize::from(self.row().condition)].1)
        }

        fn root(&self) -> ConditionScope {
            self.catalog.conditions.trees[usize::from(self.row().condition)].0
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
                "common/technologies/military.txt",
                "monarch_power = MIL
                ahead_of_time = { land_morale = 0.1 }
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
        assert_eq!(ideas[1].condition(), "Unsupported:has_government_attribute");

        // A technology's morale is the base that other morale modifiers scale,
        // and its values are not evidence of modifiers elsewhere: the policy's
        // `combat_width` is dropped, while its localized modifier is kept. The
        // category is the monarch power, whatever the file's name.
        let levels = rows(&catalog, Kind::Technology, "mil");
        let levels = levels
            .iter()
            .map(|x| (x.row().role, x.row().part, x.entries.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(
            levels,
            vec![
                (Role::Base, 0, "base_land_morale=20000 combat_width=150000"),
                (Role::AheadOfTime, 0, "land_morale=1000"),
                (Role::Base, 1, "military_tactics=2500")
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
            .map(|x| (x.condition(), x.entries.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(
            summary,
            vec![
                (
                    String::from("true"),
                    "max_absolutism=-50000 estate_influence=50000 estate_loyalty=50000"
                ),
                (
                    String::from("HasCountryFlag:halved"),
                    "max_absolutism=10000"
                ),
                (String::from("true"), "development_cost=-1000"),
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
    fn test_subject_types() {
        let catalog = catalog(&[
            (
                "common/static_modifiers/subjects.txt",
                "subject_nation = { land_forcelimit = -3 } large_colonial_nation = { merchants = 1 }
                crown_colony_overlord = { merchants = 2 } march_bonus = { defensiveness = 0.2 }
                union_subject = { }",
            ),
            (
                "common/event_modifiers/subjects.txt",
                "pirate_subject = { navy_tradition = 0.25 }",
            ),
            (
                "common/subject_types/00_subject_types.txt",
                "march = {} colony = {} crown_colony = {} union = {}
                default = { cities_required_for_bonuses = 0 modifier_overlord = clear
                    modifier_subject = { modifier = subject_nation } }
                march = { copy_from = default
                    modifier_overlord = { modifier = pirate_subject trigger = { tag = PIR } }
                    modifier_subject = clear
                    modifier_subject = { trigger = { NOT = { development_of_overlord_fraction = 0.25 } }
                        modifier = march_bonus } }
                colony = { copy_from = default cities_required_for_bonuses = 10
                    modifier_overlord = { modifier = large_colonial_nation
                        trigger = { has_country_flag = loyal } } }
                crown_colony = { copy_from = colony count = colony
                    modifier_overlord = { modifier = crown_colony_overlord } }
                union = { copy_from = default modifier_overlord = { modifier = union_subject } }",
            ),
        ]);
        let of = |name| {
            rows(&catalog, Kind::SubjectType, name)
                .iter()
                .map(|x| (x.row().role, x.entries.clone(), x.condition()))
                .collect::<Vec<_>>()
        };
        let expected = |role, entries: &str, condition: &str| {
            (role, entries.to_string(), condition.to_string())
        };
        let nation = expected(Role::Subject, "land_forcelimit=-30000", "true");
        let large = expected(
            Role::Overlord,
            "merchants=10000",
            "All(NumOfCities>=100000, HasCountryFlag:loyal)",
        );
        // What a type copies, unless it clears that
        assert_eq!(of("colony"), [large.clone(), nation.clone()]);
        assert_eq!(
            of("crown_colony"),
            [
                large,
                expected(Role::Overlord, "merchants=20000", "NumOfCities>=100000"),
                nation.clone(),
            ]
        );
        assert_eq!(
            of("march"),
            [
                expected(Role::Overlord, "navy_tradition=2500", "Tag:PIR"),
                expected(
                    Role::Subject,
                    "defensiveness=2000",
                    "None(DevelopmentOfOverlordFraction>=2500)"
                ),
            ]
        );
        assert_eq!(of("union"), [nation]);
        let union = row(&catalog, Kind::SubjectType, "union");
        assert_eq!(union.subject(), "subject_nation");
    }

    #[test]
    fn test_unknown_names() {
        for (path, data, expected) in [
            (
                "common/subject_types/00_subject_types.txt",
                "march = { modifier_overlord = { modifier = typo } }",
                "march has an unknown modifier typo",
            ),
            (
                "common/government_reforms/00_reforms.txt",
                "mughals = { assimilation_cultures = { typo = { land_morale = 0.1 } } }",
                "mughals assimilates an unknown culture group typo",
            ),
        ] {
            let error = try_catalog(&[&CORE_FILES, &[(path, data)][..]].concat()).unwrap_err();
            assert!(error.to_string().contains(expected), "{error}");
        }
    }

    #[test]
    fn test_sources_that_saves_number() {
        // Those without modifiers count too, and those defined again, as by
        // the core files, do not
        let catalog = catalog(&[
            (
                "common/custom_ideas/00_custom_ideas.txt",
                "dip_ideas = { category = DIP transports = { transport_power = 0.1 } }
                mil_ideas = { category = MIL nothing = { default = 1 } defense = { defensiveness = 0.1 } }",
            ),
            (
                "common/custom_ideas/01_new_ideas.txt",
                "adm_ideas = { category = ADM advisors = { advisor_cost = -0.1 } }",
            ),
            (
                "common/cultures/00_cultures.txt",
                "germanic = { swabian = { } } altaic = { graphical_culture = muslimgfx }",
            ),
            (
                "common/institutions/00_core.txt",
                "renaissance = { bonus = { development_cost = -0.05 } }
                feudalism = { historical_start_date = 1.1.1 }",
            ),
            (
                "common/isolationism/00_shinto.txt",
                "closed = { isolation_value = 7 modifier = { development_cost = -0.1 } }
                unused = { isolation_value = -1 modifier = { development_cost = -0.1 } }
                open = { isolation_value = 0 modifier = { trade_efficiency = 0.1 } }",
            ),
            (
                "common/religions/00_religion.txt",
                "christian = { orthodox = { country = { tolerance_own = 1 } orthodox_icons = {
                    icon_michael = { discipline = 0.05 } icon_eleusa = { defensiveness = 0.1 } } } }",
            ),
            (
                "common/tradegoods/00_tradegoods.txt",
                "wool = { modifier = { merchants = 1 } } unknown = { color = { 0 0 0 } }",
            ),
        ]);
        let expected = [
            (
                Kind::CustomIdea,
                &["transports", "nothing", "defense", "advisors"][..],
            ),
            (Kind::CultureGroup, &["germanic", "altaic"]),
            (Kind::Institution, &["renaissance", "feudalism"]),
            (Kind::Isolationism, &["open", "closed"]),
            (Kind::OrthodoxIcon, &["icon_michael", "icon_eleusa"]),
            (Kind::TradeGood, &["wool", "unknown"]),
        ];
        let expected = expected.map(|(kind, names)| {
            let names = names.iter().map(|x| x.to_string());
            (kind, names.collect())
        });
        assert_eq!(catalog.numbered, BTreeMap::from(expected));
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
                "assimilation = { assimilation_cultures = { germanic = { land_morale = 0.1 effect = { x = y } } } }
                states = { conditional = { allow = { ai = yes } states_general_mechanic = {
                    statists = { land_morale = 0.1 } orangists = { discipline = 0.05 } } } }
                zealous = { uses_revolutionary_zeal = yes }",
            ),
            (
                "common/revolution/00_revolution.txt",
                "revolution = { revolution_province_modifiers = { local_unrest = 0.25 }
                    zeal_modifiers = { discipline = 0.05 } }",
            ),
            (
                "common/religious_reforms/00_reforms.txt",
                "nahuatl_reforms = { trigger = { religion = nahuatl } can_buy_idea = { stability = 1 }
                    first = { colonists = 1 } second = { discipline = 0.05 } ai_will_do = { factor = 1 } }",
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
        assert_eq!(
            (prestige.row().scale, prestige.row().condition),
            (Scale::Engine, 0)
        );
        let primitive = row(&catalog, Kind::StaticModifier, "primitive_nation");
        assert_eq!(
            primitive.condition(),
            "Any(TechnologyGroup:andean, TechnologyGroup:south_american)"
        );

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
        assert_eq!(professionalism.condition(), "ArmyProfessionalism>=4000");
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
            (Role::Assimilation, "germanic")
        );

        // Sides of the states general and religious reforms by their position
        let states = rows(&catalog, Kind::GovernmentReform, "states");
        let sides = states
            .iter()
            .filter(|x| x.row().role == Role::StatesGeneral)
            .map(|x| (x.row().part, x.subject(), x.condition(), x.entries.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(
            sides,
            vec![
                (0, "statists", String::from("Ai"), "land_morale=1000"),
                (1, "orangists", String::from("Ai"), "discipline=500"),
            ]
        );
        // At 100 zeal, of the reforms that use it
        let zeal = row(&catalog, Kind::Revolution, "revolutionary_zeal");
        assert_eq!(
            (zeal.condition(), zeal.entries.as_str()),
            (String::from("HasReform:zealous"), "discipline=500")
        );
        let second = row(&catalog, Kind::ReligiousReform, "second");
        assert_eq!(
            (second.row().part, second.subject(), second.condition()),
            (1, "nahuatl_reforms", String::from("Religion:nahuatl"))
        );

        let wharf = row(&catalog, Kind::Building, "wharf");
        assert_eq!(
            (wharf.row().role, wharf.entries.as_str()),
            (Role::Manufactory, "trade_goods_size=10000")
        );
        let households = rows(&catalog, Kind::Building, "soldier_households");
        let households = households
            .iter()
            .map(|x| (x.row().role, x.condition(), x.root()))
            .collect::<Vec<_>>();
        assert_eq!(
            households,
            vec![
                (Role::Base, String::from("true"), ConditionScope::Country),
                (
                    Role::Base,
                    String::from("Any(TradeGoods:grain, TradeGoods:fish)"),
                    ConditionScope::Province
                ),
            ]
        );

        let market = row(&catalog, Kind::CenterOfTrade, "market_town");
        assert_eq!(
            (market.row().part, market.condition()),
            (2, String::from("None(HasPort)"))
        );

        let potosi = rows(&catalog, Kind::GreatProject, "potosi");
        let potosi = potosi
            .iter()
            .map(|x| (x.row().part, x.row().scope, x.condition(), x.root()))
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
                    String::from("All(HasOwnerReligion, Owner(Ai))"),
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
}
