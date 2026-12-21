//! The technologies of an installation, apart from the files that lay them
//! out: technology groups, and the table of levels of each category.

use super::sources::{decode, named, scalar};
use super::{INCOMPLETE, parse, read_dir};
use crate::game_data::game_install::GameFileSource;
use anyhow::Context as _;
use jomini::text::syntax::Block;

/// The technology groups, like `western`, whose countries are primitive
pub fn primitive_groups<P: GameFileSource + ?Sized>(fs: &P) -> anyhow::Result<Vec<String>> {
    let path = "common/technology.txt";
    let data = fs
        .read_file(path)
        .with_context(|| format!("no {path}: {INCOMPLETE}"))?;
    let technology = parse(path, &data)?;
    let groups = technology
        .ast()
        .get(b"groups")
        .and_then(|f| f.value()?.as_block())
        .context("no technology groups")?;
    let primitive = named(groups)
        .filter(|(_, block)| scalar(*block, b"is_primitive").as_deref() == Some("yes"))
        .map(|(group, _)| group);
    Ok(primitive.collect())
}

/// The technologies of a category, like administrative technology
pub struct Table<'t, 'a> {
    /// The monarch power of the category in lowercase, like `adm`
    pub category: String,
    /// The modifiers of a country ahead of its time in the category
    pub ahead_of_time: Option<Block<'t, 'a>>,
    /// The levels, from level 0
    pub levels: Vec<Block<'t, 'a>>,
}

/// Call `f` with the table of each technology category
pub fn tables<P: GameFileSource + ?Sized>(
    fs: &P,
    mut f: impl FnMut(Table<'_, '_>) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    for (path, data) in read_dir(fs, "common/technologies")? {
        let parse = parse(&path, &data)?;
        let root = parse.ast();
        let category = root
            .get(b"monarch_power")
            .and_then(|f| f.value()?.as_scalar_token())
            .map(|x| decode(x.as_bytes()).to_lowercase())
            .unwrap_or_else(|| {
                let stem = path.rsplit('/').next().unwrap_or(&path);
                stem.trim_end_matches(".txt").to_string()
            });
        let ahead_of_time = root
            .get(b"ahead_of_time")
            .and_then(|f| f.value()?.as_block());
        let levels = root
            .fields()
            .filter(|field| field.key_is(b"technology"))
            .filter_map(|field| field.value()?.as_block());
        f(Table {
            category,
            ahead_of_time,
            levels: levels.collect(),
        })?;
    }
    Ok(())
}
