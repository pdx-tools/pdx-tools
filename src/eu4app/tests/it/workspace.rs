use crate::{read, workspace};
use eu4app::{FileObservationFrequency, Reparse};
use eu4save::Eu4Date;

#[test]
fn reparse_respects_the_frequency() {
    if crate::skip_without_assets() {
        return;
    }
    let tokens = pdx_tokens::Eu4FlatTokens::new();
    let mut ws = workspace("ita2.eu4");
    let same = read("ita2.eu4");
    let later = read("ita2_later.eu4");
    let august = Eu4Date::from_ymd(1528, 8, 1);

    let reparse = |ws: &mut eu4app::Eu4Workspace, frequency, data: &[u8]| {
        ws.reparse(frequency, data, tokens.resolver()).unwrap()
    };
    assert!(matches!(
        reparse(&mut ws, FileObservationFrequency::Daily, &same),
        Reparse::TooSoon { .. }
    ));
    assert!(
        matches!(reparse(&mut ws, FileObservationFrequency::Yearly, &later), Reparse::TooSoon { date } if date == august)
    );
    assert_eq!(ws.meta().date, Eu4Date::from_ymd(1528, 7, 1));
    assert!(matches!(
        reparse(&mut ws, FileObservationFrequency::Monthly, &later),
        Reparse::Updated
    ));
    assert_eq!(ws.meta().date, august);
}
