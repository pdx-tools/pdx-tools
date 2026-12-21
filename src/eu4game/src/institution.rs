use crate::{game::Game, modifiers::ModifierSourceKind};
use eu4save::models::{Country, GameState, Province};

/// An institution of a game version, like `feudalism`, from
/// [`Game::institutions`]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Institution<'a> {
    name: &'a str,
    /// Its position in the order of [`Game::institutions`], by which saves
    /// list institutions
    index: usize,
}

impl<'a> Institution<'a> {
    pub fn name(&self) -> &'a str {
        self.name
    }

    /// Whether it has appeared in the world
    pub fn has_spawned(&self, game: &GameState) -> bool {
        game.institutions.get(self.index).is_some_and(|&x| x > 0)
    }

    pub fn is_embraced(&self, country: &Country) -> bool {
        country.institutions.get(self.index).is_some_and(|&x| x > 0)
    }

    /// How far it has spread in a province, up to 100
    pub fn progress(&self, province: &Province) -> f32 {
        let progress = province.institutions.get(self.index);
        progress.copied().unwrap_or_default()
    }
}

impl<'a> Game<'a> {
    /// The institutions in the order of the game files
    pub fn institutions(&self) -> impl Iterator<Item = Institution<'a>> + use<'a> {
        let names = self.modifiers().numbered(ModifierSourceKind::Institution);
        names
            .enumerate()
            .map(|(index, name)| Institution { name, index })
    }
}
