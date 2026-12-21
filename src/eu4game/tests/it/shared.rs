use crate::request;
use eu4game::Eu4GameError;
use eu4game::shared::Eu4Parser;
use eu4save::Eu4Date;
use pdx_tokens::FlatResolver;
use rstest::rstest;

/// The browser hashes a save as the game wrote it, and the server hashes the
/// save as [`pdx_save_codec`] encoded it for upload.
#[rstest]
#[case::ironman("kandy2.bin.eu4", "DnGiLWsUVfqeib5qNqeiJzJlO84vUmYtdIwvJy0zj1o=")]
#[case::zipped_text("PREMADE2.eu4", "EtxUdRTtSjyrN1RD/K7JFccFhdA9VxUFmzVvkrksP/4=")]
#[case::text("PREMADE1.eu4.zst", "j/HkF1HFvJWMfAEwRPnj2naBh7Y+QoBx6RTj07nn1ck=")]
fn content_hash_is_stable(#[case] name: &str, #[case] expected: &str) {
    let hash = |data: &[u8]| Eu4Parser::new().with_hash(true).parse(data).unwrap().hash;
    let local = pdx_save_codec::download(request(name)).unwrap();
    assert_eq!(hash(&local).as_deref(), Some(expected));
    let upload = pdx_save_codec::compress(local.clone()).unwrap();
    assert_ne!(upload, local);
    assert_eq!(hash(&upload).as_deref(), Some(expected));
}

#[test]
fn only_binary_saves_need_tokens() {
    let tokens = FlatResolver::empty();
    let binary = Eu4Parser::new().parse_with(&request("kandy2.bin.eu4"), &tokens);
    assert!(matches!(binary, Err(Eu4GameError::MissingTokens)));
    let text = Eu4Parser::new()
        .parse_with(&request("PREMADE2.eu4"), &tokens)
        .unwrap();
    assert_eq!(text.save.meta.date, Eu4Date::from_ymd(1495, 1, 20));
}
