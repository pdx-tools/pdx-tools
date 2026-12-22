use crate::{game::Game, modifiers::ModifierSourceKind};
use eu4save::models::{Country, GameState, Province};

/// An institution of a save, like `feudalism`, from [`Game::institutions`]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Institution<'a> {
    name: Option<&'a str>,
    /// Its position in the order of [`Game::institutions`], by which saves
    /// list institutions
    index: usize,
}

impl<'a> Institution<'a> {
    /// None for one beyond those of the game version, which a mod adds
    pub fn name(&self) -> Option<&'a str> {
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
    /// The institutions of a save: those of the game version in the order of
    /// the game files, then any that a mod adds. Saves do not name them, so
    /// one that a mod puts among the others is taken for the one it displaces.
    pub fn institutions(
        &self,
        save: &GameState,
    ) -> impl Iterator<Item = Institution<'a>> + use<'a> {
        let names = self.modifiers().numbered(ModifierSourceKind::Institution);
        names
            .map(Some)
            .chain(std::iter::repeat(None))
            .take(save.institutions.len())
            .enumerate()
            .map(|(index, name)| Institution { name, index })
    }
}
