use anyhow::{Context, bail};
use applib::parser::{ParseResult, ParsedFile, SavePatch};
use clap::Args;
use csv::{Reader, StringRecord};
use eu4save::models::GameDifficulty;
use rayon::iter::{ParallelBridge, ParallelIterator};
use serde::{Deserialize, Deserializer, Serialize, de};
use std::{
    collections::{HashMap, HashSet},
    fmt,
    io::{self, Cursor, Read},
    path::PathBuf,
    process::ExitCode,
    sync::mpsc::{channel, sync_channel},
    thread,
};
use walkdir::WalkDir;

/// Produces a delta to apply to database from reparsed saves
#[derive(Args)]
pub struct ReprocessArgs {
    /// Path to database export (csv)
    #[arg(long)]
    reference: Option<PathBuf>,

    /// Files and directories to parse
    #[arg(action = clap::ArgAction::Append)]
    files: Vec<PathBuf>,
}

impl ReprocessArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        let existing_records = if let Some(reference) = self.reference.as_ref() {
            let rdr = csv::Reader::from_path(reference)
                .with_context(|| format!("unable to open: {}", reference.display()))?;
            extract_existing_records(rdr)?
        } else {
            HashMap::new()
        };

        let (tx, rx) = sync_channel(2);
        let (return_buf, receive_buf) = channel::<Vec<u8>>();
        let saves = thread::scope(|scope| {
            scope.spawn(move || {
                let files = self
                    .files
                    .iter()
                    .flat_map(|fp| WalkDir::new(fp).into_iter().filter_map(|e| e.ok()))
                    .filter(|e| e.file_type().is_file())
                    .filter(|e| e.path().extension().is_none());

                // A save in two of the given directories is ambiguous: with
                // --reference, a copy without changes is left out and the
                // other copy is sent as the only one.
                let mut ids = HashSet::new();
                for file in files {
                    let path = file.path();

                    let Some(save_id) = path.file_name().and_then(|x| x.to_str()).map(String::from)
                    else {
                        let err = Err(anyhow::anyhow!("bad file name: {}", path.display()));
                        if tx.send(err).is_err() {
                            return;
                        }
                        continue;
                    };

                    if !ids.insert(save_id.clone()) {
                        let err = Err(anyhow::anyhow!(
                            "save {save_id} is in the input more than once"
                        ));
                        let _ = tx.send(err);
                        return;
                    }

                    let file = std::fs::File::open(path)
                        .with_context(|| format!("unable to open: {}", path.display()));

                    let mut file = match file {
                        Ok(file) => file,
                        Err(e) => {
                            if tx.send(Err(e)).is_err() {
                                return;
                            }
                            continue;
                        }
                    };

                    let size = file.metadata().map(|m| m.len() as usize).ok().unwrap_or(0);

                    let mut buf = if let Ok(mut existing_buf) = receive_buf.try_recv() {
                        existing_buf.clear();
                        existing_buf.reserve(size);
                        existing_buf
                    } else {
                        Vec::with_capacity(size)
                    };

                    let result = file
                        .read_to_end(&mut buf)
                        .with_context(|| format!("failed to read: {}", path.display()))
                        .map(|_| (save_id, buf));

                    // If the other end hung up stop processing.
                    if tx.send(result).is_err() {
                        return;
                    }
                }
            });

            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(3)
                .build()
                .expect("threadpool to build");

            pool.install(|| {
                rx.into_iter()
                    .par_bridge()
                    .map(|result| {
                        let (save_id, data) = result?;

                        let save = applib::parser::parse_save_data(&data)
                            .with_context(|| format!("save: {save_id}"))?;

                        // Ignore any errors from trying to return the buffer,
                        // as if we've iterated through all the files, there
                        // won't be anyone expecting a return buffer.
                        let _ = return_buf.send(data);

                        let save = match save {
                            ParseResult::InvalidPatch(_) => bail!("unable parse patch"),
                            ParseResult::Parsed(x) => *x,
                        };

                        match existing_records.get(&save_id) {
                            Some(existing) => {
                                let diff = diff_saves(existing, save)?;
                                if diff != UpdateSave::default() {
                                    Ok(Some(ReprocessEntry {
                                        save_id,
                                        save: diff,
                                    }))
                                } else {
                                    Ok(None)
                                }
                            }
                            None if existing_records.is_empty() => Ok(Some(ReprocessEntry {
                                save_id,
                                save: UpdateSave::from(save),
                            })),
                            _ => Ok(None),
                        }
                    })
                    .filter_map(|entry| entry.transpose())
                    .collect::<Result<Vec<_>, _>>()
            })
        })?;

        let stdout = io::stdout();
        let mut locked = stdout.lock();
        serde_json::to_writer(&mut locked, &saves)?;
        Ok(ExitCode::SUCCESS)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReprocessEntry {
    pub save_id: String,
    pub save: UpdateSave,
}

#[derive(Debug, Serialize, PartialEq, Default)]
struct UpdateSave {
    #[serde(skip_serializing_if = "Option::is_none")]
    patch: Option<SavePatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    playthrough_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    game_difficulty: Option<GameDifficulty>,
    #[serde(skip_serializing_if = "Option::is_none")]
    player_names: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    player_tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    player_tag_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    player_start_tag: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    player_start_tag_name: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    days: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    score_days: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    achievements: Option<Vec<i32>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    hash: Option<String>,
}

impl From<ParsedFile> for UpdateSave {
    fn from(x: ParsedFile) -> Self {
        UpdateSave {
            patch: Some(x.patch),
            playthrough_id: Some(x.playthrough_id),
            game_difficulty: Some(x.game_difficulty),
            player_names: Some(x.player_names),
            player_tag: Some(x.player_tag),
            player_tag_name: Some(x.player_tag_name),
            player_start_tag: Some(x.player_start_tag),
            player_start_tag_name: Some(x.player_start_tag_name),
            date: Some(x.date),
            days: Some(x.days),
            score_days: Some(x.score_days),
            achievements: Some(x.achievements.unwrap_or_default()),
            hash: Some(x.hash),
        }
    }
}

#[derive(Debug, Deserialize)]
struct FlatSave {
    id: String,
    // created_on: String,
    // locked: String,
    // filename: String,
    // user_id: String,
    hash: String,
    date: String,
    days: i32,
    score_days: Option<i32>,
    player_tag: String,
    player_tag_name: String,
    achieve_ids: String,
    players: String,
    player_start_tag: Option<String>,
    player_start_tag_name: Option<String>,
    #[serde(deserialize_with = "deserialize_game_difficulty")]
    game_difficulty: GameDifficulty,
    // aar: String,
    playthrough_id: String,
    // save_slot: bool,
    save_version_first: u16,
    save_version_second: u16,
    save_version_third: u16,
    save_version_fourth: u16,
}

pub(crate) fn deserialize_game_difficulty<'de, D>(
    deserializer: D,
) -> Result<GameDifficulty, D::Error>
where
    D: Deserializer<'de>,
{
    struct GameDifficultyVisitor;

    impl de::Visitor<'_> for GameDifficultyVisitor {
        type Value = GameDifficulty;

        fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
            formatter.write_str("game difficulty")
        }

        fn visit_str<E>(self, v: &str) -> Result<Self::Value, E>
        where
            E: de::Error,
        {
            match v {
                "very_easy" => Ok(GameDifficulty::VeryEasy),
                "easy" => Ok(GameDifficulty::Easy),
                "normal" => Ok(GameDifficulty::Normal),
                "hard" => Ok(GameDifficulty::Hard),
                "very_hard" => Ok(GameDifficulty::VeryHard),
                _ => Err(de::Error::custom("unrecognized difficulty")),
            }
        }
    }

    deserializer.deserialize_any(GameDifficultyVisitor)
}

fn diff_saves(db: &FlatSave, a: ParsedFile) -> anyhow::Result<UpdateSave> {
    let a_achievements = a.achievements.clone().unwrap_or_default();

    let achievements = postgres_split(&db.achieve_ids)
        .unwrap_or_default()
        .into_iter()
        .map(|y| y.parse::<i32>())
        .collect::<Result<Vec<_>, _>>()
        .with_context(|| format!("unable to parse achievements: {}", db.achieve_ids))?;
    let score_days = db.score_days.unwrap_or(0);
    let player_names = postgres_split(&db.players).context("expected at least one player")?;
    let patch = SavePatch {
        first: db.save_version_first,
        second: db.save_version_second,
        third: db.save_version_third,
        fourth: db.save_version_fourth,
    };

    Ok(UpdateSave {
        patch: a.patch.ne(&patch).then_some(a.patch),
        playthrough_id: a
            .playthrough_id
            .ne(&db.playthrough_id)
            .then_some(a.playthrough_id),
        game_difficulty: a
            .game_difficulty
            .ne(&db.game_difficulty)
            .then_some(a.game_difficulty),
        player_names: a.player_names.ne(&player_names).then_some(a.player_names),
        player_tag: a.player_tag.ne(&db.player_tag).then_some(a.player_tag),
        player_tag_name: a
            .player_tag_name
            .ne(&db.player_tag_name)
            .then_some(a.player_tag_name),
        player_start_tag: (!same_optional_text(&a.player_start_tag, &db.player_start_tag))
            .then_some(a.player_start_tag),
        player_start_tag_name: (!same_optional_text(
            &a.player_start_tag_name,
            &db.player_start_tag_name,
        ))
        .then_some(a.player_start_tag_name),
        date: a.date.ne(&db.date).then_some(a.date),
        days: a.days.ne(&db.days).then_some(a.days),
        score_days: a.score_days.ne(&score_days).then_some(a.score_days),
        achievements: a_achievements.ne(&achievements).then_some(a_achievements),
        hash: a.hash.ne(&db.hash).then_some(a.hash),
    })
}

/// The csv reader turns an empty field into `None`, even when the database
/// stored an empty string, so treat empty and missing text as the same.
fn same_optional_text(a: &Option<String>, b: &Option<String>) -> bool {
    let a = a.as_deref().filter(|x| !x.is_empty());
    let b = b.as_deref().filter(|x| !x.is_empty());
    a == b
}

fn postgres_split(x: &str) -> Option<Vec<String>> {
    if x.is_empty() {
        None
    } else if x == "{}" {
        Some(Vec::new())
    } else {
        let inner_csv = x[1..x.len() - 1].replace("\"\"", "\"");
        let mut rdr = csv::ReaderBuilder::new()
            .has_headers(false)
            .from_reader(Cursor::new(inner_csv));
        let mut record = StringRecord::new();
        rdr.read_record(&mut record).ok()?;
        Some(record.iter().map(String::from).collect())
    }
}

fn extract_existing_records<T: Read>(
    mut rdr: Reader<T>,
) -> anyhow::Result<HashMap<String, FlatSave>> {
    let mut existing_records: HashMap<String, FlatSave> = HashMap::new();
    let mut raw_record = csv::StringRecord::new();
    let headers = rdr.headers().context("unable to get csv header")?.clone();
    while rdr.read_record(&mut raw_record)? {
        let record: FlatSave = raw_record.deserialize(Some(&headers))?;
        let id = record.id.clone();
        existing_records.insert(id, record);
    }

    Ok(existing_records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_diff_saves_sends_the_parsed_values() {
        let db = FlatSave {
            id: String::from("a"),
            hash: String::from("h"),
            date: String::from("1500-01-01"),
            days: 20000,
            score_days: Some(20000),
            player_tag: String::from("FRA"),
            player_tag_name: String::from("France"),
            achieve_ids: String::from("{18}"),
            players: String::from("{a}"),
            player_start_tag: None,
            player_start_tag_name: None,
            game_difficulty: GameDifficulty::Normal,
            playthrough_id: String::from("old"),
            save_version_first: 1,
            save_version_second: 37,
            save_version_third: 0,
            save_version_fourth: 0,
        };
        let patch = SavePatch {
            first: 1,
            second: 37,
            third: 5,
            fourth: 0,
        };
        let parsed = ParsedFile {
            patch,
            encoding: eu4save::Encoding::Text,
            playthrough_id: String::from("new"),
            game_difficulty: GameDifficulty::Normal,
            is_ironman: true,
            is_multiplayer: false,
            player_names: vec![String::from("a")],
            player_tag: String::from("FRA"),
            player_tag_name: String::from("France"),
            player_start_tag: None,
            player_start_tag_name: None,
            date: String::from("1500-01-01"),
            days: 20000,
            score_date: String::from("1500-01-01"),
            score_days: 20000,
            achievements: Some(vec![18]),
            patch_shorthand: String::from("1.37"),
            hash: String::from("h"),
        };
        let expected = UpdateSave {
            patch: Some(patch),
            playthrough_id: Some(String::from("new")),
            ..Default::default()
        };
        assert_eq!(diff_saves(&db, parsed).unwrap(), expected);
    }

    #[test]
    fn test_same_optional_text() {
        let some = |x: &str| Some(String::from(x));
        assert!(same_optional_text(&None, &None));
        assert!(same_optional_text(&some(""), &None));
        assert!(same_optional_text(&None, &some("")));
        assert!(same_optional_text(&some("ALB"), &some("ALB")));
        assert!(!same_optional_text(&some("ALB"), &None));
        assert!(!same_optional_text(&None, &some("ALB")));
        assert!(!same_optional_text(&some("ALB"), &some("MNG")));
    }

    #[test]
    fn test_postgres_split() {
        assert_eq!(postgres_split(""), None);
        assert_eq!(postgres_split("{}"), Some(vec![]));
        assert_eq!(postgres_split("{18}"), Some(vec![String::from("18")]));
        assert_eq!(
            postgres_split("{18,19}"),
            Some(vec![String::from("18"), String::from("19")])
        );
        assert_eq!(
            postgres_split(r#"{""Dope Lemon""}"#),
            Some(vec![String::from("Dope Lemon")])
        );

        assert_eq!(
            postgres_split(r#"{""Dope Lemon"",abc}"#),
            Some(vec![String::from("Dope Lemon"), String::from("abc")])
        );

        assert_eq!(
            postgres_split(r#"{""Holly, Steppe Terror"",abc}"#),
            Some(vec![
                String::from("Holly, Steppe Terror"),
                String::from("abc")
            ])
        );

        assert_eq!(
            postgres_split(r#"{def,""Holly, Steppe Terror"",abc}"#),
            Some(vec![
                String::from("def"),
                String::from("Holly, Steppe Terror"),
                String::from("abc")
            ])
        );
    }
}
