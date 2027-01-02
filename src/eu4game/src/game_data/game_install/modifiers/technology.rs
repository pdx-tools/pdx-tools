//! The technologies of an installation, apart from the files that lay them
//! out: technology groups, and the table of levels of each category.

use super::sources::{named, scalar};
use super::{INCOMPLETE, parse, read_dir};
use crate::game_data::game_install::GameFileSource;
use anyhow::Context as _;
use jomini::text::syntax::Block;

/// A technology group, like `western`
pub struct Group {
    pub name: String,
    /// Whether its countries are primitive, like those of `andean`
    pub primitive: bool,
}

/// The technology groups
pub fn groups<P: GameFileSource + ?Sized>(fs: &P) -> anyhow::Result<Vec<Group>> {
    let path = "common/technology.txt";
    let data = fs
        .read_file(path)
        .with_context(|| format!("no {path}: {INCOMPLETE}"))?;
    let technology = parse(fs, path, &data)?;
    let groups = technology
        .ast()
        .get(b"groups")
        .and_then(|f| f.value()?.as_block())
        .context("no technology groups")?;
    let groups = named(groups).map(|(name, block)| Group {
        name,
        primitive: scalar(block, b"is_primitive").as_deref() == Some("yes"),
    });
    Ok(groups.collect())
}

/// The monarch power that a technology category is researched with
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MonarchPower {
    Adm,
    Dip,
    Mil,
}

impl MonarchPower {
    /// The power as keys name it, like `adm` in `adm_tech_cs_3_name`
    pub fn key(self) -> &'static str {
        match self {
            MonarchPower::Adm => "adm",
            MonarchPower::Dip => "dip",
            MonarchPower::Mil => "mil",
        }
    }

    fn parse(text: &[u8]) -> Option<Self> {
        match text.to_ascii_uppercase().as_slice() {
            b"ADM" => Some(MonarchPower::Adm),
            b"DIP" => Some(MonarchPower::Dip),
            b"MIL" => Some(MonarchPower::Mil),
            _ => None,
        }
    }
}

/// A level of a technology category
pub struct Level<'t, 'a>(Block<'t, 'a>);

impl<'t, 'a> Level<'t, 'a> {
    /// The scalar fields that may be modifiers, as keys and values: those
    /// that do not describe the level, like its year
    pub fn values(&self) -> impl Iterator<Item = (&'a [u8], &'a [u8])> + use<'t, 'a> {
        self.0.fields().filter_map(|field| {
            let key = field.key().as_bytes();
            let value = field.value()?.as_scalar_token()?.as_bytes();
            (!matches!(key, b"year" | b"sprite_level")).then_some((key, value))
        })
    }
}

/// The technologies of a category, like administrative technology
pub struct Table<'t, 'a> {
    pub power: MonarchPower,
    /// The modifiers of a country ahead of its time in the category
    pub ahead_of_time: Option<Block<'t, 'a>>,
    /// The levels, from level 0
    pub levels: Vec<Level<'t, 'a>>,
}

/// Call `f` with the table of each technology category
pub fn tables<P: GameFileSource + ?Sized>(
    fs: &P,
    mut f: impl FnMut(Table<'_, '_>) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    for (path, data) in read_dir(fs, "common/technologies")? {
        let parse = parse(fs, &path, &data)?;
        let root = parse.ast();
        // A blank file, or one that is all comments
        if root.fields().next().is_none() {
            continue;
        }
        let power = root
            .get(b"monarch_power")
            .and_then(|f| f.value()?.as_scalar_token())
            .and_then(|x| MonarchPower::parse(x.as_bytes()))
            .with_context(|| format!("{path}: no monarch_power of ADM, DIP or MIL"))?;
        let ahead_of_time = root
            .get(b"ahead_of_time")
            .and_then(|f| f.value()?.as_block());
        let levels = root
            .fields()
            .filter(|field| field.key_is(b"technology"))
            .filter_map(|field| Some(Level(field.value()?.as_block()?)));
        f(Table {
            power,
            ahead_of_time,
            levels: levels.collect(),
        })?;
    }
    Ok(())
}
