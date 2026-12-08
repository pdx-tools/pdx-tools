use crate::{read, workspace};
use eu4app::Reparse;
use eu4game::shared::Eu4Parser;
use eu4save::Eu4Date;

#[test]
fn reparse_keeps_the_save_of_its_campaign() {
    if crate::skip_without_assets() {
        return;
    }
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let mut ws = workspace("ita2.eu4");
    let playthrough = ws.info().playthrough_id;

    let other = read("gra.eu4");
    let outcome = ws.reparse(&playthrough, &other, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::OtherCampaign));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 7, 1));
    assert_eq!(ws.content_hash(), None);

    let later = read("ita2_later.eu4");
    let outcome = ws.reparse(&playthrough, &later, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::Updated));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 8, 1));
    let imported = Eu4Parser::new().with_hash(true).parse(&later).unwrap();
    assert_eq!(ws.content_hash(), imported.hash.as_deref());
}
