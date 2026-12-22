//! Read the modifier catalog of the game data: every source of modifiers in
//! the game's script, its entries, and the condition under which it applies.
//! See [`crate::game_data::ModifierCatalog`] for the layout.

pub use crate::game_data::{
    ConditionOp, ConditionOperandKind, ConditionScope, ModifierRole, ModifierScale, ModifierScope,
    ModifierSourceKind,
};
use eu4save::ProvinceId;

/// Modifier values and condition numbers are fixed point in ten-thousandths.
pub const MODIFIER_VALUE_SCALE: i32 = 10_000;

/// A modifier key, like `development_cost`, of the catalog it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ModifierKeyId(u16);

impl ModifierKeyId {
    /// The position of the key among the catalog's keys, for dense tables
    pub fn index(self) -> usize {
        usize::from(self.0)
    }
}

/// A row of the catalog, to keep a reference to a row without its catalog.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ModifierRowId(u32);

/// A condition program of the catalog it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ConditionId(u16);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModifierEntry {
    pub key: ModifierKeyId,
    /// In ten-thousandths
    pub value: i32,
}

impl ModifierEntry {
    pub fn value_f64(&self) -> f64 {
        f64::from(self.value) / f64::from(MODIFIER_VALUE_SCALE)
    }
}

/// The modifier catalog of a game version.
#[derive(Debug, Clone, Copy)]
pub struct ModifierCatalog<'a> {
    data: &'a crate::game_data::ModifierCatalog<'a>,
}

impl<'a> ModifierCatalog<'a> {
    pub(crate) fn new(data: &'a crate::game_data::ModifierCatalog<'a>) -> Self {
        Self { data }
    }

    fn rows(&self) -> usize {
        self.data.row_kinds.len()
    }

    /// The number of keys. Key ids are below it.
    pub fn key_count(&self) -> usize {
        self.data.keys.len()
    }

    pub fn key(&self, name: &str) -> Option<ModifierKeyId> {
        let index = self.data.keys.binary_search(&name).ok()?;
        Some(ModifierKeyId(index as u16))
    }

    pub fn key_name(&self, key: ModifierKeyId) -> &'a str {
        self.data.keys[usize::from(key.0)]
    }

    /// The English name of a key, like "Development Cost"
    pub fn key_label(&self, key: ModifierKeyId) -> Option<&'a str> {
        let label = self.data.key_labels[usize::from(key.0)];
        (!label.is_empty()).then_some(label)
    }

    fn row(&self, index: usize) -> ModifierRow<'a> {
        ModifierRow {
            catalog: *self,
            index,
        }
    }

    /// The row of an id from [`ModifierRow::id`] of this catalog
    pub fn row_by_id(&self, id: ModifierRowId) -> ModifierRow<'a> {
        self.row(id.0 as usize)
    }

    /// The first row at or after (kind, name)
    fn lower_bound(&self, kind: ModifierSourceKind, name: &str) -> usize {
        let (kinds, names) = (&self.data.row_kinds, &self.data.row_names);
        let (mut low, mut high) = (0, kinds.len());
        while low < high {
            let mid = low + (high - low) / 2;
            if (kinds[mid], names[mid]) < (kind, name) {
                low = mid + 1;
            } else {
                high = mid;
            }
        }
        low
    }

    /// The rows of a source, like the ideas of an idea group or the
    /// conditional modifiers of a privilege, in part order. Empty when the
    /// catalog does not have the source.
    pub fn source<'n>(
        &self,
        kind: ModifierSourceKind,
        name: &'n str,
    ) -> impl Iterator<Item = ModifierRow<'a>> + use<'a, 'n> {
        let catalog = *self;
        let start = self.lower_bound(kind, name);
        (start..self.rows())
            .map(move |index| catalog.row(index))
            .take_while(move |row| row.kind() == kind && row.name() == name)
    }

    /// The rows of each source of a kind
    pub fn sources(
        &self,
        kind: ModifierSourceKind,
    ) -> impl Iterator<Item = ModifierRow<'a>> + use<'a> {
        let catalog = *self;
        (self.lower_bound(kind, "")..self.rows())
            .map(move |index| catalog.row(index))
            .take_while(move |row| row.kind() == kind)
    }

    /// The English name of a source, or None when the game has none
    pub fn source_label(&self, kind: ModifierSourceKind, name: &str) -> Option<&'a str> {
        // The bonus row of an idea group and the start row both carry the
        // group's name, as do the rows of other sources.
        self.source(kind, name)
            .find(|row| matches!(row.role(), ModifierRole::Start | ModifierRole::Bonus))
            .or_else(|| self.source(kind, name).next())
            .and_then(|row| row.label())
    }

    /// The names of the sources of a kind in the order that saves number
    /// them, from 1 for trade goods and culture groups and from 0 for the
    /// other kinds. Empty when saves refer to the kind by name.
    pub(crate) fn numbered(
        &self,
        kind: ModifierSourceKind,
    ) -> impl Iterator<Item = &'a str> + use<'a> {
        self.data
            .numberings
            .iter()
            .filter(move |numbering| numbering.kind == kind)
            .flat_map(|numbering| numbering.names.iter().copied())
    }

    pub fn condition(&self, id: ConditionId) -> ConditionProgram<'a> {
        let index = usize::from(id.0);
        let starts = &self.data.condition_starts;
        let start = starts[index] as usize;
        let end = starts
            .get(index + 1)
            .map_or(self.data.condition_ops.len(), |&x| x as usize);
        let scope = self.data.condition_scopes[index];
        ConditionProgram {
            catalog: *self,
            scope,
            start,
            end,
        }
    }
}

/// A row of the catalog: one part of a source.
#[derive(Debug, Clone, Copy)]
pub struct ModifierRow<'a> {
    catalog: ModifierCatalog<'a>,
    index: usize,
}

impl<'a> ModifierRow<'a> {
    fn data(&self) -> &'a crate::game_data::ModifierCatalog<'a> {
        self.catalog.data
    }

    pub fn id(&self) -> ModifierRowId {
        ModifierRowId(self.index as u32)
    }

    pub fn kind(&self) -> ModifierSourceKind {
        self.data().row_kinds[self.index]
    }

    /// The script identifier that a save refers to
    pub fn name(&self) -> &'a str {
        self.data().row_names[self.index]
    }

    /// An idea (start 0, ideas 1 to 7, bonus 255), a technology level, a
    /// great project tier, or a center of trade level
    pub fn part(&self) -> u8 {
        self.data().row_parts[self.index]
    }

    pub fn role(&self) -> ModifierRole {
        self.data().row_roles[self.index]
    }

    pub fn scope(&self) -> ModifierScope {
        self.data().row_scopes[self.index]
    }

    pub fn scale(&self) -> ModifierScale {
        self.data().row_scales[self.index]
    }

    pub fn condition(&self) -> Option<ConditionId> {
        let id = self.data().row_conditions[self.index];
        (id != 0).then_some(ConditionId(id))
    }

    /// The English name of the row, like the name of an idea
    pub fn label(&self) -> Option<&'a str> {
        let label = self.data().row_labels[self.index];
        (!label.is_empty()).then_some(label)
    }

    /// What the row is for when its source does not imply it: the estate of
    /// a parliament issue, the culture group of an assimilation bonus, the
    /// unit of a unit modifier, or the modifier of a harmonized religion or
    /// a type of subject nation
    pub fn subject(&self) -> Option<&'a str> {
        let index = self.data().row_subjects[self.index];
        let subject = self.data().subjects[usize::from(index)];
        (!subject.is_empty()).then_some(subject)
    }

    pub fn entries(&self) -> impl Iterator<Item = ModifierEntry> + use<'a> {
        let data = self.data();
        let starts = &data.row_entry_starts;
        let start = starts[self.index] as usize;
        let end = starts
            .get(self.index + 1)
            .map_or(data.entry_keys.len(), |&x| x as usize);
        let keys = &data.entry_keys[start..end];
        let values = &data.entry_values[start..end];
        keys.iter().zip(values).map(|(&key, &value)| ModifierEntry {
            key: ModifierKeyId(key),
            value,
        })
    }

    /// The range of the row's scale, when it has one
    pub fn scale_arg(&self) -> Option<ScaleArg> {
        let args = &self.data().scale_args;
        let index = args
            .binary_search_by(|arg| (arg.row as usize).cmp(&self.index))
            .ok()?;
        Some(ScaleArg {
            start: args[index].start,
            end: args[index].end,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScaleArg {
    /// In ten-thousandths
    pub start: i32,
    /// In ten-thousandths
    pub end: i32,
}

/// The operand of a condition instruction, decoded by its op.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConditionOperand<'a> {
    None,
    /// The number of values that a logic op pops, or of instructions in the body
    /// of a quantifier
    Count(u32),
    String(&'a str),
    /// In ten-thousandths
    Number(i32),
    Province(ProvinceId),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConditionInstruction<'a> {
    pub op: ConditionOp,
    pub operand: ConditionOperand<'a>,
}

/// A postfix program for a stack of true, false, and unknown.
#[derive(Debug, Clone, Copy)]
pub struct ConditionProgram<'a> {
    catalog: ModifierCatalog<'a>,
    scope: ConditionScope,
    start: usize,
    end: usize,
}

impl<'a> ConditionProgram<'a> {
    pub fn is_empty(&self) -> bool {
        self.start == self.end
    }

    /// The scope that the program starts in
    pub fn scope(&self) -> ConditionScope {
        self.scope
    }

    /// The instructions of the program
    pub fn instructions(&self) -> impl Iterator<Item = ConditionInstruction<'a>> + use<'a> {
        let data = self.catalog.data;
        let (strings, numbers) = (&data.condition_strings, &data.condition_numbers);
        let ops = &data.condition_ops[self.start..self.end];
        let operands = &data.condition_operands[self.start..self.end];
        ops.iter().zip(operands).map(move |(&op, &operand)| {
            let operand = match op.operand_kind() {
                ConditionOperandKind::None => ConditionOperand::None,
                ConditionOperandKind::Count => ConditionOperand::Count(operand),
                ConditionOperandKind::String => ConditionOperand::String(strings[operand as usize]),
                ConditionOperandKind::Number => ConditionOperand::Number(numbers[operand as usize]),
                ConditionOperandKind::Province => {
                    ConditionOperand::Province(ProvinceId::new(operand as u16))
                }
            };
            ConditionInstruction { op, operand }
        })
    }
}

#[cfg(all(test, feature = "embedded"))]
mod tests {
    use super::*;
    use crate::game::Game;

    /// The catalog of 1.37, or None to skip a test without 1.37 game data,
    /// unless `PDX_REQUIRE_TEST_ASSETS=1`
    fn catalog() -> Option<ModifierCatalog<'static>> {
        let release = eu4game_data::RELEASES.iter().find(|x| x.minor == 37);
        let catalog = release.map(|x| Game::embedded(x).modifiers());
        if catalog.is_none() && std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1") {
            panic!("no EU4 1.37 game data");
        } else if catalog.is_none() {
            eprintln!("skipped: no EU4 1.37 game data");
        }
        catalog
    }

    fn entries<'a>(catalog: &ModifierCatalog<'a>, row: &ModifierRow) -> Vec<(&'a str, i32)> {
        row.entries()
            .map(|entry| (catalog.key_name(entry.key), entry.value))
            .collect()
    }

    fn program(program: ConditionProgram) -> String {
        program
            .instructions()
            .map(|x| {
                let name = x.op.variant_name();
                match x.operand {
                    ConditionOperand::None => name.to_string(),
                    ConditionOperand::Count(n) => format!("{name}({n})"),
                    ConditionOperand::String(s) => format!("{name}:{s}"),
                    ConditionOperand::Number(n) => format!("{name}>={n}"),
                    ConditionOperand::Province(id) => format!("{name}#{}", id.as_u16()),
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn idea_group() {
        let Some(catalog) = catalog() else { return };
        let rows = catalog
            .source(ModifierSourceKind::Idea, "aristocracy_ideas")
            .collect::<Vec<_>>();
        let parts = rows.iter().map(|row| row.part()).collect::<Vec<_>>();
        assert_eq!(parts, vec![1, 2, 3, 4, 5, 6, 7, 255]);

        let serfdom = rows[1];
        assert_eq!(serfdom.label(), Some("Serfdom"));
        assert_eq!(
            entries(&catalog, &serfdom),
            vec![
                ("global_manpower_modifier", 1500),
                ("development_cost", -500)
            ]
        );
        assert_eq!(
            program(catalog.condition(serfdom.condition().unwrap())),
            "Unsupported:has_government_attribute"
        );
        assert_eq!(rows[7].role(), ModifierRole::Bonus);
        assert_eq!(
            catalog.source_label(ModifierSourceKind::Idea, "aristocracy_ideas"),
            Some("Aristocratic Ideas")
        );

        let development_cost = catalog.key("development_cost").unwrap();
        assert_eq!(
            catalog.key_label(development_cost),
            Some("Development Cost")
        );
        assert_eq!(catalog.key("not_a_modifier"), None);
    }

    #[test]
    fn privilege_conditional_row() {
        let Some(catalog) = catalog() else { return };
        let rows = catalog
            .source(
                ModifierSourceKind::EstatePrivilege,
                "estate_nobles_land_rights",
            )
            .collect::<Vec<_>>();
        assert_eq!(rows[0].condition(), None);
        assert_eq!(
            entries(&catalog, &rows[0]),
            vec![
                ("max_absolutism", -50_000),
                ("estate_influence", 50_000),
                ("estate_loyalty", 50_000),
                ("governing_capacity", 1_000_000),
            ]
        );

        // The scripted trigger of halved absolutism reduction is inlined
        let halved = rows
            .iter()
            .find(|row| entries(&catalog, row) == vec![("max_absolutism", 10_000)])
            .unwrap();
        assert_eq!(
            program(catalog.condition(halved.condition().unwrap())),
            "HasIdea:respected_authority HasCountryFlag:has_halved_absolutism_reduction \
             Unsupported:has_government_attribute Or(3)"
        );
    }

    #[test]
    fn technology_base_morale() {
        let Some(catalog) = catalog() else { return };
        let levels = catalog
            .source(ModifierSourceKind::Technology, "mil")
            .filter(|row| row.role() == ModifierRole::Base)
            .collect::<Vec<_>>();
        // Parts are levels, and a level without modifiers has no row
        assert_eq!(levels.last().map(|row| row.part()), Some(32));
        assert_eq!(levels[0].part(), 0);
        assert!(entries(&catalog, &levels[0]).contains(&("base_land_morale", 20_000)));

        // Morale modifiers of other sources scale the base morale of
        // technology, so the two do not share a key
        let land_morale = catalog.key("land_morale").unwrap();
        assert!(
            levels
                .iter()
                .flat_map(|row| row.entries())
                .all(|entry| entry.key != land_morale)
        );
    }

    #[test]
    fn triggered_modifier_condition() {
        let Some(catalog) = catalog() else { return };
        let row = catalog
            .source(
                ModifierSourceKind::TriggeredModifier,
                "east_indian_trade_route",
            )
            .next()
            .unwrap();
        assert_eq!(entries(&catalog, &row), vec![("trade_efficiency", 500)]);

        // The conjunction of the potential and trigger, with the province
        // scopes like `1361 = { has_merchant = ROOT }` unsupported
        let condition = catalog.condition(row.condition().unwrap());
        assert_eq!(condition.scope(), ConditionScope::Country);
        let program = program(condition);
        for atom in [
            "NumOfPorts>=10000",
            "EnterCapital Continent:asia ExitScope Not(1)",
            "HasDiscovered#1460",
            "HasIdea:quest_for_the_new_world",
            "Unsupported:1361",
        ] {
            assert!(program.contains(atom), "{atom} in {program}");
        }
        assert!(program.ends_with("And(7)"), "{program}");
    }

    #[test]
    fn modifiers_that_need_more_than_a_pure_block() {
        let Some(catalog) = catalog() else { return };
        let first = |kind, name| catalog.source(kind, name).next().unwrap();

        // A custom idea's modifier that no other block has
        let idea = first(
            ModifierSourceKind::CustomIdea,
            "custom_idea_enemy_core_creation",
        );
        assert_eq!(
            entries(&catalog, &idea),
            vec![("enemy_core_creation", 1500)]
        );
        use ModifierSourceKind as Kind;
        for (kind, index, name) in [
            (Kind::CustomIdea, 0, Some("custom_idea_global_tax_modifier")),
            (Kind::CustomIdea, 79, Some("custom_idea_land_morale")),
            (
                Kind::CustomIdea,
                350,
                Some("custom_manpower_against_imperial_enemies"),
            ),
            (Kind::CustomIdea, 351, None),
            (Kind::TradeGood, 3, Some("cloth")),
            (Kind::CultureGroup, 4, Some("latin")),
            (Kind::OrthodoxIcon, 4, Some("icon_climacus")),
        ] {
            assert_eq!(catalog.numbered(kind).nth(index), name);
        }

        // The game applies and scales static modifiers by its own rules
        let autonomy = first(
            ModifierSourceKind::StaticModifier,
            "local_autonomy_multiplicative",
        );
        assert_eq!(autonomy.scale(), ModifierScale::Engine);

        // Trigger keys in any case
        let air = first(ModifierSourceKind::Idea, "AIR_ideas");
        assert_eq!(
            program(catalog.condition(air.condition().unwrap())),
            "Tag:AIR"
        );

        let marines = first(ModifierSourceKind::EventModifier, "eng_strict_marines");
        assert_eq!(
            (marines.scope(), marines.subject()),
            (ModifierScope::Unit, Some("marine"))
        );

        // Professionalism applies from its threshold
        let garrison = first(
            ModifierSourceKind::Professionalism,
            "refill_garrison_modifier",
        );
        assert_eq!(
            program(catalog.condition(garrison.condition().unwrap())),
            "ArmyProfessionalism>=4000"
        );
        assert_eq!(
            entries(&catalog, &garrison),
            vec![("may_refill_garrison", 10_000)]
        );
    }

    #[test]
    fn province_climate() {
        if catalog().is_none() {
            return;
        }
        let game = Game::embedded(eu4game_data::release(37).unwrap());
        let climate = |id| game.get_province(&ProvinceId::new(id)).unwrap().climate;
        assert_eq!(climate(1), crate::game_data::Climate::Temperate);
        assert_eq!(climate(1164), crate::game_data::Climate::Tropical);
        assert_eq!(climate(427), crate::game_data::Climate::Arid);
        assert_eq!(climate(1034), crate::game_data::Climate::Arctic);
    }
}
