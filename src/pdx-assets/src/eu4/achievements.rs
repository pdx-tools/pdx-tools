use anyhow::Context;
use eu4game::game_data::game_install::sprites;
use regex::Regex;
use std::collections::HashMap;
use std::path::PathBuf;

pub fn achievement_images(data: &[u8]) -> anyhow::Result<HashMap<i32, PathBuf>> {
    let sprites = sprites::parse_sprites(data)?;
    let re = Regex::new(r"^GFX_achievement_(\d+)$").unwrap();

    let mut images = HashMap::new();
    for sprite in sprites {
        let Some(id) = re.captures(&sprite.name).and_then(|cap| cap.get(1)) else {
            continue;
        };
        let id = id.as_str().parse::<i32>();
        let id = id.with_context(|| format!("{} has an id out of range", sprite.name))?;
        images.insert(id, sprite.texturefile);
    }
    Ok(images)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_achievements() {
        let data = include_bytes!("../../tests/fixtures/interface/achievements.gfx");
        let images = achievement_images(&data[..]).unwrap();
        let first = images.get(&1).unwrap();
        assert_eq!(
            first,
            &PathBuf::from("gfx//interface//achievements//achievement_for_the_glory.dds")
        );

        let next = images.get(&260).unwrap();
        assert_eq!(
            next,
            &PathBuf::from("gfx/interface/achievements/achievement_dude_where_s_my_boat.dds")
        );
    }
}
