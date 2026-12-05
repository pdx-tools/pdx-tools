use sha1_smol::Sha1;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

static DOWNLOAD: Mutex<()> = Mutex::new(());

/// The path of a save fixture, such as `request("eu4", "gra.eu4")`. A fixture
/// that is not in `assets/saves/{game}` is downloaded from the public bucket
/// first. Set `PDX_FIXTURES_LOG` to a file to record the fixtures used.
pub fn request(game: &str, name: &str) -> PathBuf {
    if let Some(log) = std::env::var_os("PDX_FIXTURES_LOG") {
        let mut log = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log)
            .expect("PDX_FIXTURES_LOG to be writable");
        log.write_all(format!("{game}/{name}\n").as_bytes())
            .unwrap();
    }

    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/saves")
        .join(game);
    let path = dir.join(name);
    let _guard = DOWNLOAD.lock().unwrap_or_else(PoisonError::into_inner);
    if !path.exists() {
        download(
            &format!("https://cdn-dev.pdx.tools/{game}-saves/{name}"),
            &dir,
            &path,
        );
    }
    path
}

fn download(url: &str, dir: &Path, path: &Path) {
    fs::create_dir_all(dir).unwrap();
    for _ in 0..5 {
        let mut resp = match attohttpc::get(url).send() {
            Ok(resp) if resp.is_success() => resp,
            Ok(resp) => panic!("{url}: status {}", resp.status()),
            Err(e) => {
                eprintln!("{url}: {e}");
                continue;
            }
        };

        let headers = resp.headers();
        let expected = headers
            .get("x-bz-content-sha1")
            .filter(|_| !headers.contains_key("content-encoding"))
            .map(|x| x.to_str().unwrap().to_owned());
        let mut tmp = tempfile::NamedTempFile::new_in(dir).unwrap();
        std::io::copy(&mut resp, &mut tmp).unwrap();
        let actual = Sha1::from(fs::read(tmp.path()).unwrap())
            .digest()
            .to_string();
        if expected.is_none_or(|x| x == actual) {
            tmp.persist(path).unwrap();
            return;
        }
        eprintln!("{url}: sha1 mismatch");
    }
    panic!("{url}: download failed");
}
