//! Read the modifier catalog of the game data: every source of modifiers in
//! the game's script, its entries, and the condition under which it applies.
//! See `ModifierCatalog` in eu4.fbs for the layout.

use eu4save::ProvinceId;
pub use schemas::eu4::{
    ConditionOp, ModifierRole, ModifierScale, ModifierScope, ModifierSourceKind,
};
use schemas::flatbuffers::Vector;

/// Modifier values and condition numbers are fixed point in ten-thousandths.
pub const MODIFIER_VALUE_SCALE: i32 = 10_000;

/// A modifier key, like `development_cost`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct ModifierKeyId(u16);

/// A condition program. Rows without a condition have none.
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
    data: schemas::eu4::ModifierCatalog<'a>,
}

impl<'a> ModifierCatalog<'a> {
    pub(crate) fn new(data: schemas::eu4::ModifierCatalog<'a>) -> Self {
        Self { data }
    }

    fn keys(&self) -> Vector<'a, schemas::flatbuffers::ForwardsUOffset<&'a str>> {
        self.data.keys().unwrap_or_default()
    }

    fn rows(&self) -> usize {
        self.data.row_kinds().map_or(0, |x| x.len())
    }

    pub fn key(&self, name: &str) -> Option<ModifierKeyId> {
        let keys = self.keys();
        let index = crate::game::binary_search_by(&keys, |key| key.cmp(name)).ok()?;
        Some(ModifierKeyId(index as u16))
    }

    pub fn key_name(&self, key: ModifierKeyId) -> &'a str {
        self.keys().get(usize::from(key.0))
    }

    /// The English name of a key, like "Development Cost"
    pub fn key_label(&self, key: ModifierKeyId) -> Option<&'a str> {
        let label = self.data.key_labels()?.get(usize::from(key.0));
        (!label.is_empty()).then_some(label)
    }

    fn row(&self, index: usize) -> ModifierRow<'a> {
        ModifierRow {
            catalog: *self,
            index,
        }
    }

    /// The first row at or after (kind, name)
    fn lower_bound(&self, kind: ModifierSourceKind, name: &str) -> usize {
        let (Some(kinds), Some(names)) = (self.data.row_kinds(), self.data.row_names()) else {
            return 0;
        };
        let (mut low, mut high) = (0, kinds.len());
        while low < high {
            let mid = low + (high - low) / 2;
            if (kinds.get(mid).0, names.get(mid)) < (kind.0, name) {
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

    pub fn condition(&self, id: ConditionId) -> ConditionProgram<'a> {
        let index = usize::from(id.0);
        let starts = self.data.condition_starts().unwrap_or_default();
        let words = self.data.condition_words().unwrap_or_default();
        let start = starts.get(index) as usize;
        let end = if index + 1 < starts.len() {
            starts.get(index + 1) as usize
        } else {
            words.len()
        };
        ConditionProgram {
            catalog: *self,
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
    fn data(&self) -> schemas::eu4::ModifierCatalog<'a> {
        self.catalog.data
    }

    pub fn kind(&self) -> ModifierSourceKind {
        self.data().row_kinds().unwrap().get(self.index)
    }

    /// The script identifier that a save refers to
    pub fn name(&self) -> &'a str {
        self.data().row_names().unwrap().get(self.index)
    }

    /// An idea (start 0, ideas 1 to 7, bonus 255), a technology level, a
    /// great project tier, or a center of trade level
    pub fn part(&self) -> u8 {
        self.data().row_parts().unwrap().get(self.index)
    }

    pub fn role(&self) -> ModifierRole {
        self.data().row_roles().unwrap().get(self.index)
    }

    pub fn scope(&self) -> ModifierScope {
        self.data().row_scopes().unwrap().get(self.index)
    }

    pub fn scale(&self) -> ModifierScale {
        self.data().row_scales().unwrap().get(self.index)
    }

    pub fn condition(&self) -> Option<ConditionId> {
        let id = self.data().row_conditions().unwrap().get(self.index);
        (id != 0).then_some(ConditionId(id))
    }

    /// The English name of the row, like the name of an idea
    pub fn label(&self) -> Option<&'a str> {
        let label = self.data().row_labels()?.get(self.index);
        (!label.is_empty()).then_some(label)
    }

    pub fn entries(&self) -> impl Iterator<Item = ModifierEntry> + use<'a> {
        let data = self.data();
        let starts = data.row_entry_starts().unwrap();
        let keys = data.entry_keys().unwrap();
        let values = data.entry_values().unwrap();
        let start = starts.get(self.index) as usize;
        let end = if self.index + 1 < starts.len() {
            starts.get(self.index + 1) as usize
        } else {
            keys.len()
        };
        (start..end).map(move |i| ModifierEntry {
            key: ModifierKeyId(keys.get(i)),
            value: values.get(i),
        })
    }

    /// The range and subject of the row's scale, when it has them
    pub fn scale_arg(&self) -> Option<ScaleArg<'a>> {
        let args = self.data().scale_args()?;
        let index =
            crate::game::binary_search_by(&args, |arg| (arg.row() as usize).cmp(&self.index))
                .ok()?;
        let arg = args.get(index);
        Some(ScaleArg {
            start: arg.start(),
            end: arg.end(),
            subject: arg.subject(),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScaleArg<'a> {
    /// In ten-thousandths
    pub start: i32,
    /// In ten-thousandths
    pub end: i32,
    /// The estate of a parliament issue or the culture of an assimilation
    /// bonus
    pub subject: Option<&'a str>,
}

/// The operand of a condition instruction, decoded by its op.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConditionOperand<'a> {
    None,
    /// The number of values that a logic op pops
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
    start: usize,
    end: usize,
}

impl<'a> ConditionProgram<'a> {
    pub fn is_empty(&self) -> bool {
        self.start == self.end
    }

    pub fn instructions(&self) -> impl Iterator<Item = ConditionInstruction<'a>> + use<'a> {
        let data = self.catalog.data;
        let words = data.condition_words().unwrap_or_default();
        let strings = data.condition_strings().unwrap_or_default();
        let numbers = data.condition_numbers().unwrap_or_default();
        (self.start..self.end).map(move |i| {
            let word = words.get(i);
            let op = ConditionOp((word >> 24) as u8);
            let operand = word & 0x00FF_FFFF;
            let operand = match op {
                ConditionOp::True
                | ConditionOp::False
                | ConditionOp::EnterOwner
                | ConditionOp::EnterCapital
                | ConditionOp::ExitScope => ConditionOperand::None,
                ConditionOp::And | ConditionOp::Or | ConditionOp::Not => {
                    ConditionOperand::Count(operand)
                }
                ConditionOp::ProvinceId
                | ConditionOp::Owns
                | ConditionOp::OwnsCoreProvince
                | ConditionOp::Controls
                | ConditionOp::HasDiscovered
                | ConditionOp::Capital => {
                    ConditionOperand::Province(ProvinceId::new(operand as i32))
                }
                op if is_numeric(op) => ConditionOperand::Number(numbers.get(operand as usize)),
                op if is_boolean(op) => ConditionOperand::None,
                _ => ConditionOperand::String(strings.get(operand as usize)),
            };
            ConditionInstruction { op, operand }
        })
    }
}

fn is_numeric(op: ConditionOp) -> bool {
    matches!(
        op,
        ConditionOp::Stability
            | ConditionOp::Prestige
            | ConditionOp::Legitimacy
            | ConditionOp::ArmyTradition
            | ConditionOp::NavyTradition
            | ConditionOp::ArmyProfessionalism
            | ConditionOp::Mercantilism
            | ConditionOp::Piety
            | ConditionOp::PatriarchAuthority
            | ConditionOp::Absolutism
            | ConditionOp::Development
            | ConditionOp::TotalDevelopment
            | ConditionOp::NumOfCities
            | ConditionOp::NumOfPorts
            | ConditionOp::Devastation
            | ConditionOp::IsYear
            | ConditionOp::Meritocracy
            | ConditionOp::PowerProjection
            | ConditionOp::AdmTech
            | ConditionOp::DipTech
            | ConditionOp::MilTech
            | ConditionOp::Adm
            | ConditionOp::Dip
            | ConditionOp::Mil
            | ConditionOp::EstateLoyalty
            | ConditionOp::EstateInfluence
    )
}

fn is_boolean(op: ConditionOp) -> bool {
    matches!(
        op,
        ConditionOp::Ai
            | ConditionOp::IsAtWar
            | ConditionOp::IsCapital
            | ConditionOp::IsEmperor
            | ConditionOp::IsEmperorOfChina
            | ConditionOp::IsElector
            | ConditionOp::IsPartOfHre
            | ConditionOp::IsSubject
            | ConditionOp::IsRevolutionary
            | ConditionOp::IsReligionReformed
            | ConditionOp::IsExcommunicated
            | ConditionOp::IsGreatPower
            | ConditionOp::IsMonarchLeader
            | ConditionOp::HasOwnerReligion
            | ConditionOp::HasOwnerCulture
            | ConditionOp::HasOwnerAcceptedCulture
            | ConditionOp::HasPort
            | ConditionOp::IsCity
            | ConditionOp::IsState
            | ConditionOp::IsIsland
            | ConditionOp::HreReligionLocked
            | ConditionOp::NormalOrHistoricalNations
            | ConditionOp::IsFederationNation
            | ConditionOp::RevolutionTargetExists
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::Game;

    /// The catalog of 1.37, or None to skip a test without game data that
    /// has a catalog, unless `PDX_REQUIRE_TEST_ASSETS=1`
    fn catalog() -> Option<ModifierCatalog<'static>> {
        let catalog = Game::from_flatbuffer(eu4game_data::game_data(37)).modifiers();
        if catalog.is_none() && std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1") {
            panic!("EU4 1.37 game data has no modifier catalog");
        } else if catalog.is_none() {
            eprintln!("skipped: EU4 1.37 game data has no modifier catalog");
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
                let name = x.op.variant_name().unwrap();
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
            "HasGovernmentAttribute:enables_aristocratic_idea_group"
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
             HasGovernmentAttribute:has_halved_absolutism_reduction_gov Or(3)"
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

        // A province scope like `1361 = { has_merchant = ROOT }` is unsupported
        assert_eq!(
            program(catalog.condition(row.condition().unwrap())),
            "NumOfPorts>=10000 EnterCapital Continent:asia ExitScope Not(1) EnterCapital \
             Continent:oceania ExitScope Not(1) HasDiscovered#1460 NumOfPorts>=40000 \
             HasIdea:quest_for_the_new_world Unsupported:1361 Unsupported:1343 Unsupported:504 \
             Unsupported:1340 Or(4) And(7)"
        );
    }

    #[test]
    fn province_climate() {
        if catalog().is_none() {
            return;
        }
        let game = Game::from_flatbuffer(eu4game_data::game_data(37));
        let climate = |id| game.get_province(&ProvinceId::new(id)).unwrap().climate;
        assert_eq!(climate(1), schemas::eu4::Climate::Temperate);
        assert_eq!(climate(1164), schemas::eu4::Climate::Tropical);
        assert_eq!(climate(427), schemas::eu4::Climate::Arid);
        assert_eq!(climate(1034), schemas::eu4::Climate::Arctic);
    }
}
