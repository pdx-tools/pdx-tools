use crate::models::{
    AchievementCompatibility, AchievementsScore, CompletedAchievement, CountryInfo, GameVersion,
    GreatPower, LocalizedTag, PlayerHistory, Reparse, SaveInfo, SaveMode, TagTransition,
};
use crate::timeline::TimelineCursor;
use eu4game::{
    Eu4GameError, SaveGameQuery,
    achievements::AchievementHunter,
    game::Game,
    province_control::ProvinceControl,
    shared::{Eu4Parser, playthrough_id},
};
use eu4save::{
    CountryTag, Encoding, Eu4Date, TagData, TagResolver, eu4_start_date,
    models::{Country, Eu4Save, Meta},
    query::{NationEventKind, NationEvents, ProvinceOwners, Query, ReligionLookup},
};
use pdx_tokens::FlatResolver;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

#[derive(Debug)]
pub struct Eu4Workspace<'g> {
    pub(crate) query: Query,
    pub(crate) game: Game<'g>,
    pub(crate) encoding: Encoding,
    pub(crate) color_index: Vec<u16>,
    pub(crate) province_owners: ProvinceOwners,
    pub(crate) nation_events: Vec<NationEvents>,
    pub(crate) player_histories: Vec<eu4save::query::PlayerHistory>,
    pub(crate) tag_resolver: TagResolver,
    pub(crate) religion_lookup: ReligionLookup,
    pub(crate) modifier_cache: crate::modifiers::ModifierCache,
    /// The owner and controller replay that war reports read their fort falls
    /// from, built on the first report's open
    pub(crate) war_control: OnceLock<Mutex<ProvinceControl>>,
    pub(crate) timeline_cursor: Option<TimelineCursor>,
}

#[cfg(feature = "embedded")]
impl Eu4Workspace<'static> {
    pub fn embedded(save: Eu4Save, encoding: Encoding) -> Self {
        let release = eu4game::game::save_release(&save.meta).expect("compiled EU4 assets");
        let game = Game::embedded(release);
        let color_index = release
            .color_index
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&x| u16::from_le_bytes(x))
            .collect();
        Self::new(save, encoding, game, color_index)
    }
}

impl<'g> Eu4Workspace<'g> {
    pub fn new(save: Eu4Save, encoding: Encoding, game: Game<'g>, color_index: Vec<u16>) -> Self {
        Self::from_query(Query::from_save(save), encoding, game, color_index)
    }

    fn from_query(query: Query, encoding: Encoding, game: Game<'g>, color_index: Vec<u16>) -> Self {
        let province_owners = query.province_owners();
        let nation_events = query.nation_events(&province_owners);
        let player_histories = query.player_histories(&nation_events);
        let tag_resolver = query.tag_resolver(&nation_events);
        let religion_lookup = query.religion_lookup();
        let modifier_cache =
            crate::modifiers::ModifierCache::new(query.save().game.countries.len());
        Self {
            query,
            game,
            encoding,
            color_index,
            province_owners,
            nation_events,
            player_histories,
            tag_resolver,
            religion_lookup,
            modifier_cache,
            war_control: OnceLock::new(),
            timeline_cursor: None,
        }
    }

    /// Replace the save with a new write of its file, unless the write
    /// holds another campaign.
    pub fn reparse(
        &mut self,
        playthrough: &str,
        data: &[u8],
        tokens: &FlatResolver,
    ) -> Result<Reparse, Eu4GameError> {
        let parsed = Eu4Parser::new().parse_with(data, tokens)?;
        let query = Query::from_save(parsed.save);
        if playthrough_id(&query) != playthrough {
            return Ok(Reparse::OtherCampaign);
        }

        let color_index = std::mem::take(&mut self.color_index);
        *self = Self::from_query(query, parsed.encoding, self.game, color_index);
        Ok(Reparse::Updated)
    }

    pub fn query(&self) -> &Query {
        &self.query
    }

    /// The map's color index of each province ID.
    pub fn color_index(&self) -> &[u16] {
        &self.color_index
    }

    pub fn game(&self) -> &Game<'g> {
        &self.game
    }

    /// The save read with its game data
    pub(crate) fn save_game(&self) -> SaveGameQuery<'_> {
        SaveGameQuery::new(&self.query, self.game)
    }

    pub fn encoding(&self) -> Encoding {
        self.encoding
    }

    pub fn meta(&self) -> &Meta {
        &self.query.save().meta
    }

    pub fn warnings(&self) -> Vec<String> {
        let mut warnings = Vec::new();
        if self.query.save().game.provinces.len() != self.game.total_provinces() {
            warnings.push(String::from("Vanilla province data not detected so the map may not be representative of the save."))
        }

        warnings
    }

    pub fn achievements(&self) -> AchievementsScore {
        let achieves = AchievementHunter::create(
            self.encoding,
            &self.query,
            &self.game,
            &self.player_histories,
        );
        let version = &self.query.save().meta.savegame_version;
        let patch = GameVersion {
            first: version.first,
            second: version.second,
            third: version.third,
            fourth: version.fourth,
        };

        let score = eu4_start_date().days_until(&self.query.save().meta.date);

        match achieves {
            Some(results) => {
                let list = eu4game::achievements::achievements();
                let completed: Vec<_> = results
                    .achievements()
                    .into_iter()
                    .filter(|x| x.completed())
                    .filter_map(|x| list.iter().find(|y| x.id == y.id))
                    .map(|x| CompletedAchievement {
                        id: x.id,
                        name: x.name.clone(),
                    })
                    .collect();

                AchievementsScore {
                    kind: AchievementCompatibility::Compatible,
                    patch,
                    score,
                    achievements: completed,
                }
            }
            None => AchievementsScore {
                kind: AchievementCompatibility::Incompatible,
                patch,
                score,
                achievements: Vec::with_capacity(0),
            },
        }
    }

    pub fn countries(&self) -> Vec<CountryInfo> {
        let mut results: Vec<_> = self
            .query
            .countries()
            .filter(|x| x.tag.is_some())
            .map(|x| {
                let name = self.localize_country(x.tag);
                let color = country_hex_color(x.country);
                CountryInfo {
                    tag: x.tag.to_string(),
                    name,
                    color,
                    is_alive: x.country.num_of_cities > 0,
                    is_human: x.country.human,
                    existed: x.country.monarch.is_some(),
                }
            })
            .collect();

        results.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        results
    }

    pub fn players(&self) -> HashMap<&str, &str> {
        self.query
            .save()
            .game
            .players_countries
            .as_chunks::<2>()
            .0
            .iter()
            .map(|d| (d[1].as_str(), d[0].as_str()))
            .collect()
    }

    pub fn player_histories(&self) -> Vec<PlayerHistory> {
        let save_game_query = self.save_game();
        let mut data = self
            .player_histories
            .iter()
            .map(|x| PlayerHistory {
                name: save_game_query.localize_country(&x.history.latest),
                latest: x.history.latest,
                player_names: x.player_names.clone(),
                annexed: x.history.events.last().and_then(|event| match event.kind {
                    NationEventKind::Annexed => Some(event.date),
                    _ => None,
                }),
                is_human: self
                    .query
                    .country(&x.history.stored)
                    .map(|x| x.human)
                    .unwrap_or(false),
                transitions: std::iter::once((
                    self.query.save().game.start_date,
                    x.history.initial,
                ))
                .chain(x.history.events.iter().filter_map(|x| match x.kind {
                    NationEventKind::TagSwitch(to) => Some((x.date, to)),
                    _ => None,
                }))
                .map(|(date, tag)| TagTransition {
                    name: save_game_query.localize_country(&tag),
                    tag,
                    date,
                })
                .collect(),
            })
            .collect::<Vec<_>>();

        data.sort_unstable_by(|a, b| {
            fn history_state(a: &PlayerHistory) -> i32 {
                if a.annexed.is_some() {
                    2
                } else if !a.is_human {
                    1
                } else {
                    0
                }
            }

            history_state(a)
                .cmp(&history_state(b))
                .then_with(|| a.name.cmp(&b.name))
        });

        data
    }

    pub fn lucky_countries(&self) -> Vec<LocalizedTag> {
        let mut v: Vec<_> = self
            .query
            .save()
            .game
            .countries
            .iter()
            .filter(|(_, country)| country.luck)
            .map(|(tag, _)| self.localize_tag(*tag))
            .collect();
        v.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        v
    }

    pub fn great_powers(&self) -> Vec<GreatPower> {
        let mut great_powers = self
            .query
            .countries()
            .filter(|x| x.country.num_of_cities > 0)
            .map(|x| GreatPower {
                country: self.localize_tag(x.tag),
                score: x.country.great_power_score,
            })
            .collect::<Vec<_>>();

        great_powers.sort_by(|a, b| a.score.total_cmp(&b.score).reverse());
        great_powers
    }

    pub fn alive_countries(&self) -> Vec<CountryTag> {
        self.query
            .save()
            .game
            .countries
            .iter()
            .filter(|(_tag, c)| c.num_of_cities > 0)
            .map(|(tag, _)| tag)
            .copied()
            .collect()
    }

    pub fn starting_country(&self) -> Option<CountryTag> {
        self.query.starting_country(&self.player_histories)
    }

    pub fn localize_country(&self, tag: CountryTag) -> String {
        self.save_game().localize_country(&tag)
    }

    /// The country that had a tag on a date. The save can name a tag that it
    /// tracks no country for, which then stands for itself.
    pub(crate) fn nation_at(&self, tag: CountryTag, date: Eu4Date) -> TagData {
        let resolved = self.tag_resolver.resolve(tag, date);
        resolved.unwrap_or(TagData {
            current: tag,
            stored: tag,
        })
    }

    pub(crate) fn localize_tag(&self, tag: CountryTag) -> LocalizedTag {
        let save_game_query = self.save_game();
        let name = save_game_query.localize_country(&tag);
        LocalizedTag { tag, name }
    }

    pub fn start_date(&self) -> Eu4Date {
        self.query.save().game.start_date
    }

    pub fn total_days(&self) -> i32 {
        self.query
            .save()
            .game
            .start_date
            .days_until(&self.query.save().meta.date)
    }

    pub fn date_at(&self, days: i32) -> Eu4Date {
        self.query.save().game.start_date.add_days(days)
    }

    pub fn info(&self) -> SaveInfo {
        SaveInfo {
            mode: self.mode(),
            encoding: self.encoding,
            gameplay_options: self.query.save().game.gameplay_settings.options.clone(),
            dlc: self.query.save().meta.dlc_enabled.clone(),
            playthrough_id: playthrough_id(&self.query),
            random_world: self.query.save().game.random_world,
            colonial_subjects: self.colonial_subjects(),
        }
    }

    fn colonial_subjects(&self) -> HashMap<CountryTag, (CountryTag, [u8; 3])> {
        self.query
            .save()
            .game
            .countries
            .iter()
            .filter_map(|(tag, country)| {
                let parent = country.colonial_parent?;
                Some((*tag, (parent, country.colors.country_color)))
            })
            .collect()
    }

    pub fn mode(&self) -> SaveMode {
        if eu4game::shared::is_multiplayer(&self.query) {
            return SaveMode::Multiplayer;
        }

        if !self.query.save().meta.is_ironman {
            return SaveMode::Normal;
        }

        let hunter = AchievementHunter::new(self.encoding, &self.query, &self.game);
        if hunter.is_some() {
            SaveMode::IronmanOk
        } else {
            SaveMode::IronmanNo
        }
    }

    pub(crate) fn all_players(&self) -> Vec<CountryTag> {
        // Previously this function used `players_countries`, however this
        // proved inaccurate.
        //
        // > `players_countries` seems to keep all players who played so it
        // > represent the number of unique players who played in that save. But
        // > the tags are not correct.
        //
        // https://discord.com/channels/712465396590182461/712465397135179778/1358140139301507433
        //
        // And then we eliminate players who have no cities, so they don't clog
        // up charts

        self.query
            .countries()
            .filter(|x| x.country.was_player && x.country.num_of_cities > 0)
            .map(|x| x.tag)
            .collect()
    }
}

pub(crate) fn country_hex_color(country: &Country) -> String {
    let colors = &country.colors.country_color;
    hex_color([colors[0], colors[1], colors[2]])
}

pub(crate) fn hex_color(colors: [u8; 3]) -> String {
    if colors[0] > 230 && colors[1] > 230 && colors[2] > 230 {
        format!(
            "#{:02x}{:02x}{:02x}",
            255 - colors[0],
            255 - colors[1],
            255 - colors[2]
        )
    } else {
        format!("#{:02x}{:02x}{:02x}", colors[0], colors[1], colors[2])
    }
}
