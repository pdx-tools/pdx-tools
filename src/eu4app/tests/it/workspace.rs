use crate::{read, workspace};
use eu4app::{Reparse, TimelineKind};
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

    // The timeline is on the last day when the later save comes in
    let end = ws.total_days();
    let _ = ws.timeline_advance(TimelineKind::Political, end);

    let later = read("ita2_later.eu4");
    let outcome = ws.reparse(&playthrough, &later, tokens.resolver());
    assert!(matches!(outcome.unwrap(), Reparse::Updated));
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 8, 1));
    let frame = ws.timeline_advance(TimelineKind::Political, end + 31);
    assert_eq!(frame.days, end + 31);
}
