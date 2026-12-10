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

pub use conditions::{Conditions, ScriptedTriggers};
use jomini::{
    Encoding, Windows1252Encoding,
    text::{
        Operator,
        syntax::{self, Block, Parse},
    },
};
use schemas::eu4::{
    ConditionScope, ModifierRole as Role, ModifierScale as Scale, ModifierScope as Scope,
    ModifierSourceKind as Kind,
};
use schemas::flatbuffers::{FlatBufferBuilder, WIPOffset};
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::FileProvider;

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
    scripted: &'s ScriptedTriggers<'t, 'a>,
    defined: HashSet<(u8, String)>,
    /// The estate of each privilege, whose name privilege labels refer to
    pub privilege_estates: HashMap<String, String>,
}

impl<'s, 't, 'a> Collector<'s, 't, 'a> {
    pub fn new(scripted: &'s ScriptedTriggers<'t, 'a>) -> Self {
        Self {
            rows: Vec::new(),
            conditions: Conditions::default(),
            scripted,
            defined: HashSet::new(),
            privilege_estates: HashMap::new(),
        }
    }

    /// Whether this is the first definition of a source. The game keeps
    /// the first of duplicate definitions.
    pub fn define(&mut self, kind: Kind, name: &str) -> bool {
        self.defined.insert((kind.0, name.to_string()))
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

    /// Compile the conjunction of trigger blocks that start in a scope into
    /// a condition id.
    pub fn condition<'b>(
        &mut self,
        scope: ConditionScope,
        blocks: &[Block<'b, 'b>],
    ) -> anyhow::Result<u32>
    where
        't: 'b,
        'a: 'b,
    {
        self.conditions.compile(self.scripted, scope, &[], blocks)
    }

    /// As `condition`, conjoined with atoms
    pub fn condition_with<'b>(
        &mut self,
        scope: ConditionScope,
        atoms: &[u32],
        blocks: &[Block<'b, 'b>],
    ) -> anyhow::Result<u32>
    where
        't: 'b,
        'a: 'b,
    {
        self.conditions.compile(self.scripted, scope, atoms, blocks)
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

    pub fn conditions(&mut self) -> &mut Conditions {
        &mut self.conditions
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

        let mut dropped: BTreeMap<(&str, String), usize> = BTreeMap::new();
        let mut rows: Vec<(&RawRow, Vec<(&str, i32)>)> = Vec::with_capacity(self.rows.len());
        for row in &self.rows {
            let mut entries = Vec::new();
            for entry in &row.entries {
                if !is_modifier(entry) {
                    let kind = row.kind.variant_name().unwrap_or("?").to_string();
                    *dropped.entry((entry.key.as_str(), kind)).or_default() += 1;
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
        if !dropped.is_empty() {
            let fields = dropped
                .iter()
                .map(|((key, kind), count)| format!("{key} ({kind} x{count})"))
                .collect::<Vec<_>>();
            tracing::info!(
                "modifier catalog: dropped {} kinds of fields that are not modifiers: {}",
                fields.len(),
                fields.join(", ")
            );
        }
        rows.sort_by(|(a, _), (b, _)| {
            (a.kind.0, &a.name, a.part, a.role.0).cmp(&(b.kind.0, &b.name, b.part, b.role.0))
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
                    let index = row.condition as usize;
                    let words = self.conditions.programs[index].clone();
                    let id = conditions.add(self.conditions.scopes[index], words);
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

        // The strings and numbers of the kept programs are shared with the
        // dropped ones, so keep them all: they are few.
        conditions.strings = self.conditions.strings;
        conditions.numbers = self.conditions.numbers;

        Ok(ModifierCatalog {
            keys: keys.into_keys().map(String::from).collect(),
            key_labels,
            subjects: subjects.into_keys().map(String::from).collect(),
            rows: out_rows,
            entries,
            scale_args,
            conditions,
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
}

impl ModifierCatalog {
    pub fn write<'b>(
        &self,
        buffer: &mut FlatBufferBuilder<'b>,
    ) -> WIPOffset<schemas::eu4::ModifierCatalog<'b>> {
        let keys = self
            .keys
            .iter()
            .map(|x| buffer.create_string(x))
            .collect::<Vec<_>>();
        let keys = buffer.create_vector(&keys);
        let key_labels = self
            .key_labels
            .iter()
            .map(|x| buffer.create_shared_string(x))
            .collect::<Vec<_>>();
        let key_labels = buffer.create_vector(&key_labels);

        let subjects = self
            .subjects
            .iter()
            .map(|x| buffer.create_string(x))
            .collect::<Vec<_>>();
        let subjects = buffer.create_vector(&subjects);
        let row_kinds = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.kind));
        let row_names = self
            .rows
            .iter()
            .map(|x| buffer.create_shared_string(&x.name))
            .collect::<Vec<_>>();
        let row_names = buffer.create_vector(&row_names);
        let row_parts = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.part));
        let row_roles = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.role));
        let row_scopes = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.scope));
        let row_scales = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.scale));
        let row_conditions = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.condition));
        let row_entry_starts =
            buffer.create_vector_from_iter(self.rows.iter().map(|x| x.entry_start));
        let row_labels = self
            .rows
            .iter()
            .map(|x| buffer.create_shared_string(&x.label))
            .collect::<Vec<_>>();
        let row_labels = buffer.create_vector(&row_labels);
        let row_subjects = buffer.create_vector_from_iter(self.rows.iter().map(|x| x.subject));

        let entry_keys = buffer.create_vector_from_iter(self.entries.iter().map(|x| x.0));
        let entry_values = buffer.create_vector_from_iter(self.entries.iter().map(|x| x.1));
        let scale_args = self
            .scale_args
            .iter()
            .map(|arg| {
                schemas::eu4::ModifierScaleArg::create(
                    buffer,
                    &schemas::eu4::ModifierScaleArgArgs {
                        row: arg.row,
                        start: arg.start,
                        end: arg.end,
                    },
                )
            })
            .collect::<Vec<_>>();
        let scale_args = buffer.create_vector(&scale_args);

        let mut starts = Vec::with_capacity(self.conditions.programs.len());
        let mut words = Vec::new();
        for program in &self.conditions.programs {
            starts.push(words.len() as u32);
            words.extend_from_slice(program);
        }
        let condition_starts = buffer.create_vector(&starts);
        let condition_scopes = buffer.create_vector(&self.conditions.scopes);
        let condition_words = buffer.create_vector(&words);
        let condition_strings = self
            .conditions
            .strings
            .iter()
            .map(|x| buffer.create_string(x))
            .collect::<Vec<_>>();
        let condition_strings = buffer.create_vector(&condition_strings);
        let condition_numbers = buffer.create_vector(&self.conditions.numbers);

        schemas::eu4::ModifierCatalog::create(
            buffer,
            &schemas::eu4::ModifierCatalogArgs {
                keys: Some(keys),
                key_labels: Some(key_labels),
                subjects: Some(subjects),
                row_kinds: Some(row_kinds),
                row_names: Some(row_names),
                row_parts: Some(row_parts),
                row_roles: Some(row_roles),
                row_scopes: Some(row_scopes),
                row_scales: Some(row_scales),
                row_conditions: Some(row_conditions),
                row_entry_starts: Some(row_entry_starts),
                row_labels: Some(row_labels),
                row_subjects: Some(row_subjects),
                entry_keys: Some(entry_keys),
                entry_values: Some(entry_values),
                scale_args: Some(scale_args),
                condition_starts: Some(condition_starts),
                condition_scopes: Some(condition_scopes),
                condition_words: Some(condition_words),
                condition_strings: Some(condition_strings),
                condition_numbers: Some(condition_numbers),
            },
        )
    }
}

/// Read the script files of a directory. A directory that the game version
/// does not have is empty.
fn read_dir<P: FileProvider + ?Sized>(fs: &P, dir: &str) -> anyhow::Result<Vec<(String, Vec<u8>)>> {
    fs.walk_directory(dir, &[".txt"])?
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
];

/// Extract the modifier catalog of a game version.
pub fn extract<P: FileProvider + ?Sized>(
    fs: &P,
    localization: &HashMap<String, String>,
) -> anyhow::Result<ModifierCatalog> {
    let trigger_files = read_dir(fs, "common/scripted_triggers")?;
    let trigger_parses = trigger_files
        .iter()
        .map(|(path, data)| parse(path, data))
        .collect::<anyhow::Result<Vec<_>>>()?;
    let scripted = ScriptedTriggers::new(&trigger_parses);
    let mut collector = Collector::new(&scripted);
    sources::collect(fs, &mut collector)?;
    let catalog = collector.finish(localization)?;
    for (kind, dir) in CORE_SOURCES {
        anyhow::ensure!(
            catalog.rows.iter().any(|row| row.kind == *kind),
            "no modifiers in {dir}: the game source is incomplete, so recreate its bundle"
        );
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests;
