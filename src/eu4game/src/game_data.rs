//! The game data of an EU4 version: the model that pdx-assets compiles and
//! [`crate::game::Game`] reads, and with the `game-install` feature, the
//! parsing of a game installation into it. Tables keyed by a string or id are
//! sorted by it for binary search.

mod condition;
#[cfg(feature = "game-install")]
pub mod game_install;

pub use condition::ConditionOperandKind;

use bitcode::{Decode, Encode};

macro_rules! model_enum {
    ($(#[$meta:meta])* $name:ident { $($(#[$vmeta:meta])* $variant:ident),* $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
        #[repr(u8)]
        pub enum $name {
            $($(#[$vmeta])* $variant),*
        }

        impl $name {
            pub const ENUM_VALUES: &'static [Self] = &[$(Self::$variant),*];

            pub fn from_u8(value: u8) -> Option<Self> {
                Self::ENUM_VALUES.get(usize::from(value)).copied()
            }

            pub fn variant_name(self) -> &'static str {
                match self {
                    $(Self::$variant => stringify!($variant)),*
                }
            }
        }
    };
}

model_enum! {
    ProvinceKind {
        Land,
        Ocean,
        Lake,
        Wasteland,
    }
}

model_enum! {
    /// The climate of map/climate.txt. Each climate but temperate is also the
    /// name of a static modifier.
    Climate {
        Temperate,
        Tropical,
        Arid,
        Arctic,
    }
}

model_enum! {
    LandUnitKind {
        Infantry,
        Cavalry,
        Artillery,
    }
}

model_enum! {
    NavalUnitKind {
        HeavyShip,
        LightShip,
        Galley,
        Transport,
    }
}

model_enum! {
    /// The game feature that a modifier source belongs to. Its name is the script
    /// identifier that a save refers to.
    ModifierSourceKind {
        StaticModifier,
        EventModifier,
        TriggeredModifier,
        ProvinceTriggeredModifier,
        /// An idea group: the start (traditions), each idea in unlock order, and
        /// the bonus (ambition).
        Idea,
        CustomIdea,
        Policy,
        EstatePrivilege,
        Estate,
        EstateCrownLand,
        GovernmentReform,
        GovernmentRank,
        /// A power of a government mechanic, like `russian_administrative_rule`.
        GovernmentMechanic,
        GreatProject,
        Religion,
        ReligiousSchool,
        ChurchAspect,
        PersonalDeity,
        FetishistCult,
        Guru,
        GuruTeaching,
        OrthodoxIcon,
        ReligiousReform,
        Fervor,
        Isolationism,
        DefenderOfFaith,
        /// The modifiers of revolutionary zeal, `revolutionary_zeal`, at 100 zeal
        Revolution,
        Advisor,
        RulerPersonality,
        LeaderPersonality,
        AncestorPersonality,
        AgeAbility,
        Institution,
        /// A technology category (adm, dip, mil): one row per level.
        Technology,
        Building,
        TradeGood,
        Terrain,
        CenterOfTrade,
        StateEdict,
        HolyOrder,
        TradeCompanyInvestment,
        TradingPolicy,
        ParliamentIssue,
        Faction,
        Disaster,
        Decree,
        GoldenBull,
        Hegemon,
        SubjectTypeUpgrade,
        ImperialReform,
        FederationAdvancement,
        FlagshipModification,
        NavalDoctrine,
        Professionalism,
        MercenaryCompany,
        NativeAdvancement,
        /// A papal council position: `harsh`, `neutral`, or `concilatory`
        CouncilPosition,
        /// A papal council concession, with a Harsh and a Conciliatory row
        CouncilConcession,
        /// The bonus for having harmonized with a religion or religion group,
        /// copied from the modifier that the religion names, which is the subject
        HarmonizedReligion,
        /// A type of subject nation, with a Subject row for each `modifier_subject`
        /// and an Overlord row for each `modifier_overlord`, and a ToOverlord row
        /// with its `forcelimit_to_overlord`. The other keys by which an
        /// overlord gets something are left out, like `forcelimit_bonus` before
        /// 1.33 and `gives_daimyo_bonuses`. The conditions of both are on the
        /// subject nation. Copied from the modifiers that the type names, which
        /// are the subjects of the rows.
        SubjectType,
        /// A culture group. It has no rows, only a number.
        CultureGroup,
    }
}

model_enum! {
    /// What the entries of a row modify.
    ModifierScope {
        /// Not stated by the script: an event modifier applies to whatever the
        /// save attaches it to, and a conditional modifier of a great project can
        /// mix keys for its province with keys for the country
        Any,
        Country,
        /// The province that has the source
        Province,
        /// Each province in the area of the source
        Area,
        /// Each province in the region of the source
        Region,
        /// Each province in the state of the source
        State,
        /// Each province in the trade node of the source
        TradeNode,
        /// Only the units that the source applies to, like special regiments,
        /// mercenaries, or a flagship. When the modifiers of any kind of source
        /// are flagged with `is_<unit>_modifier`, the row's subject names the
        /// unit, like `janissary` or `mercenary`.
        Unit,
    }
}

model_enum! {
    /// The part of a source that a row comes from, when a source has more than
    /// one kind of part.
    ModifierRole {
        Base,
        /// Idea group traditions
        Start,
        /// Idea group ambition
        Bonus,
        /// A religion as the secondary religion of a syncretic country
        Secondary,
        /// A technology category when the country is ahead of time in it
        AheadOfTime,
        Happy,
        Neutral,
        Angry,
        /// A trade good bonus to the country that trades in it
        TradingIn,
        Emperor,
        Member,
        Elector,
        Overlord,
        Subject,
        /// A hegemony at its maximum
        Max,
        /// Trade company provinces in the area of an investment
        CompanyArea,
        /// Trade company provinces in the region of an investment
        CompanyRegion,
        /// The investor's trade company provinces in the region of an investment
        OwnerCompanyRegion,
        /// Countries with a merchant in the trade node
        MerchantCountries,
        /// A defender of the faith bonus for countries of the same faith
        SameFaith,
        /// A government reform bonus for a culture group that the country
        /// assimilated, named by the row's subject
        Assimilation,
        /// A council concession taken harshly
        Harsh,
        /// A council concession taken conciliatorily
        Conciliatory,
        /// The modifiers of the base `manufactory` building, which a building with
        /// a list of manufactory goods and no modifiers of its own has. Inferred
        /// from the script: the game does not state the inheritance.
        Manufactory,
        /// A side of the states general of a reform, like the statists, which is
        /// the subject. Parts are the sides in the order of the script.
        StatesGeneral,
        /// What a subject type gives the overlord of the subject's own stats, like
        /// the share of its land force limit: not modifiers of either
        ToOverlord,
    }
}

model_enum! {
    /// How the entries of a row scale. With None, each value applies as is.
    ModifierScale {
        None,
        /// The skill of the advisor
        AdvisorSkill,
        /// The level of a custom idea
        CustomIdeaLevel,
        /// The influence of the estate, as a fraction of 100
        EstateInfluence,
        /// The loyalty of the estate, as a fraction of 100
        EstateLoyalty,
        /// The share of land that the estate owns
        EstateLandShare,
        /// A government mechanic power, from nothing at the start of the scale arg
        /// to full at its end. The start may be above the end.
        GovernmentPower,
        /// As GovernmentPower, but from full at the start to nothing at the end
        GovernmentPowerReverse,
        /// Unscaled, while a government mechanic power is within the scale arg's
        /// range
        GovernmentPowerRange,
        /// Unscaled, while the crown land share is within the scale arg's range
        CrownLand,
        /// The progress of a hegemony
        Hegemony,
        /// The number of princes in the empire
        PerPrince,
        /// A static modifier, which the game applies and scales by its own rules:
        /// the source name identifies them, like `prestige` (scaled by prestige),
        /// `legitimacy` (by legitimacy - 50) or `local_autonomy_multiplicative`.
        Engine,
    }
}

model_enum! {
    /// The scope that a condition program starts in.
    ConditionScope {
        Country,
        Province,
        /// An advisor, whose owner is the country that employs it
        Advisor,
    }
}

model_enum! {
    /// A condition program is a sequence of instructions for a stack machine:
    /// an op and a 24 bit operand. An atom pushes true, false, or unknown.
    /// ConditionOp::operand_kind in game_data/condition.rs lists the first and last
    /// atom of each kind of operand.
    ConditionOp {
        // Start of control ops
        True,
        False,
        /// Pop operand values and push their conjunction
        And,
        /// Pop operand values and push their disjunction
        Or,
        /// Pop operand values and push true when none of them is true
        Not,
        /// A trigger that is not modeled. The operand is its name. Push unknown
        Unsupported,
        /// Evaluate the following atoms in the scope of the owner of the current
        /// scope: the owner of a province, or the employer of an advisor
        EnterOwner,
        /// Evaluate the following atoms in the capital of the country
        EnterCapital,
        /// Return to the scope before the last Enter
        ExitScope,
        /// A string operand for the next op, as the estate of EstateLoyalty
        StringArg,
        // Start of quantifiers. The operand is how many of the words that follow
        // are the body. Evaluate the body in each of a set of scopes, and push
        // whether it is true in any
        /// The countries that exist, or that the country of the program knows
        AnyCountry,
        /// The provinces of the world
        AnyProvince,
        /// The crusade target, if any, of the religion of the program's country
        CrusadeTarget,
        /// The overlord, if any, of the country in scope
        Overlord,
        /// The subjects of the country in scope
        AnySubject,
        /// The allies of the country in scope
        AnyAlly,
        /// The provinces that the country in scope owns
        AnyOwnedProvince,
        // Start of string atoms. The operand indexes condition strings. The string
        // ROOT is the country of the program, or its religion for Religion
        HasDlc,
        Tag,
        WasTag,
        HasCountryFlag,
        HasGlobalFlag,
        HasProvinceFlag,
        HasGovernmentMechanic,
        HasReform,
        Government,
        Religion,
        ReligionGroup,
        SecondaryReligion,
        DominantReligion,
        PrimaryCulture,
        Culture,
        CultureGroup,
        TechnologyGroup,
        HasIdea,
        HasIdeaGroup,
        FullIdeaGroup,
        HasEstate,
        HasEstatePrivilege,
        HasCountryModifier,
        HasProvinceModifier,
        MissionCompleted,
        CurrentAge,
        Continent,
        Region,
        Superregion,
        Area,
        TradeGoods,
        HasBuilding,
        HasChurchAspect,
        HasPersonalDeity,
        HasInstitution,
        IsInstitutionEnabled,
        IsReligionEnabled,
        HreReligion,
        HreReformPassed,
        HasHarmonizedWith,
        ControlledBy,
        OwnedBy,
        NationalFocus,
        HasClimate,
        AcceptedCulture,
        SecondaryReligionGroup,
        IsSubjectOfType,
        /// At war with a country
        WarWith,
        /// In a truce with a country
        TruceWith,
        /// In a war in which a country is on the side of the defenders
        WarDefender,
        // Start of province atoms. The operand is a province id
        ProvinceId,
        Owns,
        OwnsCoreProvince,
        Controls,
        HasDiscovered,
        Capital,
        // Start of boolean atoms, which have no operand
        Ai,
        IsAtWar,
        IsCapital,
        IsEmperor,
        IsEmperorOfChina,
        IsElector,
        IsPartOfHre,
        IsSubject,
        IsRevolutionary,
        IsReligionReformed,
        IsExcommunicated,
        IsGreatPower,
        IsMonarchLeader,
        HasOwnerReligion,
        HasOwnerCulture,
        HasOwnerAcceptedCulture,
        HasPort,
        IsCity,
        IsState,
        IsIsland,
        HreReligionLocked,
        NormalOrHistoricalNations,
        IsFederationNation,
        RevolutionTargetExists,
        Exists,
        // Start of numeric atoms. The operand indexes condition numbers, and the
        // atom is true when the value is at least the number
        Stability,
        Prestige,
        Legitimacy,
        ArmyTradition,
        NavyTradition,
        ArmyProfessionalism,
        Mercantilism,
        Piety,
        PatriarchAuthority,
        Absolutism,
        Development,
        TotalDevelopment,
        NumOfCities,
        NumOfPorts,
        Devastation,
        IsYear,
        Meritocracy,
        PowerProjection,
        AdmTech,
        DipTech,
        MilTech,
        /// The skills of the ruler
        Adm,
        Dip,
        Mil,
        /// Preceded by the estate as a StringArg
        EstateLoyalty,
        /// Preceded by the estate as a StringArg
        EstateInfluence,
        /// The development of a subject as a fraction of its overlord's
        DevelopmentOfOverlordFraction,
        /// From 0 to 1
        LandMaintenance,
    }
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct Game<'a> {
    pub countries: Vec<Country<'a>>,
    /// Includes placeholder provinces found in save files
    pub total_provinces: u32,
    pub provinces: Vec<Province>,
    pub localization: Vec<EntryString<'a>>,
    pub areas: Vec<EntryU16List<'a>>,
    pub regions: Vec<EntryStringList<'a>>,
    pub superregions: Vec<EntryStringList<'a>>,
    pub continents: Vec<EntryU16List<'a>>,
    pub culture_groups: Vec<EntryStringList<'a>>,
    pub trade_companies: Vec<EntryString<'a>>,
    pub personalities: Vec<EntryString<'a>>,
    pub advisors: Vec<EntryString<'a>>,
    pub religions: Vec<Religion<'a>>,
    pub land_units: Vec<LandUnit<'a>>,
    pub naval_units: Vec<NavalUnit<'a>>,
    /// Terrain keys of map/terrain.txt, indexed by [`Province::terrain`]
    pub terrain: Vec<&'a str>,
    pub modifiers: ModifierCatalog<'a>,
}

impl<'a> Game<'a> {
    pub fn decode(data: &'a [u8]) -> Result<Self, bitcode::Error> {
        bitcode::decode(data)
    }

    pub fn encode(&self) -> Vec<u8> {
        bitcode::encode(self)
    }
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct Country<'a> {
    pub tag: &'a str,
    pub name: &'a str,
    pub adjective: &'a str,
    pub culturegfx: &'a str,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct Province {
    pub id: u16,
    /// An index of [`Game::terrain`], for land provinces
    pub terrain: Option<u8>,
    pub province_is_on_an_island: bool,
    pub center_x: u16,
    pub center_y: u16,
    pub climate: Climate,
    pub has_port: bool,
    pub kind: ProvinceKind,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct EntryU16List<'a> {
    pub key: &'a str,
    pub value: Vec<u16>,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct EntryString<'a> {
    pub key: &'a str,
    pub value: &'a str,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct EntryStringList<'a> {
    pub key: &'a str,
    pub value: Vec<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct Religion<'a> {
    pub key: &'a str,
    pub group: &'a str,
    pub name: &'a str,
    pub allowed_conversion: Vec<&'a str>,
    pub negotiate_convert_on_dominant_religion: bool,
    pub force_convert_on_break: bool,
    pub color: [u8; 3],
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct LandUnit<'a> {
    pub name: &'a str,
    pub kind: LandUnitKind,
    pub maneuver: u8,
    pub offensive_morale: u8,
    pub defensive_morale: u8,
    pub offensive_fire: u8,
    pub defensive_fire: u8,
    pub offensive_shock: u8,
    pub defensive_shock: u8,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct NavalUnit<'a> {
    pub name: &'a str,
    pub kind: NavalUnitKind,
    pub hull_size: u8,
    pub base_cannons: u8,
    pub blockade: u8,
    pub sail_speed: f32,
    pub sailors: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Encode, Decode)]
pub struct ModifierScaleArg {
    pub row: u32,
    pub start: i32,
    pub end: i32,
}

#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct ModifierNumbering<'a> {
    pub kind: ModifierSourceKind,
    pub names: Vec<&'a str>,
}

/// Every source of modifiers in the game's script as parallel columns of
/// rows, sorted by (kind, name, part), with their entries and conditions.
#[derive(Debug, Clone, PartialEq, Encode, Decode)]
pub struct ModifierCatalog<'a> {
    pub keys: Vec<&'a str>,
    pub key_labels: Vec<&'a str>,
    pub subjects: Vec<&'a str>,
    pub row_kinds: Vec<ModifierSourceKind>,
    pub row_names: Vec<&'a str>,
    pub row_parts: Vec<u8>,
    pub row_roles: Vec<ModifierRole>,
    pub row_scopes: Vec<ModifierScope>,
    pub row_scales: Vec<ModifierScale>,
    pub row_conditions: Vec<u16>,
    pub row_entry_starts: Vec<u32>,
    pub row_labels: Vec<&'a str>,
    pub row_subjects: Vec<u16>,
    pub entry_keys: Vec<u16>,
    pub entry_values: Vec<i32>,
    pub scale_args: Vec<ModifierScaleArg>,
    pub condition_starts: Vec<u32>,
    pub condition_scopes: Vec<ConditionScope>,
    pub condition_ops: Vec<ConditionOp>,
    pub condition_operands: Vec<u32>,
    pub condition_strings: Vec<&'a str>,
    pub condition_numbers: Vec<i32>,
    pub numberings: Vec<ModifierNumbering<'a>>,
}
