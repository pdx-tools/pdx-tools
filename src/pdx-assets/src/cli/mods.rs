use crate::asset_source::Release;
use crate::{FileProvider, Game, LayeredProvider, create_provider};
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

    pub fn provider(&self, source: &Path) -> Result<Box<dyn FileProvider>> {
        let game = create_provider(source)
            .with_context(|| format!("Failed to create provider for: {}", source.display()))?;
        let Some(id) = &self.id else {
            return Ok(game);
        };
        let name = source.file_name().unwrap_or_default().to_string_lossy();
        anyhow::ensure!(
            !self.dirs.is_empty() || name.starts_with(&format!("eu4-{id}-")),
            "{} is not a bundle of {id}, so its files need --mod-dir",
            source.display()
        );
        // A bundle of a mod is also layered. Its paths have the case that the
        // mod gave them, and its files must sort as they did.
        Ok(Box::new(LayeredProvider::new(game, &self.dirs)?))
    }

    pub fn release(&self, version: String) -> Release {
        Release {
            version,
            mod_id: self.id.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::FileAccessTracker;
    use crate::bundler::{AssetBundler, AssetManifest};

    #[test]
    fn a_bundle_of_a_mod_has_what_its_directories_had() {
        let dir = tempfile::tempdir().unwrap();
        let path = |name: &str| dir.path().join(name);
        for (path, contents) in [
            ("game/common/a.txt", "game"),
            ("game/common/b.txt", "game"),
            ("mod/descriptor.mod", ""),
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
        let contents = |provider: &dyn FileProvider| -> Vec<_> {
            let files = provider.walk_directory("common", &[".txt"]).unwrap();
            (files.into_iter())
                .map(|path| (provider.read_to_string(&path).unwrap(), path))
                .collect()
        };
        let expected = [
            ("game", "common/a.txt"),
            ("mod", "common/b.txt"),
            ("submod", "Common/C.TXT"),
        ]
        .map(|(contents, path)| (contents.to_string(), path.to_string()));

        let layers = args(vec![path("mod"), path("submod")]);
        let layers = FileAccessTracker::new(layers.provider(&path("game")).unwrap());
        assert_eq!(contents(&layers), expected);

        let bundle = path("eu4-anbennar-1.37.zip");
        let files = layers.get_accessed_files();
        let manifest = AssetManifest::new(String::from("1.37"), path("game"), files);
        AssetBundler::new(manifest, bundle.clone())
            .bundle(&layers)
            .unwrap();
        let bundled = args(vec![]);
        assert_eq!(contents(&bundled.provider(&bundle).unwrap()), expected);

        // The game alone lacks the files of the mod
        assert!(bundled.provider(&path("game")).is_err());
    }
}
