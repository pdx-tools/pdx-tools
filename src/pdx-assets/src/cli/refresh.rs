use crate::asset_compilers::{CompileMode, replace_directory};
use crate::asset_source::{Release, detect_version};
use crate::images::RustImageProcessor;
use crate::{Game, GameFiles, Source, steam};
use anyhow::{Context, Result};
use clap::Args;
use serde::{Deserialize, Serialize};
use std::hash::{DefaultHasher, Hasher};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::SystemTime;

/// Name of the stamp in each output directory that `refresh` made. It replaces
/// only those directories.
const STAMP_FILE: &str = "installed.json";

/// Compile an installed game if the game or the compiler changed
///
/// Does not replace the output of the compile command.
#[derive(Args, Debug)]
pub struct RefreshArgs {
    /// Directory of the installed game
    source: PathBuf,

    /// Output directory for processed assets
    #[clap(long, short, default_value = "assets/game")]
    output: PathBuf,
}

impl RefreshArgs {
    pub fn run(&self) -> Result<ExitCode> {
        let files = Source::open(&self.source)?;
        let game = Game::detect(&files)?;
        let imaging = RustImageProcessor::create()?;
        let stamp = Stamp {
            game_build: GameBuild::read(&files, game, &self.source)?,
            compiler_hash: compiler_hash()?,
        };
        let outcome = refresh(
            &self.output.join(game.to_string()),
            &stamp,
            || detect_version(&files, &self.source, game, None),
            |version, dir| {
                println!("{game} {version}: compiling");
                let release = Release {
                    version: version.to_string(),
                    mod_id: None,
                };
                let files = GameFiles::new(Source::open(&self.source)?, vec![])?;
                game.compile_assets(&files, &imaging, &release, dir, CompileMode::Full)
            },
        )?;
        match outcome {
            Outcome::UpToDate => println!("{game}: up to date"),
            Outcome::Compiled => println!("{game}: compiled"),
            Outcome::Kept(output) => println!(
                "{game}: keeping {}, which you compiled. Delete it to use the installed game",
                output.display()
            ),
        }
        Ok(ExitCode::SUCCESS)
    }
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Stamp {
    game_build: GameBuild,
    compiler_hash: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
enum GameBuild {
    Steam(u64),
    /// For an installation without a Steam manifest
    ExecutableModified(SystemTime),
}

impl GameBuild {
    fn read(files: &Source, game: Game, source: &Path) -> Result<Self> {
        if let Some(build) = steam::steam_build(files, source, game) {
            return Ok(GameBuild::Steam(build.build_id));
        }
        let executable = game
            .find_executable(files)
            .context("The game has no Steam manifest and no executable")?;
        let executable = source.join(executable).metadata()?;
        Ok(GameBuild::ExecutableModified(executable.modified()?))
    }
}

/// A hash of this executable. It also changes with code that does not affect the
/// output, which costs a compilation of the installed version.
fn compiler_hash() -> Result<u64> {
    let mut hasher = DefaultHasher::new();
    hasher.write(&std::fs::read(std::env::current_exe()?)?);
    Ok(hasher.finish())
}

#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    UpToDate,
    Compiled,
    /// The directory is not from `refresh`.
    Kept(PathBuf),
}

/// Bring the output for the installed version of a game up to date.
///
/// `game_output` has a directory for each version. `compile` receives the
/// version and an empty directory.
fn refresh(
    game_output: &Path,
    stamp: &Stamp,
    detect_version: impl FnOnce() -> Result<String>,
    compile: impl FnOnce(&str, &Path) -> Result<()>,
) -> Result<Outcome> {
    // Compare the stamps before the version detection, which can read all of
    // the game executable. That is slow on a network drive.
    std::fs::create_dir_all(game_output)?;
    for entry in std::fs::read_dir(game_output)? {
        if let Ok(data) = std::fs::read(entry?.path().join(STAMP_FILE))
            && serde_json::from_slice(&data).ok().as_ref() == Some(stamp)
        {
            return Ok(Outcome::UpToDate);
        }
    }

    let version = detect_version()?;
    let output = game_output.join(&version);
    if output.exists() && !output.join(STAMP_FILE).exists() {
        return Ok(Outcome::Kept(output));
    }

    replace_directory(&output, |dir| {
        compile(&version, dir)?;
        Ok(std::fs::write(
            dir.join(STAMP_FILE),
            serde_json::to_vec(stamp)?,
        )?)
    })?;
    Ok(Outcome::Compiled)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stamp(steam_build: u64, compiler_hash: u64) -> Stamp {
        Stamp {
            game_build: GameBuild::Steam(steam_build),
            compiler_hash,
        }
    }

    /// Refresh with a compiler that writes `data`.
    fn refresh_data(dir: &Path, stamp: &Stamp, version: &str, data: &str) -> Outcome {
        let compile = |_: &str, out: &Path| Ok(std::fs::write(out.join("data"), data)?);
        refresh(dir, stamp, || Ok(version.to_owned()), compile).unwrap()
    }

    fn data(dir: &Path, version: &str) -> String {
        std::fs::read_to_string(dir.join(version).join("data")).unwrap()
    }

    #[test]
    fn compiles_when_the_game_or_the_compiler_changes() {
        let dir = tempfile::tempdir().unwrap();
        for (stamp, content) in [
            (stamp(1, 1), "first"),
            (stamp(2, 1), "new game"),
            (stamp(2, 2), "new compiler"),
        ] {
            refresh_data(dir.path(), &stamp, "1.4", content);
            assert_eq!(data(dir.path(), "1.4"), content);
        }

        let unused = |_: &str, _: &Path| panic!("compiled again");
        let outcome = refresh(dir.path(), &stamp(2, 2), || panic!("read again"), unused);
        assert_eq!(outcome.unwrap(), Outcome::UpToDate);
    }

    #[test]
    fn a_new_version_keeps_the_output_of_the_old_one() {
        let dir = tempfile::tempdir().unwrap();
        refresh_data(dir.path(), &stamp(1, 1), "1.4", "old");
        refresh_data(dir.path(), &stamp(2, 1), "1.5", "new");
        assert_eq!(data(dir.path(), "1.4"), "old");
        assert_eq!(data(dir.path(), "1.5"), "new");
    }

    #[test]
    fn a_failed_compilation_keeps_the_old_output() {
        let dir = tempfile::tempdir().unwrap();
        refresh_data(dir.path(), &stamp(1, 1), "1.4", "old");

        let compile = |_: &str, out: &Path| {
            std::fs::write(out.join("data"), "partial")?;
            anyhow::bail!("unsupported game files")
        };
        let version = || Ok("1.4".to_owned());
        refresh(dir.path(), &stamp(2, 1), version, compile).unwrap_err();
        assert_eq!(data(dir.path(), "1.4"), "old");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);

        let outcome = refresh_data(dir.path(), &stamp(2, 1), "1.4", "new");
        assert_eq!(outcome, Outcome::Compiled, "it is tried again");
        assert_eq!(data(dir.path(), "1.4"), "new");
    }

    #[test]
    fn keeps_output_that_the_user_compiled() {
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("1.4");
        std::fs::create_dir(&output).unwrap();
        std::fs::write(output.join("data"), "bundle").unwrap();
        let outcome = refresh_data(dir.path(), &stamp(1, 1), "1.4", "new");
        assert_eq!(outcome, Outcome::Kept(output));
        assert_eq!(data(dir.path(), "1.4"), "bundle");
    }

    #[test]
    fn a_new_executable_is_a_new_build_without_a_steam_manifest() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("games/eu4");
        std::fs::create_dir_all(&source).unwrap();
        let executable = std::fs::File::create(source.join("eu4.exe")).unwrap();
        let files = Source::open(&source).unwrap();
        let builds = [1, 2].map(|day| {
            let modified = SystemTime::UNIX_EPOCH + std::time::Duration::from_hours(24 * day);
            executable.set_modified(modified).unwrap();
            GameBuild::read(&files, Game::Eu4, &source).unwrap()
        });
        assert_ne!(builds[0], builds[1]);
    }
}
