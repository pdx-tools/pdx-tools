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

    /// Fetch a save fixture from the CDN into the shared EU5 save cache.
    fn fixture(name: &str) -> Vec<u8> {
        let cache = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../assets/saves/eu5")
            .join(name);
        pdx_assets::http::request_at(format!("eu5-saves/{name}"), cache)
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

    #[test]
    fn hash_covers_the_gamestate() {
        let mut data = fixture("debug-1.4.eu5");
        let original = parse_metadata(&data).expect("parse EU5 metadata");

        // Change one byte at the end of the gamestate. The metadata at the
        // start of the file is not affected, so only a hash that covers the
        // gamestate can change.
        let marker = b"comagoosie";
        let tail = &data[data.len() - 64..];
        let at = tail
            .windows(marker.len())
            .rposition(|window| window == marker)
            .expect("player name at the end of the gamestate");
        let at = data.len() - 64 + at + marker.len() - 1;
        data[at] = b'a';
        let altered = parse_metadata(&data).expect("parse altered EU5 metadata");
        assert_eq!(altered.playthrough_name, original.playthrough_name);
        assert_ne!(altered.hash, original.hash);
    }

    #[test]
    fn parses_binary_observer_eu5_metadata() {
        let data = fixture("SP_MLO_1617_04_01_166d38a1-bffb-4182-9e37-9540b0c2ac4f.eu5");
        let metadata = parse_metadata(&data).expect("parse binary EU5 metadata");
        assert_eq!(metadata.version.major, 1);
        assert_eq!(metadata.version.minor, 4);
        assert!(!metadata.playthrough_name.is_empty());

        // The fixture is an observer game, so it has no players and no
        // player country.
        assert!(metadata.players.is_empty());
        assert!(metadata.player_country.is_none());
    }

    #[test]
    fn parses_transcoded_eu5_metadata() {
        let data = fixture("debug-1.4.eu5");
        let original = parse_metadata(&data).expect("parse EU5 metadata");
        let compressed = pdx_save_codec::compress(data).expect("transcode EU5 fixture");
        assert!(compressed.len() < 90 * 1024 * 1024);
        let metadata = parse_metadata(&compressed).expect("parse transcoded EU5 metadata");
        assert_eq!(metadata.version.major, 1);

        // The hash identifies the content, so a transcode must not change it.
        assert_eq!(metadata.hash, original.hash);
    }
}
