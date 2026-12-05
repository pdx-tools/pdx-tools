use crate::models::{
    AchievementCompatibility, AchievementsScore, CompletedAchievement, CountryInfo,
    FileObservationFrequency, GameVersion, GreatPower, LocalizedTag, Monitor, PlayerHistory,
    Reparse, SaveInfo, SaveMode, TagTransition,
};
use eu4game::{
    Eu4GameError, SaveGameQuery,
    achievements::AchievementHunter,
    game::Game,
    shared::{Eu4Parser, playthrough_id},
};
use eu4save::{
    CountryTag, Encoding, Eu4Date, PdsDate, TagResolver, eu4_start_date,
    models::{Country, Eu4Save},
    query::{NationEventKind, NationEvents, ProvinceOwners, Query, ReligionLookup},
};
use pdx_tokens::FlatResolver;
use std::collections::{HashMap, HashSet};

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
}

#[cfg(feature = "embedded")]
impl Eu4Workspace<'static> {
    pub fn embedded(save: Eu4Save, encoding: Encoding) -> Self {
        let version = &save.meta.savegame_version;
        let game = Game::new(version);
        let color_index = eu4game_data::screenshot_assets(version.second)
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
        let query = Query::from_save(save);
        let province_owners = query.province_owners();
        let nation_events = query.nation_events(&province_owners);
        let player_histories = query.player_histories(&nation_events);
        let tag_resolver = query.tag_resolver(&nation_events);
        let religion_lookup = query.religion_lookup();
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
        }
    }

    pub fn reparse(
        &mut self,
        frequency: FileObservationFrequency,
        data: &[u8],
        tokens: &FlatResolver,
    ) -> Result<Reparse, Eu4GameError> {
        let meta = eu4game::shared::parse_meta(data, tokens)?;

        let prev_date = self.query.save().meta.date;

        let too_soon = Ok(Reparse::TooSoon { date: meta.date });
        use FileObservationFrequency as FOF;
        match frequency {
            FOF::Daily if meta.date == prev_date => return too_soon,
            FOF::Monthly
                if meta.date.year() == prev_date.year()
                    && meta.date.month() == prev_date.month() =>
            {
                return too_soon;
            }
            FOF::Yearly if meta.date.year() == prev_date.year() => return too_soon,
            _ => {}
        }

        let parsed = Eu4Parser::new().parse_with(data, tokens)?;
        let color_index = std::mem::take(&mut self.color_index);
        *self = Self::new(parsed.save, parsed.encoding, self.game, color_index);
        Ok(Reparse::Updated)
    }

    pub fn query(&self) -> &Query {
        &self.query
    }

    pub fn game(&self) -> &Game<'g> {
        &self.game
    }

    pub fn encoding(&self) -> Encoding {
        self.encoding
    }

    pub fn get_meta_raw(&self) -> &'_ eu4save::models::Meta {
        &self.query.save().meta
    }

    pub fn savefile_warnings(&self) -> Vec<String> {
        let mut warnings = Vec::new();
        if self.query.save().game.provinces.len() != self.game.total_provinces() {
            warnings.push(String::from("Vanilla province data not detected so the map may not be representative of the save."))
        }

        warnings
    }

    pub fn get_achievements(&self) -> AchievementsScore {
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

    pub fn get_countries(&self) -> Vec<CountryInfo> {
        let mut results: Vec<_> = self
            .query
            .countries()
            .filter(|x| x.tag.is_some())
            .map(|x| {
                let name = self
                    .game
                    .localize_country(&x.tag)
                    .or_else(|| x.country.name.clone())
                    .unwrap_or_else(|| x.tag.to_string());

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

    pub fn get_players(&self) -> HashMap<&str, &str> {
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

    pub fn get_player_histories(&self) -> Vec<PlayerHistory> {
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);
        let mut data = self
            .query
            .player_histories(&self.nation_events)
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

    pub fn get_lucky_countries(&self) -> Vec<LocalizedTag> {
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

    pub fn get_great_powers(&self) -> Vec<GreatPower> {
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

    pub fn get_alive_countries(&self) -> Vec<CountryTag> {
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

    pub fn get_starting_country(&self) -> Option<CountryTag> {
        self.query.starting_country(&self.player_histories)
    }

    pub fn localize_country(&self, tag: String) -> String {
        if let Ok(tag) = tag.parse::<CountryTag>() {
            let save_game_query = SaveGameQuery::new(&self.query, &self.game);
            save_game_query.localize_country(&tag)
        } else {
            panic!("Country tags should only be strings");
        }
    }

    pub(crate) fn localize_tag(&self, tag: CountryTag) -> LocalizedTag {
        let save_game_query = SaveGameQuery::new(&self.query, &self.game);
        let name = save_game_query.localize_country(&tag);
        LocalizedTag { tag, name }
    }

    pub fn get_start_date(&self) -> String {
        self.query.save().game.start_date.iso_8601().to_string()
    }

    pub fn get_total_days(&self) -> i32 {
        self.query
            .save()
            .game
            .start_date
            .days_until(&self.query.save().meta.date)
    }

    pub fn days_to_date(&self, days: f64) -> String {
        let days = days.trunc() as i32;
        self.query
            .save()
            .game
            .start_date
            .add_days(days)
            .iso_8601()
            .to_string()
    }

    pub fn date_to_days(&self, date: &str) -> Option<i32> {
        let date = Eu4Date::parse(date.replace('-', ".")).ok()?;
        let days = self.query.save().game.start_date.days_until(&date);
        if days < 0 { None } else { Some(days) }
    }

    pub fn save_info(&self) -> SaveInfo {
        SaveInfo {
            mode: self.save_mode(),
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

    fn save_mode(&self) -> SaveMode {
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

    pub fn monitoring_data(&self) -> Monitor {
        let players: HashSet<_> = self.all_players().drain(..).collect();
        let country_data = players
            .iter()
            .filter_map(|x| self.query.save_country(x))
            .map(|c| self.get_country_details(c))
            .collect();

        Monitor {
            date: self.query.save().meta.date,
            countries: country_data,
        }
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
