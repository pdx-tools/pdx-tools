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
    time::Duration,
};
use walkdir::WalkDir;

/// Produces a delta to apply to database from reparsed saves
#[derive(Args)]
pub struct ReprocessArgs {
    /// Path to database export (csv)
    #[arg(long)]
    reference: Option<PathBuf>,

    /// Site to send the updates to, like https://pdx.tools, instead of
    /// printing them. Needs an admin's user id and API key.
    #[arg(long)]
    upload: Option<String>,

    /// User id of the admin account for --upload
    #[arg(long, env = "PDX_USER_ID")]
    user_id: Option<String>,

    /// API key of the admin account for --upload
    #[arg(long, env = "PDX_API_KEY", hide_env_values = true)]
    api_key: Option<String>,

    /// Files and directories to parse
    #[arg(action = clap::ArgAction::Append)]
    files: Vec<PathBuf>,
}

impl ReprocessArgs {
    pub fn run(&self) -> anyhow::Result<ExitCode> {
        // Check the credentials before the parse, which takes minutes.
        let upload = match (&self.upload, &self.user_id, &self.api_key) {
            (None, _, _) => None,
            (Some(site), Some(user_id), Some(api_key)) => Some((site, user_id, api_key)),
            _ => bail!("--upload needs --user-id and --api-key (or PDX_USER_ID and PDX_API_KEY)"),
        };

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
                                if diff.has_change() {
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

        // A save in two of the given directories would otherwise be
        // rejected partway through, at the batch that has both.
        let mut ids = HashSet::new();
        if let Some(dupe) = saves.iter().find(|x| !ids.insert(&x.save_id)) {
            bail!("save {} is in the input more than once", dupe.save_id);
        }

        if let Some((site, user_id, api_key)) = upload {
            return upload_saves(site, user_id, api_key, &saves);
        }

        let stdout = io::stdout();
        let mut locked = stdout.lock();
        serde_json::to_writer(&mut locked, &saves)?;
        Ok(ExitCode::SUCCESS)
    }
}

/// The most entries that the reprocess endpoint takes in one request.
const BATCH_SIZE: usize = 1000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReprocessResponse {
    updated: usize,
    unchanged: usize,
    not_found: Vec<String>,
}

fn upload_saves(
    site: &str,
    user_id: &str,
    api_key: &str,
    saves: &[ReprocessEntry],
) -> anyhow::Result<ExitCode> {
    let url = format!("{}/api/admin/reprocess", site.trim_end_matches('/'));
    let batches = saves.len().div_ceil(BATCH_SIZE);
    let (mut updated, mut unchanged, mut not_found) = (0, 0, Vec::new());
    for (i, batch) in saves.chunks(BATCH_SIZE).enumerate() {
        let body = serde_json::to_vec(batch)?;

        // Each request is one transaction and idempotent, so a failed batch
        // can be sent again.
        let mut attempt = 1;
        let resp = loop {
            let result = attohttpc::post(&url)
                .basic_auth(user_id, Some(api_key))
                .header("Content-Type", "application/json")
                .timeout(Duration::from_secs(120))
                .bytes(&body)
                .send();
            let retry = match result {
                Ok(resp) if resp.is_success() => break resp,
                Ok(resp) if !resp.status().is_server_error() || attempt == 3 => {
                    let status = resp.status();
                    bail!("batch {}/{batches}: {status}: {}", i + 1, resp.text()?);
                }
                Err(err) if attempt == 3 => {
                    return Err(err).with_context(|| format!("batch {}/{batches}", i + 1));
                }
                Ok(resp) => resp.status().to_string(),
                Err(err) => err.to_string(),
            };
            eprintln!("batch {}/{batches} failed ({retry}), trying again", i + 1);
            thread::sleep(Duration::from_secs(attempt));
            attempt += 1;
        };

        let counts: ReprocessResponse = serde_json::from_slice(&resp.bytes()?)
            .with_context(|| format!("batch {}/{batches}: unexpected response", i + 1))?;
        println!(
            "batch {}/{batches}: {} updated, {} unchanged, {} not found",
            i + 1,
            counts.updated,
            counts.unchanged,
            counts.not_found.len()
        );
        updated += counts.updated;
        unchanged += counts.unchanged;
        not_found.extend(counts.not_found);
    }

    println!(
        "total: {updated} updated, {unchanged} unchanged, {} not found",
        not_found.len()
    );
    for id in &not_found {
        println!("not found: {id}");
    }
    Ok(ExitCode::SUCCESS)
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

impl UpdateSave {
    fn has_change(&self) -> bool {
        self.patch.is_some()
            || self.playthrough_id.is_some()
            || self.game_difficulty.is_some()
            || self.player_names.is_some()
            || self.player_tag.is_some()
            || self.player_tag_name.is_some()
            || self.player_start_tag.is_some()
            || self.player_start_tag_name.is_some()
            || self.date.is_some()
            || self.days.is_some()
            || self.score_days.is_some()
            || self.achievements.is_some()
            || self.hash.is_some()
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
