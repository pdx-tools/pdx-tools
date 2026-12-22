use crate::request;
use eu4game::Eu4GameError;
use eu4game::shared::Eu4Parser;
use eu4save::Eu4Date;
use pdx_tokens::FlatResolver;
use rstest::rstest;
use std::io::Read;

/// The browser hashes a save while it copies it, and the server hashes a copy
/// of that form. A download of the copy is again what the game loads.
#[rstest]
#[case::ironman("kandy2.bin.eu4", "DnGiLWsUVfqeib5qNqeiJzJlO84vUmYtdIwvJy0zj1o=")]
#[case::zipped_text("PREMADE2.eu4", "EtxUdRTtSjyrN1RD/K7JFccFhdA9VxUFmzVvkrksP/4=")]
#[case::text("PREMADE1.eu4.zst", "j/HkF1HFvJWMfAEwRPnj2naBh7Y+QoBx6RTj07nn1ck=")]
fn content_hash_is_stable(#[case] name: &str, #[case] expected: &str) {
    let mut parser = Eu4Parser::new();
    parser.with_hash(true);
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let tokens = tokens.resolver();
    let local = pdx_save_codec::download(request(name)).unwrap();
    let (read, copy) = if local.starts_with(b"EU4") {
        let parse = |x: &mut dyn Read| parser.parse_stream(x, tokens).unwrap();
        pdx_save_codec::copy_stream(local.as_slice(), 3, parse).unwrap()
    } else {
        parser.parse_and_copy(local.clone(), 3, tokens).unwrap()
    };
    assert_eq!(read.hash.as_deref(), Some(expected));
    assert_ne!(copy, local);
    let restored = pdx_save_codec::download(copy.clone()).unwrap();
    for data in [copy, restored] {
        let again = parser.parse_with(&data, tokens).unwrap();
        assert_eq!(again.hash.as_deref(), Some(expected));
        assert_eq!(again.encoding, read.encoding);
    }
}

#[test]
fn a_save_that_the_codec_does_not_take_is_its_own_copy() {
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let mut save = request("kandy2.bin.eu4");
    // The parser searches further back for the end of the archive.
    save.resize(save.len() + 5000, 0);
    let copy = Eu4Parser::new().parse_and_copy(save.clone(), 3, tokens.resolver());
    assert!(copy.unwrap().1 == save);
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
