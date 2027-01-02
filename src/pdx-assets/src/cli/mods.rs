use crate::asset_source::Release;
use crate::{Game, GameFiles, ModSource, Source};
use anyhow::{Context, Result};
use clap::Args;
use std::path::{Path, PathBuf};

/// A mod on top of the game source
#[derive(Args, Debug)]
pub struct ModArgs {
    /// ID of a mod that the source has on top of the game, which names the
    /// output: the mod's name without spaces and punctuation, like antebellum
    /// for Ante Bellum
    #[clap(long = "mod", value_parser = parse_id)]
    id: Option<String>,

    /// Directory of the mod, to put on top of the source. Repeat for submods,
    /// in load order. A bundle of the mod already has its files.
    #[clap(long = "mod-dir", requires = "id")]
    dirs: Vec<PathBuf>,
}

fn parse_id(id: &str) -> Result<String, &'static str> {
    let valid =
        !id.is_empty() && (id.bytes()).all(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
    valid
        .then(|| id.to_string())
        .ok_or("use lowercase letters and digits")
}

impl ModArgs {
    /// The game to look for, given the one of `--game`. Only EU4 has mods.
    pub fn game(&self, game: Option<Game>) -> Result<Option<Game>> {
        match (&self.id, game) {
            (None, game) => Ok(game),
            (Some(_), None | Some(Game::Eu4)) => Ok(Some(Game::Eu4)),
            (Some(_), Some(game)) => anyhow::bail!("{game} has no support for mods"),
        }
    }

    /// The files of the source at `path`, with those of the mod on top
    pub fn files(&self, source: Source, path: &Path) -> Result<GameFiles> {
        if let Some(id) = &self.id {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            anyhow::ensure!(
                !self.dirs.is_empty() || name.starts_with(&format!("eu4-{id}-")),
                "{} is not a bundle of {id}, so its files need --mod-dir",
                path.display()
            );
        }
        let mods = self.dirs.iter().map(|dir| {
            Ok(ModSource {
                source: Source::open(dir)?,
                replace_paths: replace_paths(dir)?,
            })
        });
        GameFiles::new(source, mods.collect::<Result<_>>()?)
    }

    pub fn release(&self, version: String) -> Release {
        Release {
            version,
            mod_id: self.id.clone(),
        }
    }
}

/// The directories that a mod's descriptor replaces. The
/// descriptor is `descriptor.mod` in a Steam Workshop item, and the only
/// `.mod` file in a mod's repository.
fn replace_paths(mod_dir: &Path) -> Result<Vec<String>> {
    let mut descriptors = Vec::new();
    for entry in std::fs::read_dir(mod_dir)
        .with_context(|| format!("Failed to read mod directory: {}", mod_dir.display()))?
    {
        let path = entry?.path();
        if path.extension().is_some_and(|x| x == "mod") {
            descriptors.push(path);
        }
    }
    let descriptor = match descriptors.as_slice() {
        [descriptor] => descriptor,
        _ => descriptors
            .iter()
            .find(|x| x.file_name().is_some_and(|x| x == "descriptor.mod"))
            .with_context(|| format!("{} has no mod descriptor", mod_dir.display()))?,
    };
    let descriptor = std::fs::read(descriptor)?;
    let replace_path = regex::Regex::new(r#"(?m)^\s*replace_path\s*=\s*"([^"]+)""#)?;
    Ok(replace_path
        .captures_iter(&String::from_utf8_lossy(&descriptor))
        .map(|x| x[1].replace('\\', "/").trim_matches('/').to_string())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bundler::{AssetBundler, AssetManifest};

    #[test]
    fn a_bundle_of_a_mod_has_the_files_that_were_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        for (path, contents) in [
            ("game/common/a.txt", "game"),
            ("game/common/b.txt", "game"),
            ("game/common/replaced/d.txt", "game"),
            ("mod/descriptor.mod", "replace_path=\"common/replaced\""),
            ("mod/common/b.txt", "mod"),
            ("mod/common/c.txt", "mod"),
            ("submod/descriptor.mod", ""),
            ("submod/Common/C.TXT", "submod"),
        ] {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
        let args = |dirs| ModArgs {
            id: Some(String::from("anbennar")),
            dirs,
        };
        // As a compiler that has no use for a.txt, and asks for the spelling
        // of the game
        let compile = |files: &GameFiles| {
            let listed = files.list("common", &[".txt"]);
            let used = ["common/b.txt", "common/c.txt"].map(|x| files.read_to_string(x).unwrap());
            (listed, used)
        };
        let used = ["mod", "submod"].map(String::from);

        let layers = args(vec![path("mod"), path("submod")]);
        let source = Source::open(path("game")).unwrap();
        let layers = layers.files(source, &path("game")).unwrap();
        let all = ["common/a.txt", "common/b.txt", "Common/C.TXT"].map(String::from);
        assert_eq!(compile(&layers), (all.to_vec(), used.clone()));

        let bundle = path("eu4-anbennar-1.37.zip");
        let manifest = AssetManifest::new(String::from("1.37"), path("game"), layers.reads());
        AssetBundler::new(manifest, bundle.clone())
            .bundle(&layers)
            .unwrap();
        let bundled = args(vec![]);
        let files = bundled.files(Source::open(&bundle).unwrap(), &bundle);
        assert_eq!(compile(&files.unwrap()), (all[1..].to_vec(), used));

        // The game alone lacks the files of the mod
        let game = Source::open(path("game")).unwrap();
        bundled.files(game, &path("game")).unwrap_err();
    }
}
