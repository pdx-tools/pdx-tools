use crate::{game::Game, modifiers::ModifierSourceKind as Kind};
use eu4save::{CountryTag, models::Country, query::Query};

/// What a save refers to in the game data of its version
#[derive(Debug, Clone, Copy)]
pub struct SaveGameQuery<'a> {
    query: &'a Query,
    game: Game<'a>,
}

impl<'a> SaveGameQuery<'a> {
    pub fn new(query: &'a Query, game: Game<'a>) -> Self {
        SaveGameQuery { query, game }
    }

    pub fn localize_country(&self, tag: &CountryTag) -> String {
        self.game
            .localize_country(tag)
            .or_else(|| {
                self.query
                    .country(tag)
                    .and_then(|x| x.name.as_ref())
                    .filter(|name| !name.is_empty())
                    .cloned()
            })
            .unwrap_or_else(|| tag.to_string())
    }

    /// The trade goods that a country has the trading in bonus of
    pub fn traded_goods(&self, country: &'a Country) -> impl Iterator<Item = &'a str> + use<'a> {
        let catalog = self.game.modifiers();
        // Numbered from 1, where 0 is no goods
        let positions = country
            .traded_bonus
            .iter()
            .filter_map(|&x| usize::from(x).checked_sub(1));
        positions.filter_map(move |x| catalog.numbered(Kind::TradeGood).nth(x))
    }

    /// The icon that a country last commissioned as Orthodox, which it keeps
    /// after it converts
    pub fn orthodox_icon(&self, country: &Country) -> Option<&'a str> {
        let position = usize::try_from(country.current_icon?).ok()?;
        self.game
            .modifiers()
            .numbered(Kind::OrthodoxIcon)
            .nth(position)
    }

    /// The religions that a country has harmonized with one by one, and not
    /// as a group
    pub fn harmonized_religions(
        &self,
        country: &'a Country,
    ) -> impl Iterator<Item = &'a str> + use<'a> {
        // Numbered in the order of the save, not of the game files
        let religions = &self.query.save().game.religions;
        let positions = country.harmonized_religions.iter();
        positions.filter_map(|&x| Some(religions.get(usize::from(x))?.0.as_str()))
    }

    /// The religious reforms that a country has passed, like
    /// `nahuatl_reform_1`, of those that give modifiers
    pub fn passed_religious_reforms(
        &self,
        country: &'a Country,
    ) -> impl Iterator<Item = &'a str> + use<'a> {
        let catalog = self.game.modifiers();
        let groups = country.active_religious_reform.iter();
        groups.flat_map(move |(group, passed)| {
            catalog
                .sources(Kind::ReligiousReform)
                .filter(move |row| row.subject() == Some(group))
                .filter(|row| passed.get(usize::from(row.part())) == Some(&1))
                .map(|row| row.name())
        })
    }

    /// Whether a country has passed every reform of its religion, or None
    /// for a country without religious reforms
    pub fn passed_every_religious_reform(&self, country: &Country) -> Option<bool> {
        let mut reforms = country
            .active_religious_reform
            .iter()
            .flat_map(|x| &x.1)
            .peekable();
        reforms.peek()?;
        Some(reforms.all(|&x| x != 0))
    }
}
