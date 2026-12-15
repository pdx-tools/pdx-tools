use crate::workspace;
use eu4app::{
    CountryHistoryEventKind, CountryHistoryMonarch, Eu4Workspace, MonarchKind, RulerRegency,
};
use eu4save::{CountryTag, PdsDate};

fn history_monarch(ws: &Eu4Workspace, tag: &[u8; 3], date: &str) -> CountryHistoryMonarch {
    let country = ws.query().save_country(&CountryTag::new(*tag)).unwrap();
    ws.country_history(country)
        .unwrap()
        .data
        .into_iter()
        .flat_map(|year| year.events)
        .find_map(|x| match x.event {
            CountryHistoryEventKind::Monarch(m) if x.date.iso_8601().to_string() == date => Some(m),
            _ => None,
        })
        .unwrap()
}

fn ruler(ws: &Eu4Workspace, tag: &[u8; 3]) -> (String, Option<RulerRegency>) {
    let country = ws.query().save_country(&CountryTag::new(*tag)).unwrap();
    let ruler = ws.country_details(country).ruler;
    (ruler.name, ruler.regency)
}

#[test]
fn regency_council_before_1_31() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("patch130.eu4");
    let council = RulerRegency::Regent { estate: None };
    assert_eq!(
        ruler(&ws, b"CRO"),
        (String::from("(Regency Council)"), Some(council))
    );
}

#[test]
fn regencies_since_1_31() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("gra.eu4");
    let council = RulerRegency::Regent { estate: None };

    let history_council = history_monarch(&ws, b"CRO", "1444-11-11");
    assert_eq!(history_council.name, "");
    assert_eq!(history_council.regency, Some(council.clone()));

    let nobles = RulerRegency::Regent {
        estate: Some(String::from("nobles")),
    };
    assert_eq!(
        ruler(&ws, b"ORL"),
        (String::from("Enguerrand de Rohan"), Some(nobles))
    );

    let queen = history_monarch(&ws, b"HUN", "1455-02-22");
    assert!(matches!(queen.kind, MonarchKind::Queen));
    assert_eq!(queen.name, "Anna");
    assert_eq!(queen.regency, None);

    let hungary = ws.query().save_country(&CountryTag::new(*b"HUN")).unwrap();
    let rulers = ws.country_rulers(hungary);
    let anna = rulers.iter().find(|x| x.name == "Anna").unwrap();
    assert_eq!(anna.start, "1460-12-04");
    assert_eq!(anna.regency, Some(RulerRegency::Consort));
    let rulers_council = rulers.iter().find(|x| x.start == "1445-06-26").unwrap();
    assert_eq!(rulers_council.name, "(Regency Council)");
    assert_eq!(rulers_council.regency, Some(council));

    assert_eq!(
        ruler(&ws, b"HUN"),
        (String::from("Anna"), Some(RulerRegency::Consort))
    );
}
