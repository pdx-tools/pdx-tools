//! The modifier catalog: every source of modifiers in the game's script,
//! with its entries, the condition under which it applies, and the save
//! quantity that scales it.
//!
//! The vocabulary of modifier keys comes from blocks that hold only
//! modifiers, like static and event modifiers and the ideas of a group. A
//! block that mixes modifiers with other fields, like a policy or a
//! technology level, keeps only the fields whose key is in the vocabulary.

mod conditions;
mod sources;

pub use conditions::{Conditions, ScriptedTriggers};
use jomini::{
    Encoding, Windows1252Encoding,
    text::{
        Operator,
        syntax::{self, Block},
    },
};
use schemas::eu4::{
    ModifierRole as Role, ModifierScale as Scale, ModifierScope as Scope,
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

#[derive(Debug)]
struct Entry {
    key: String,
    value: i32,
    /// From a block that holds only modifiers, so the key is in the
    /// vocabulary
    pure: bool,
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

    pub fn entry(&mut self, key: &str, value: i32) -> &mut Self {
        self.entries.push(Entry {
            key: key.to_string(),
            value,
            pure: true,
        });
        self
    }

    /// Add each field of a block that holds only modifiers. A block that
    /// marks itself as applying to special units, like
    /// `is_janissary_modifier = yes`, gets the unit scope.
    pub fn modifiers(&mut self, block: Block<'_, '_>) -> anyhow::Result<&mut Self> {
        self.scalars(block, true)
    }

    /// Add the fields of a block that mixes modifiers with other fields.
    pub fn mixed(&mut self, block: Block<'_, '_>) -> anyhow::Result<&mut Self> {
        self.scalars(block, false)
    }

    fn scalars(&mut self, block: Block<'_, '_>, pure: bool) -> anyhow::Result<&mut Self> {
        for field in block.fields() {
            let key = field.key().as_bytes();
            let Some(token) = field.value().and_then(|v| v.as_scalar_token()) else {
                continue;
            };
            if field.op() != Some(Operator::Equal) || token.is_quoted() {
                continue;
            }
            if pure && key.starts_with(b"is_") && key.ends_with(b"_modifier") {
                if !META_KEYS.contains(&key) && token.as_bytes() == b"yes" {
                    self.scope = Scope::Unit;
                }
                continue;
            }
            if pure && META_KEYS.contains(&key) {
                continue;
            }
            let text = Windows1252Encoding::new().decode(token.as_bytes());
            let value = match text.as_ref() {
                "yes" => VALUE_SCALE as i32,
                "no" => continue,
                text => match fixed_point(text) {
                    Ok(Some(value)) => value,
                    Ok(None) => continue,
                    Err(e) => {
                        let key = String::from_utf8_lossy(key);
                        anyhow::bail!("{}: {key}: {e}", self.name)
                    }
                },
            };
            let key = Windows1252Encoding::new().decode(key);
            self.entries.push(Entry {
                key: key.into_owned(),
                value,
                pure,
            });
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
}

impl<'s, 't, 'a> Collector<'s, 't, 'a> {
    pub fn new(scripted: &'s ScriptedTriggers<'t, 'a>) -> Self {
        Self {
            rows: Vec::new(),
            conditions: Conditions::default(),
            scripted,
            defined: HashSet::new(),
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

    /// Compile the conjunction of trigger blocks into a condition id.
    pub fn condition<'b>(&mut self, blocks: &[Block<'b, 'b>]) -> anyhow::Result<u32>
    where
        't: 'b,
        'a: 'b,
    {
        self.conditions.compile(self.scripted, blocks)
    }

    pub fn conditions(&mut self) -> &mut Conditions {
        &mut self.conditions
    }

    /// Resolve the vocabulary, drop what does not modify anything, and lay
    /// out the columns.
    pub fn finish(self, localization: &HashMap<String, String>) -> anyhow::Result<ModifierCatalog> {
        let vocabulary: HashSet<&str> = self
            .rows
            .iter()
            .flat_map(|row| &row.entries)
            .filter(|entry| entry.pure)
            .map(|entry| entry.key.as_str())
            .collect();

        let mut rows: Vec<(&RawRow, Vec<&Entry>)> = self
            .rows
            .iter()
            .map(|row| {
                let entries = row
                    .entries
                    .iter()
                    .filter(|e| e.value != 0 && (e.pure || vocabulary.contains(e.key.as_str())))
                    .collect::<Vec<_>>();
                (row, entries)
            })
            .filter(|(_, entries)| !entries.is_empty())
            .collect();
        rows.sort_by(|(a, _), (b, _)| {
            (a.kind.0, &a.name, a.part, a.role.0).cmp(&(b.kind.0, &b.name, b.part, b.role.0))
        });

        let keys: BTreeMap<&str, u16> = rows
            .iter()
            .flat_map(|(_, entries)| entries.iter().map(|e| e.key.as_str()))
            .collect::<HashSet<_>>()
            .into_iter()
            .map(|key| (key, 0))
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

        let localize = |key: &str| localization.get(key).cloned().unwrap_or_default();
        let key_labels = keys
            .keys()
            .map(|key| {
                let upper = key.to_uppercase();
                localization
                    .get(&format!("MODIFIER_{upper}"))
                    .or_else(|| localization.get(&upper))
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();

        // Keep only the conditions that remaining rows refer to
        let mut conditions = Conditions::default();
        let mut condition_ids = HashMap::from([(0u32, 0u32)]);
        let mut out_rows = Vec::with_capacity(rows.len());
        let mut entries = Vec::new();
        let mut scale_args = Vec::new();
        for (row, row_entries) in &rows {
            let condition = match condition_ids.get(&row.condition) {
                Some(&id) => id,
                None => {
                    let words = self.conditions.programs[row.condition as usize].clone();
                    let id = conditions.add(words);
                    condition_ids.insert(row.condition, id);
                    id
                }
            };
            if row.range.is_some() || row.subject.is_some() {
                let (start, end) = row.range.unwrap_or_default();
                scale_args.push(ScaleArg {
                    row: out_rows.len() as u32,
                    start,
                    end,
                    subject: row.subject.clone(),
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
                label: localize(&row.label),
            });
            entries.extend(row_entries.iter().map(|e| (keys[e.key.as_str()], e.value)));
        }

        // The strings and numbers of the kept programs are shared with the
        // dropped ones, so keep them all: they are few.
        conditions.strings = self.conditions.strings;
        conditions.numbers = self.conditions.numbers;

        Ok(ModifierCatalog {
            keys: keys.into_keys().map(String::from).collect(),
            key_labels,
            rows: out_rows,
            entries,
            scale_args,
            conditions,
        })
    }
}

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
}

#[derive(Debug)]
pub struct ScaleArg {
    pub row: u32,
    pub start: i32,
    pub end: i32,
    pub subject: Option<String>,
}

#[derive(Debug)]
pub struct ModifierCatalog {
    pub keys: Vec<String>,
    pub key_labels: Vec<String>,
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

        let entry_keys = buffer.create_vector_from_iter(self.entries.iter().map(|x| x.0));
        let entry_values = buffer.create_vector_from_iter(self.entries.iter().map(|x| x.1));
        let scale_args = self
            .scale_args
            .iter()
            .map(|arg| {
                let subject = arg.subject.as_deref().map(|x| buffer.create_string(x));
                schemas::eu4::ModifierScaleArg::create(
                    buffer,
                    &schemas::eu4::ModifierScaleArgArgs {
                        row: arg.row,
                        start: arg.start,
                        end: arg.end,
                        subject,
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
                row_kinds: Some(row_kinds),
                row_names: Some(row_names),
                row_parts: Some(row_parts),
                row_roles: Some(row_roles),
                row_scopes: Some(row_scopes),
                row_scales: Some(row_scales),
                row_conditions: Some(row_conditions),
                row_entry_starts: Some(row_entry_starts),
                row_labels: Some(row_labels),
                entry_keys: Some(entry_keys),
                entry_values: Some(entry_values),
                scale_args: Some(scale_args),
                condition_starts: Some(condition_starts),
                condition_words: Some(condition_words),
                condition_strings: Some(condition_strings),
                condition_numbers: Some(condition_numbers),
            },
        )
    }
}

/// Read the script files of a directory. A directory that the game version
/// does not have is empty.
fn read_dir<P: FileProvider + ?Sized>(fs: &P, dir: &str) -> anyhow::Result<Vec<Vec<u8>>> {
    fs.walk_directory(dir, &[".txt"])?
        .iter()
        .map(|path| fs.read_file(path))
        .collect()
}

/// Extract the modifier catalog of a game version.
pub fn extract<P: FileProvider + ?Sized>(
    fs: &P,
    localization: &HashMap<String, String>,
) -> anyhow::Result<ModifierCatalog> {
    let trigger_files = read_dir(fs, "common/scripted_triggers")?;
    let trigger_parses = trigger_files
        .iter()
        .map(|data| syntax::parse(data))
        .collect::<Vec<_>>();
    let scripted = ScriptedTriggers::new(&trigger_parses);
    let mut collector = Collector::new(&scripted);
    sources::collect(fs, &mut collector)?;
    collector.finish(localization)
}

#[cfg(test)]
mod tests;
