use hoi4app::{CountryPage, CountryRow, GameFiles, SaveSummary, World};
use hoi4save::models::Hoi4Save;
use hoi4save::{BasicTokenResolver, Hoi4File};
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, LazyLock};

struct Assets {
    tokens: BasicTokenResolver,
    game: Arc<GameFiles>,
}

/// `None` without the private tokens and the compiled game files, so that
/// contributors skip the tests. `PDX_REQUIRE_TEST_ASSETS=1` turns the skip
/// into a failure.
static ASSETS: LazyLock<Option<Assets>> = LazyLock::new(|| {
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets");
    let read = |path: &str| std::fs::read(assets.join(path));
    if let (Ok(tokens), Ok(game)) = (read("tokens/hoi4.txt"), read("game/hoi4/1.20/game.zip")) {
        return Some(Assets {
            tokens: BasicTokenResolver::from_text_lines(tokens.as_slice()).unwrap(),
            game: Arc::new(GameFiles::read(&game).unwrap()),
        });
    }
    let message = "needs the private HOI4 tokens and the compiled game files (maintainers: mise run admin:assets:sync, then mise run admin:assets:compile:all)";
    let is_required = std::env::var("PDX_REQUIRE_TEST_ASSETS").as_deref() == Ok("1");
    assert!(!is_required, "{message}");
    let _ = writeln!(std::io::stderr(), "skipped: {message}");
    None
});

pub struct Loaded {
    pub world: World,
    pub summary: SaveSummary,
}

impl Loaded {
    pub fn country(&self, tag: &str) -> &CountryRow {
        let mut countries = self.summary.countries.iter();
        countries.find(|x| x.tag == tag).unwrap()
    }

    pub fn page(&self, tag: &str) -> CountryPage {
        self.world.country_page(self.country(tag).row).unwrap()
    }

    pub fn tag(&self, row: u32) -> &str {
        &self.summary.countries[row as usize].tag
    }
}

/// January 1938: Japan fights the Chinese United Front.
pub fn war_in_china() -> Option<Loaded> {
    Some(open(parse("MAN_1938.hoi4")?))
}

/// February 1941: the Axis holds France, and Japan the north of China.
pub fn world_war() -> Option<&'static Loaded> {
    static LOADED: LazyLock<Option<Loaded>> = LazyLock::new(|| world_war_with(|_| {}));
    LOADED.as_ref()
}

/// The save of [`world_war`] after a change, for what no save fixture has
pub fn world_war_with(change: impl FnOnce(&mut Hoi4Save)) -> Option<Loaded> {
    static SAVE: LazyLock<Option<Hoi4Save>> = LazyLock::new(|| parse("ironman-1.19.hoi4"));
    let mut save = SAVE.clone()?;
    change(&mut save);
    Some(open(save))
}

/// February 1947, of version 1.17, whose map has other states than the game
/// files. Two countries have a player.
pub fn after_the_war() -> Option<Loaded> {
    Some(open(parse("GER_1947_02_03_04.hoi4")?))
}

fn parse(name: &str) -> Option<Hoi4Save> {
    let assets = ASSETS.as_ref()?;
    let data = std::fs::read(pdx_fixtures::request("hoi4", name)).unwrap();
    let save = Hoi4File::from_slice(&data).and_then(|x| x.parse_save(&assets.tokens));
    Some(save.unwrap_or_else(|e| panic!("{name}: {e}")))
}

fn open(save: Hoi4Save) -> Loaded {
    let game = ASSETS.as_ref().map(|x| Arc::clone(&x.game));
    let world = World::new(save, game);
    let summary = world.summary();
    Loaded { world, summary }
}
