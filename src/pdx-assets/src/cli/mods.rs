use crate::{FileProvider, LayeredProvider, create_provider};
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
    pub fn is_mod(&self) -> bool {
        self.id.is_some()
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

    /// The name of the compiled release: `1.37`, or `anbennar-1.37` for a mod
    pub fn release(&self, version: &str) -> String {
        match &self.id {
            Some(id) => format!("{id}-{version}"),
            None => version.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_source_without_the_files_of_the_mod_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let args = ModArgs {
            id: Some(String::from("anbennar")),
            dirs: Vec::new(),
        };
        for (source, has_mod) in [("eu4-1.37", false), ("eu4-anbennar-1.37", true)] {
            let source = dir.path().join(source);
            std::fs::create_dir(&source).unwrap();
            assert_eq!(args.provider(&source).is_ok(), has_mod, "{source:?}");
        }
    }
}
