use anyhow::{Context, Result, anyhow};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use walkdir::WalkDir;

/// A place with files: a game installation, a bundle, or a mod. Paths are
/// relative to it, with `/` between their parts.
///
/// It reads files without a listing of them all, which is slow for an
/// installation on a network drive.
#[derive(Debug)]
pub enum Source {
    Directory(PathBuf),
    Zip(ZipFiles),
}

impl Source {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        if path.is_dir() {
            Ok(Source::Directory(path.to_path_buf()))
        } else if path.extension().is_some_and(|x| x == "zip") {
            ZipFiles::open(path).map(Source::Zip)
        } else {
            Err(anyhow!("Unsupported source type: {}", path.display()))
        }
    }

    pub fn exists(&self, path: &str) -> bool {
        match self {
            Source::Directory(dir) => dir.join(path).exists(),
            Source::Zip(zip) => zip.entries.contains_key(path),
        }
    }

    pub fn read(&self, path: &str) -> Result<Vec<u8>> {
        match self {
            Source::Directory(dir) => {
                let path = dir.join(path);
                fs::read(&path).with_context(|| format!("Failed to read file: {}", path.display()))
            }
            Source::Zip(zip) => zip.read(path),
        }
    }

    /// The paths of all files, sorted
    fn paths(&self) -> Result<Vec<String>> {
        let mut paths = match self {
            Source::Directory(dir) => {
                let mut paths = Vec::new();
                for entry in WalkDir::new(dir).follow_links(true) {
                    let entry = entry?;
                    if entry.file_type().is_file() {
                        let path = entry.path().strip_prefix(dir)?.to_string_lossy();
                        paths.push(path.replace('\\', "/"));
                    }
                }
                paths
            }
            Source::Zip(zip) => zip.entries.keys().cloned().collect(),
        };
        paths.sort_unstable();
        Ok(paths)
    }
}

#[derive(Debug)]
pub struct ZipFiles {
    path: PathBuf,
    entries: HashMap<String, (rawzip::ZipArchiveEntryWayfinder, rawzip::CompressionMethod)>,
}

impl ZipFiles {
    fn open(path: &Path) -> Result<Self> {
        let file = fs::File::open(path)
            .with_context(|| format!("Failed to open zip file: {}", path.display()))?;
        let mut buf = vec![0u8; rawzip::RECOMMENDED_BUFFER_SIZE];
        let archive = rawzip::ZipArchive::from_file(file, &mut buf)
            .with_context(|| format!("Failed to parse zip archive: {}", path.display()))?;

        let mut entries = HashMap::new();
        let mut archive_entries = archive.entries(&mut buf);
        while let Some(entry) = archive_entries.next_entry()? {
            if entry.is_dir() {
                continue;
            }
            let name = entry.file_path().try_normalize()?.into();
            entries.insert(name, (entry.wayfinder(), entry.compression_method()));
        }
        Ok(Self {
            path: path.to_path_buf(),
            entries,
        })
    }

    fn read(&self, path: &str) -> Result<Vec<u8>> {
        let &(wayfinder, compression) = self
            .entries
            .get(path)
            .ok_or_else(|| anyhow!("File not found: {path}"))?;
        let file = fs::File::open(&self.path)?;
        let mut buf = vec![0u8; rawzip::RECOMMENDED_BUFFER_SIZE];
        let archive = rawzip::ZipArchive::from_file(file, &mut buf)?;
        let entry = archive.get_entry(wayfinder)?;

        let reader = entry.reader();
        let decoder: Box<dyn Read> = match compression {
            rawzip::CompressionMethod::STORE => Box::new(reader),
            rawzip::CompressionMethod::DEFLATE => {
                Box::new(flate2::read::DeflateDecoder::new(reader))
            }
            rawzip::CompressionMethod::ZSTD => Box::new(zstd::stream::read::Decoder::new(reader)?),
            method => anyhow::bail!("Unsupported compression method: {method:?}"),
        };
        let mut data = Vec::new();
        entry.verifying_reader(decoder).read_to_end(&mut data)?;
        Ok(data)
    }
}

/// A mod. Its files replace those of the same path below it.
#[derive(Debug)]
pub struct ModSource {
    pub source: Source,
    /// Directories that lose the files below the mod, but not those of their
    /// subdirectories
    pub replace_paths: Vec<String>,
}

/// Lowercase path to the source that provides the file and its path there
type Index = BTreeMap<String, (usize, String)>;

fn index(source: &Source, position: usize) -> Result<Index> {
    let paths = source.paths()?.into_iter();
    Ok(paths
        .map(|path| (path.to_lowercase(), (position, path)))
        .collect())
}

/// The files that the game reads: its own, with those of each active mod on
/// top.
///
/// Paths ignore case, as on Windows, where games and mods are made. Listings
/// are in the order of the paths without their case. Where two files define
/// the same thing, the compilers keep what the later file has.
#[derive(Debug)]
pub struct GameFiles {
    sources: Vec<Source>,
    files: Index,
    reads: Mutex<HashSet<String>>,
}

impl GameFiles {
    /// `mods` are in load order: a later mod is on top of an earlier one.
    pub fn new(game: Source, mods: Vec<ModSource>) -> Result<Self> {
        let mut sources = vec![game];
        let mut files = index(&sources[0], 0)?;
        for ModSource {
            source,
            replace_paths,
        } in mods
        {
            let replaced: HashSet<_> = replace_paths.iter().map(|x| x.to_lowercase()).collect();
            files.retain(|path, _| {
                let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);
                !replaced.contains(dir)
            });
            files.append(&mut index(&source, sources.len())?);
            sources.push(source);
        }
        Ok(Self {
            sources,
            files,
            reads: Mutex::default(),
        })
    }

    pub fn exists(&self, path: &str) -> bool {
        self.files.contains_key(&path.to_lowercase())
    }

    pub fn read(&self, path: &str) -> Result<Vec<u8>> {
        let (source, path) = self
            .files
            .get(&path.to_lowercase())
            .ok_or_else(|| anyhow!("File not found: {path}"))?;
        self.reads
            .lock()
            .expect("a reader panicked")
            .insert(path.clone());
        self.sources[*source].read(path)
    }

    pub fn read_to_string(&self, path: &str) -> Result<String> {
        String::from_utf8(self.read(path)?)
            .with_context(|| format!("File is not valid UTF-8: {path}"))
    }

    /// The files under a directory whose names end with one of `ends_with`
    pub fn list(&self, dir: &str, ends_with: &[&str]) -> Vec<String> {
        let prefix = match dir.trim_end_matches('/') {
            "" => String::new(),
            dir => format!("{}/", dir.to_lowercase()),
        };
        let ends_with: Vec<_> = ends_with.iter().map(|x| x.to_lowercase()).collect();
        self.files
            .range(prefix.clone()..)
            .take_while(|(lower, _)| lower.starts_with(&prefix))
            .filter(|(lower, _)| ends_with.iter().any(|x| lower.ends_with(x)))
            .map(|(_, (_, path))| path.clone())
            .collect()
    }

    /// The files read so far. A bundle of them compiles to the same output, so
    /// a compiler must read each file whose existence or name matters to it.
    pub fn reads(&self) -> HashSet<String> {
        self.reads.lock().expect("a reader panicked").clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn zip_with_files(
        files: &[(&str, &[u8], rawzip::CompressionMethod)],
    ) -> tempfile::NamedTempFile {
        let mut tmp = tempfile::Builder::new().suffix(".zip").tempfile().unwrap();
        let mut writer = rawzip::ZipArchiveWriter::new(&mut tmp);

        for (path, contents, compression_method) in files {
            let (mut entry, config) = writer
                .new_file(path)
                .compression_method(*compression_method)
                .start()
                .unwrap();

            match *compression_method {
                rawzip::CompressionMethod::STORE => {
                    let mut w = config.wrap(&mut entry);
                    std::io::copy(&mut Cursor::new(contents), &mut w).unwrap();
                    let (_, output) = w.finish().unwrap();
                    entry.finish(output).unwrap();
                }
                rawzip::CompressionMethod::DEFLATE => {
                    let encoder = flate2::write::DeflateEncoder::new(
                        &mut entry,
                        flate2::Compression::default(),
                    );
                    let mut w = config.wrap(encoder);
                    std::io::copy(&mut Cursor::new(contents), &mut w).unwrap();
                    let (encoder, output) = w.finish().unwrap();
                    encoder.finish().unwrap();
                    entry.finish(output).unwrap();
                }
                rawzip::CompressionMethod::ZSTD => {
                    let encoder = zstd::stream::Encoder::new(&mut entry, 0).unwrap();
                    let mut w = config.wrap(encoder);
                    std::io::copy(&mut Cursor::new(contents), &mut w).unwrap();
                    let (encoder, output) = w.finish().unwrap();
                    encoder.finish().unwrap();
                    entry.finish(output).unwrap();
                }
                method => panic!("test helper does not support {method:?}"),
            }
        }

        writer.finish().unwrap();
        tmp
    }

    #[test]
    fn a_listing_has_no_files_of_directories_with_the_same_prefix() {
        let tmp = zip_with_files(&[
            (
                "game/in_game/common/goods/00_goods.txt",
                b"x",
                rawzip::CompressionMethod::STORE,
            ),
            (
                "game/in_game/common/goods_demand/army_demands.txt",
                b"x",
                rawzip::CompressionMethod::STORE,
            ),
        ]);

        let files = GameFiles::new(Source::open(tmp.path()).unwrap(), vec![]).unwrap();
        assert_eq!(files.list("", &[".txt"]).len(), 2);
        let files = files.list("game/in_game/common/goods", &[".txt"]);

        assert_eq!(files, vec!["game/in_game/common/goods/00_goods.txt"]);
    }

    #[test]
    fn reads_zip_entries_of_each_compression_method() {
        let tmp = zip_with_files(&[
            (
                "stored.txt",
                b"stored contents",
                rawzip::CompressionMethod::STORE,
            ),
            (
                "deflated.txt",
                b"deflated contents",
                rawzip::CompressionMethod::DEFLATE,
            ),
            (
                "zstd.txt",
                b"zstd contents",
                rawzip::CompressionMethod::ZSTD,
            ),
        ]);

        let source = Source::open(tmp.path()).unwrap();
        assert_eq!(source.read("stored.txt").unwrap(), b"stored contents");
        assert_eq!(source.read("deflated.txt").unwrap(), b"deflated contents");
        assert_eq!(source.read("zstd.txt").unwrap(), b"zstd contents");
    }

    fn dir_with(files: &[(&str, &str)]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for (path, contents) in files {
            let path = dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
        dir
    }

    #[test]
    fn mod_files_override_and_replace_paths_hide_game_files() {
        let game = dir_with(&[
            ("common/countries/France.txt", "game"),
            ("common/countries/sub/keep.txt", "game"),
            ("common/religions/00_religion.txt", "game"),
            ("map/Terrain.bmp", "game"),
            ("map/rivers.bmp", "game"),
        ]);
        let game_mod = dir_with(&[
            ("common/countries/Anbennar.txt", "mod"),
            ("common/religions/00_religion.txt", "mod"),
            ("common/religions/anb.txt", "mod"),
            ("map/terrain.bmp", "mod"),
        ]);
        let game_mod = ModSource {
            source: Source::open(game_mod.path()).unwrap(),
            replace_paths: vec![String::from("Common/countries")],
        };
        let game = Source::open(game.path()).unwrap();
        let files = GameFiles::new(game, vec![game_mod]).unwrap();

        // The replaced directory loses the game's files, but not its subdirectories
        assert_eq!(
            files.list("common", &[".txt"]),
            vec![
                "common/countries/Anbennar.txt",
                "common/countries/sub/keep.txt",
                "common/religions/00_religion.txt",
                "common/religions/anb.txt",
            ]
        );
        assert!(!files.exists("common/countries/France.txt"));
        let read = |path| files.read_to_string(path).unwrap();
        assert_eq!(read("common/religions/00_religion.txt"), "mod");
        // The override ignores case, whichever spelling the reader asks for
        assert_eq!(read("map/Terrain.bmp"), "mod");
        assert_eq!(read("map/rivers.bmp"), "game");
    }
}
