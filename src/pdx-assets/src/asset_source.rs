use crate::{FileProvider, Game, create_provider, steam};
use anyhow::{Context, Result};
use regex::bytes::Regex;
use std::fmt;
use std::path::{Path, PathBuf};

/// A compiled version of a game, or of a mod for it
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    /// The asset version of the game, like `1.37`
    pub version: String,
    pub mod_id: Option<String>,
}

/// The name of the release's directory and bundle: `1.37`, or `anbennar-1.37`
/// for a mod
impl fmt::Display for Release {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if let Some(id) = &self.mod_id {
            write!(f, "{id}-")?;
        }
        f.write_str(&self.version)
    }
}

/// The game sources of a command: the supplied path, or else the installed
/// games. `game` skips the detection for a path, and selects one installation.
pub fn find_sources(path: Option<&Path>, game: Option<Game>) -> Result<Vec<(Game, PathBuf)>> {
    if let Some(path) = path {
        let game = match game {
            Some(game) => game,
            None => Game::detect(&create_provider(path)?)?,
        };
        return Ok(vec![(game, path.to_owned())]);
    }

    let games = match game {
        Some(game) => steam::installed_games(&[game])?,
        None => steam::installed_games(&Game::WITH_ASSET_PIPELINE)?,
    };
    anyhow::ensure!(
        !games.is_empty(),
        "No installation was found. Supply a game directory or an asset bundle"
    );
    Ok(games)
}

/// Convert a game version (for example `v1.37.5.0`) to the asset version
/// (`1.37`). The asset version is also an output directory name, thus reject
/// all values that are not numeric.
pub fn asset_version(version: &str) -> Result<String> {
    let parts: Vec<_> = version.trim().trim_start_matches('v').split('.').collect();
    anyhow::ensure!(
        parts.len() >= 2
            && parts
                .iter()
                .all(|x| !x.is_empty() && x.bytes().all(|c| c.is_ascii_digit())),
        "Invalid game version '{version}'. Use a numeric version such as 1.4 or 1.4.2"
    );
    Ok(format!("{}.{}", parts[0], parts[1]))
}

/// The full version that the game files record, such as `1.37.5.0`.
///
/// EU5 has it only in the executable, which a bundle does not contain. Other
/// games have it in the launcher settings.
pub fn recorded_version<P: FileProvider + ?Sized>(
    provider: &P,
    game: Game,
) -> Result<Option<String>> {
    if game != Game::Eu5 {
        return crate::launcher::raw_version(provider);
    }
    match game.find_executable(provider) {
        Some(executable) => Ok(eu5_executable_version(&provider.read_file(&executable)?)),
        None => Ok(None),
    }
}

/// The executable also contains the versions of its libraries. The game version
/// is the one stored near the text that logs the version at startup.
fn eu5_executable_version(executable: &[u8]) -> Option<String> {
    const DISTANCE: usize = 512;
    let log_message = Regex::new("Exe Git Version").ok()?.find(executable)?;
    let start = log_message.start().saturating_sub(DISTANCE);
    let end = (log_message.end() + DISTANCE).min(executable.len());

    // The window can cut off its first and last string.
    let strings: Vec<_> = executable[start..end].split(|x| *x == 0).collect();
    let [_, strings @ .., _] = strings.as_slice() else {
        return None;
    };
    let version = Regex::new(r"^\d+\.\d+\.\d+$").ok()?;
    let mut versions = strings.iter().filter(|x| version.is_match(x));
    let (Some(version), None) = (versions.next(), versions.next()) else {
        return None;
    };
    String::from_utf8(version.to_vec()).ok()
}

/// Find the asset version of a game source. The version that the game files
/// record must agree with a declared version. Without a recorded version, use
/// the declared version or a bundle file name such as `eu5-1.3.zip`.
pub fn detect_version<P: FileProvider + ?Sized>(
    provider: &P,
    source: &Path,
    game: Game,
    declared: Option<&str>,
) -> Result<String> {
    let declared = declared.map(asset_version).transpose()?;
    if let Some(version) = recorded_version(provider, game)? {
        let version = asset_version(&version)?;
        if let Some(declared) = declared {
            anyhow::ensure!(
                declared == version,
                "Declared game version {declared} does not match source version {version}"
            );
        }
        return Ok(version);
    }

    let file_version = || {
        let name = source.file_stem()?.to_str()?;
        asset_version(name.strip_prefix(&format!("{game}-"))?).ok()
    };
    declared
        .or_else(file_version)
        .context("The game version is unknown. Compile or bundle the game with --game-version")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::DirectoryProvider;

    fn eu5_source(executable: &[u8]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("binaries")).unwrap();
        std::fs::write(dir.path().join("binaries/eu5.exe"), executable).unwrap();
        dir
    }

    fn detect(dir: &Path, game: Game, declared: Option<&str>) -> Result<String> {
        detect_version(&DirectoryProvider::new(dir), dir, game, declared)
    }

    #[test]
    fn eu5_version_comes_from_the_executable() {
        let mut executable = b"deflate\x001.2.13\x00".to_vec();
        executable.extend([0xff; 600]);
        executable.extend(b"\x001.5.2\x00R\xc3\xado Salado\x00Exe Git Version: {} : {}\x00");
        let dir = eu5_source(&executable);
        assert_eq!(detect(dir.path(), Game::Eu5, None).unwrap(), "1.5");
        assert_eq!(detect(dir.path(), Game::Eu5, Some("1.5.2")).unwrap(), "1.5");
        detect(dir.path(), Game::Eu5, Some("1.4")).unwrap_err();
    }

    #[test]
    fn ambiguous_executable_needs_a_declared_version() {
        let dir = eu5_source(b"\x001.2.13\x001.5.2\x00Exe Git Version: {}\x00");
        detect(dir.path(), Game::Eu5, None).unwrap_err();
        assert_eq!(detect(dir.path(), Game::Eu5, Some("1.5")).unwrap(), "1.5");
    }

    #[test]
    fn eu4_version_comes_from_the_launcher_settings() {
        let dir = tempfile::tempdir().unwrap();
        let settings = br#"{"rawVersion":"v1.37.5.0"}"#;
        std::fs::write(dir.path().join("launcher-settings.json"), settings).unwrap();
        assert_eq!(detect(dir.path(), Game::Eu4, None).unwrap(), "1.37");
        detect(dir.path(), Game::Eu4, Some("1.36")).unwrap_err();
    }

    #[test]
    fn eu5_bundle_uses_the_declared_version_or_its_name() {
        let dir = tempfile::tempdir().unwrap();
        let provider = DirectoryProvider::new(dir.path());
        let bundle = Path::new("eu5-1.2.zip");
        let detect = |declared| detect_version(&provider, bundle, Game::Eu5, declared).unwrap();
        assert_eq!(detect(None), "1.2");
        assert_eq!(detect(Some("1.3.11")), "1.3");
    }

    #[test]
    fn invalid_declarations_cannot_become_output_paths() {
        for version in ["1", "../1.4", "1.4/beta", "1..4", "1.4-beta"] {
            assert!(asset_version(version).is_err(), "{version}");
        }
    }
}
