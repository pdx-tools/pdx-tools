use crate::request;
use eu4game::Eu4GameError;
use eu4game::shared::Eu4Parser;
use eu4save::{Eu4Date, Eu4File};
use pdx_tokens::FlatResolver;
use rstest::rstest;
use std::io::Read;

/// The browser hashes a save as the game wrote it while it copies it, and the
/// server hashes the save as [`pdx_save_codec`] encoded it for upload.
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

    let mut parser = Eu4Parser::new();
    parser.with_hash(true);
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let tokens = tokens.resolver();
    let (read, copy) = if local.starts_with(b"EU4") {
        let parse = |x: &mut dyn Read| parser.parse_stream(x, tokens).unwrap();
        pdx_save_codec::copy_stream(local.as_slice(), 3, parse).unwrap()
    } else {
        parser.parse_and_copy(local.clone(), 3, tokens).unwrap()
    };
    assert_eq!(read.hash.as_deref(), Some(expected));
    assert_eq!(hash(&copy).as_deref(), Some(expected));
    // The copy uploads like the save, and its download is what the game loads.
    let upload = pdx_save_codec::compress(copy.clone()).unwrap();
    assert_eq!(hash(&upload).as_deref(), Some(expected));
    let restored = pdx_save_codec::download(copy).unwrap();
    assert_eq!(hash(&restored).as_deref(), Some(expected));
    assert_eq!(
        Eu4File::from_slice(&restored).unwrap().encoding(),
        read.encoding
    );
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
