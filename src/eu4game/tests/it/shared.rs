use crate::request;
use eu4game::Eu4GameError;
use eu4game::shared::Eu4Parser;
use eu4save::Eu4Date;
use pdx_tokens::FlatResolver;

#[test]
fn content_hash_is_stable() {
    let hash = |name| {
        Eu4Parser::new()
            .with_hash(true)
            .parse(&request(name))
            .unwrap()
            .hash
    };
    assert_eq!(
        hash("kandy2.bin.eu4").as_deref(),
        Some("DnGiLWsUVfqeib5qNqeiJzJlO84vUmYtdIwvJy0zj1o=")
    );
    assert_eq!(
        hash("PREMADE1.eu4.zst").as_deref(),
        Some("j/HkF1HFvJWMfAEwRPnj2naBh7Y+QoBx6RTj07nn1ck=")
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
