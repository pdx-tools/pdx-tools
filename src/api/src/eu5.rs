use axum::{Json, body::Bytes, http::StatusCode};
use eu5app::{Eu5LoadError, Eu5UploadMetadata};
use pdx_tokens::Eu5FlatTokens;

#[tracing::instrument(name = "eu5.parse", skip(data), fields(request_bytes = data.len()))]
pub async fn metadata(data: Bytes) -> Result<Json<Eu5UploadMetadata>, StatusCode> {
    let result = tokio::task::block_in_place(|| parse_metadata(&data));
    result.map(Json).map_err(|error| {
        tracing::warn!(%error, "EU5 metadata parsing failed");
        StatusCode::BAD_REQUEST
    })
}

fn parse_metadata(data: &[u8]) -> Result<Eu5UploadMetadata, Eu5LoadError> {
    eu5app::upload_metadata(data, Eu5FlatTokens::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(pdx_fixtures::request("eu5", name)).unwrap()
    }

    #[test]
    fn parses_player_eu5_metadata() {
        for (name, minor, tag, country_name) in [
            ("debug-1.4.eu5", 4, "GRL", "Greenland"),
            (
                "SP_ironman_95ff2d32-01d9-446a-98bb-9eec434606a5.eu5",
                2,
                "NOR",
                "Norway",
            ),
        ] {
            let metadata = parse_metadata(&fixture(name)).expect(name);
            assert_eq!(metadata.version.major, 1, "{name}");
            assert_eq!(metadata.version.minor, minor, "{name}");
            assert_eq!(metadata.players, vec!["comagoosie".to_string()], "{name}");

            let country = metadata.player_country.expect(name);
            assert_eq!(country.tag, tag, "{name}");
            assert_eq!(country.flag, tag, "{name}");
            assert_eq!(country.name.as_deref(), Some(country_name), "{name}");
        }
    }

    const DEBUG_HASH: &str = "zILfeUMVpVJEOwsiA0M+OTc1eFPkSN1R7paIPjkoMgo=";

    /// The hash identifies the content of a save, so a transcode keeps it.
    fn content_hash(name: &str) -> String {
        let data = fixture(name);
        let hash = parse_metadata(&data).expect(name).hash;
        let transcoded = pdx_save_codec::compress(data).expect(name);
        let metadata = parse_metadata(&transcoded).expect(name);
        assert_eq!(metadata.hash, hash, "{name} transcoded");
        hash
    }

    #[test]
    fn text_content_hash_is_pinned() {
        assert_eq!(content_hash("debug-1.4.eu5"), DEBUG_HASH);
    }

    #[test]
    fn binary_content_hash_is_pinned() {
        assert_eq!(
            content_hash("SP_ironman_95ff2d32-01d9-446a-98bb-9eec434606a5.eu5"),
            "jr5ATXsQ496z8QcVX+07k2r4VbnqaCYjUfQYg6r1avk="
        );
    }

    #[test]
    fn hash_covers_the_gamestate() {
        let mut data = fixture("debug-1.4.eu5");
        let marker = b"comagoosie";
        let tail = data.len() - 64;
        let at = data[tail..]
            .windows(marker.len())
            .rposition(|window| window == marker)
            .expect("player name at the end of the gamestate");
        data[tail + at + marker.len() - 1] = b'a';
        assert_ne!(parse_metadata(&data).unwrap().hash, DEBUG_HASH);
    }

    #[test]
    fn parses_binary_observer_eu5_metadata() {
        let data = fixture("SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5");
        let metadata = parse_metadata(&data).expect("parse binary EU5 metadata");
        assert_eq!(metadata.version.major, 1);
        assert_eq!(metadata.version.minor, 4);

        // The fixture is an observer game, so it has no players and no
        // player country.
        assert!(metadata.players.is_empty());
        assert!(metadata.player_country.is_none());
    }
}
