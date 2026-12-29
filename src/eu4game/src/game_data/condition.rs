//! Conditions: the trigger blocks of the game's script as trees.

use bitcode::{Decode, Encode};

/// A node of a condition, which is a tree in reading order. A group holds how
/// many of the nodes that follow it are below it, at any depth, so `ai = yes
/// NOT = { is_at_war = yes }` is `All(3) Flag(Ai) None(1) Flag(IsAtWar)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum ConditionNode<S> {
    Always(bool),
    /// A trigger that is not modeled, by name
    Unsupported(S),
    /// True when every child is
    All(u32),
    /// True when a child is
    Any(u32),
    /// True when no child is, like the script's `NOT`
    None(u32),
    /// True when its one child is in any of the scopes of a relation
    In(Relation, u32),
    Flag(FlagTrigger),
    Name(NameTrigger, S),
    /// `Name` with that of ROOT, the country that the condition starts at, like
    /// its religion for `religion = ROOT`
    NameOfRoot(NameTrigger),
    Province(ProvinceTrigger, u16),
    /// True when the number is at least this, in ten-thousandths
    AtLeast(NumberTrigger, i32),
    /// True when the loyalty of an estate is at least this, in ten-thousandths
    EstateLoyalty(S, i32),
}

impl<S> ConditionNode<S> {
    /// How many of the nodes that follow are below it
    fn descendants(&self) -> usize {
        match *self {
            Self::All(n) | Self::Any(n) | Self::None(n) | Self::In(_, n) => n as usize,
            _ => 0,
        }
    }

    pub fn as_deref(&self) -> ConditionNode<&S::Target>
    where
        S: std::ops::Deref,
    {
        match self {
            Self::Always(x) => ConditionNode::Always(*x),
            Self::Unsupported(name) => ConditionNode::Unsupported(name),
            Self::All(n) => ConditionNode::All(*n),
            Self::Any(n) => ConditionNode::Any(*n),
            Self::None(n) => ConditionNode::None(*n),
            Self::In(relation, n) => ConditionNode::In(*relation, *n),
            Self::Flag(x) => ConditionNode::Flag(*x),
            Self::Name(x, name) => ConditionNode::Name(*x, name),
            Self::NameOfRoot(x) => ConditionNode::NameOfRoot(*x),
            Self::Province(x, id) => ConditionNode::Province(*x, *id),
            Self::AtLeast(x, number) => ConditionNode::AtLeast(*x, *number),
            Self::EstateLoyalty(estate, number) => ConditionNode::EstateLoyalty(estate, *number),
        }
    }
}

/// The trees that follow each other in nodes, like the children of a group
pub fn condition_trees<S>(
    mut nodes: &[ConditionNode<S>],
) -> impl Iterator<Item = &[ConditionNode<S>]> {
    std::iter::from_fn(move || {
        let (tree, rest) = nodes.split_at(1 + nodes.first()?.descendants());
        nodes = rest;
        Some(tree)
    })
}

/// The scopes that a scope leads to
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum Relation {
    /// The owner of a province, or the employer of an advisor
    Owner,
    /// The capital of a country
    Capital,
    /// The overlord of a country, if any
    Overlord,
    Subject,
    Ally,
    OwnedProvince,
    /// The target, if any, of the crusade of the religion of a country
    CrusadeTarget,
    /// The countries that exist, or that a country knows
    Country,
    /// The provinces of the world
    Province,
}

/// What is true or false of a scope
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum FlagTrigger {
    Ai,
    IsAtWar,
    IsCapital,
    IsEmperor,
    IsEmperorOfChina,
    IsElector,
    IsPartOfHre,
    IsSubject,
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
    RevolutionTargetExists,
    Exists,
}

/// What is compared with a name
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum NameTrigger {
    HasDlc,
    Tag,
    WasTag,
    HasCountryFlag,
    HasProvinceFlag,
    HasGovernmentMechanic,
    HasReform,
    Government,
    Religion,
    ReligionGroup,
    SecondaryReligion,
    SecondaryReligionGroup,
    DominantReligion,
    PrimaryCulture,
    AcceptedCulture,
    Culture,
    CultureGroup,
    TechnologyGroup,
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
    HreReformPassed,
    ControlledBy,
    OwnedBy,
    NationalFocus,
    HasClimate,
    IsSubjectOfType,
    /// At war with a country
    WarWith,
    /// In a truce with a country
    TruceWith,
    /// In a war in which a country is on the side of the defenders
    WarDefender,
}

/// What is asked of a province by its id
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum ProvinceTrigger {
    ProvinceId,
    Owns,
    OwnsCoreProvince,
    Controls,
    Capital,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Encode, Decode)]
pub enum NumberTrigger {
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
    /// The development of a subject as a fraction of its overlord's
    DevelopmentOfOverlordFraction,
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
    /// From 0 to 1
    LandMaintenance,
}

/// Nodes as text, like `All(Tag:FRA, None(Stability>=10000))`
#[cfg(test)]
pub(crate) fn condition_text<S: std::fmt::Display>(nodes: &[ConditionNode<S>]) -> String {
    let trees = condition_trees(nodes).map(|tree| {
        let children = condition_text(&tree[1..]);
        match &tree[0] {
            ConditionNode::Always(x) => x.to_string(),
            ConditionNode::Unsupported(x) => format!("Unsupported:{x}"),
            ConditionNode::All(_) => format!("All({children})"),
            ConditionNode::Any(_) => format!("Any({children})"),
            ConditionNode::None(_) => format!("None({children})"),
            ConditionNode::In(relation, _) => format!("{relation:?}({children})"),
            ConditionNode::Flag(x) => format!("{x:?}"),
            ConditionNode::Name(x, name) => format!("{x:?}:{name}"),
            ConditionNode::NameOfRoot(x) => format!("{x:?}:ROOT"),
            ConditionNode::Province(x, id) => format!("{x:?}#{id}"),
            ConditionNode::AtLeast(x, number) => format!("{x:?}>={number}"),
            ConditionNode::EstateLoyalty(x, number) => format!("EstateLoyalty:{x}>={number}"),
        }
    });
    trees.collect::<Vec<_>>().join(", ")
}
