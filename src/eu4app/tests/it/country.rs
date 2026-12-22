use crate::{parse, workspace};
use eu4app::{CountryHistoryEventKind, Eu4Workspace};
use eu4save::{CountryTag, ProvinceId};

#[test]
fn ruler_averages() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("gra.eu4");
    let orleans = ws.query().save_country(&CountryTag::new(*b"ORL")).unwrap();
    let rulers: Vec<_> = ws
        .country_rulers(orleans)
        .into_iter()
        .map(|x| {
            (
                x.name,
                x.reign,
                [x.avg_adm, x.avg_dip, x.avg_mil],
                [x.avg_dur_adm, x.avg_dur_dip, x.avg_dur_mil],
            )
        })
        .collect();
    assert_eq!(
        rulers,
        vec![
            (
                String::from("Charles I"),
                560,
                [1.0, 3.0, 0.0],
                [1.0, 3.0, 0.0]
            ),
            (
                String::from("Jeanne"),
                29,
                [2.0, 2.5, 1.5],
                [647.0 / 589.0, 1738.0 / 589.0, 87.0 / 589.0]
            ),
            (
                String::from("Enguerrand de Rohan"),
                87,
                [8.0 / 3.0, 11.0 / 3.0, 8.0 / 3.0],
                [995.0 / 676.0, 2260.0 / 676.0, 522.0 / 676.0]
            ),
        ]
    );
}

#[test]
fn cultures_religions_and_states_have_their_game_names() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("Lippe.eu4");
    let castile = ws.query().save_country(&CountryTag::new(*b"CAS")).unwrap();

    let states = ws.country_states(castile);
    let basque = states.iter().find(|x| x.state.id == "basque_country");
    assert_eq!(basque.unwrap().state.name, "Vasconia");

    let cultures = ws.country_cultures(castile.tag);
    let castilian = cultures.iter().find(|x| x.id == "castillian");
    assert_eq!(castilian.unwrap().name, "Castilian");

    let details = ws.country_details(castile);
    assert_eq!(details.primary_culture, "Castilian");
    assert_eq!(details.ruler.religion, "Catholic");

    let toledo = ws.province_details(ProvinceId::new(217)).unwrap();
    assert_eq!(toledo.culture.as_deref(), Some("Castilian"));

    let history = ws.country_history(castile).unwrap();
    let religions: Vec<_> = history
        .data
        .iter()
        .flat_map(|year| &year.events)
        .filter_map(|x| match &x.event {
            CountryHistoryEventKind::Monarch(m) => m.religion.as_ref(),
            _ => None,
        })
        .map(|x| (x.id.as_str(), x.name.as_str()))
        .collect();
    assert!(religions.contains(&("catholic", "Catholic")));
}

#[test]
fn countries_named_empty_in_the_save_show_their_tag() {
    if crate::skip_without_assets() {
        return;
    }
    // Some saves store custom nations with `name=""`.
    let d00 = CountryTag::new(*b"D00");
    let out = parse("gra.eu4");
    let mut save = out.save;
    let (_, country) = save
        .game
        .countries
        .iter_mut()
        .find(|(tag, _)| *tag == d00)
        .unwrap();
    country.name = Some(String::new());
    let ws = Eu4Workspace::embedded(save, out.encoding);

    assert_eq!(ws.localize_country(d00), "D00");
    let listed = ws.countries().into_iter().find(|c| c.tag == "D00").unwrap();
    assert_eq!(listed.name, "D00");
}

/// The country began as KSI, became CRE, was F03 for a time and is CRE
/// again.
#[test]
fn development_clicks_count_once_under_the_tag_that_made_them() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = workspace("kongo2.eu4");
    let country = ws.query().save_country(&CountryTag::new(*b"CRE")).unwrap();
    let clicks: Vec<_> = ws
        .country_mana(country)
        .development
        .into_iter()
        .map(|x| (x.country.tag.to_string(), x.sum))
        .collect();
    let expected = [("KSI", 5), ("CRE", 13), ("F03", 0)];
    assert_eq!(clicks, expected.map(|(tag, sum)| (tag.to_string(), sum)));
}
