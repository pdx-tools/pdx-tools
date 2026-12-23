use crate::{parse, premade2_workspace, workspace};
use eu4app::{CountryHistoryEventKind, Eu4Workspace};
use eu4save::{CountryTag, Eu4Date, PdsDate, ProvinceId};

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
                106,
                [1.0, 3.0, 0.0],
                [1.0, 3.0, 0.0]
            ),
            (
                String::from("Jeanne"),
                29,
                [2.0, 2.5, 1.5],
                [193.0 / 135.0, 376.0 / 135.0, 87.0 / 135.0]
            ),
            (
                String::from("Enguerrand de Rohan"),
                87,
                [8.0 / 3.0, 11.0 / 3.0, 8.0 / 3.0],
                [541.0 / 222.0, 898.0 / 222.0, 522.0 / 222.0]
            ),
        ]
    );
}

#[test]
fn rulers_new_since_an_earlier_save_took_the_throne_after_it() {
    if crate::skip_without_assets() {
        return;
    }
    let early = workspace("ita2.eu4");
    let late = workspace("ita2_later13.eu4");

    let mut checked = 0;
    for (tag, before) in &early.query().save().game.countries {
        let country = late.query().save_country(tag).unwrap();
        let new_ruler =
            country.country.monarch.as_ref().map(|x| x.id) != before.monarch.as_ref().map(|x| x.id);
        if before.num_of_cities == 0 || country.country.num_of_cities == 0 || !new_ruler {
            continue;
        }
        let ruler = late.country_details(country).ruler;
        if ruler.name == "Interregnum" {
            // Poland's elected king has no entry in its history.
            assert_eq!(*tag, CountryTag::new(*b"POL"));
            continue;
        }
        assert!(
            early.meta().date <= ruler.ascended && ruler.ascended <= late.meta().date,
            "{tag}: {} took the throne on {}",
            ruler.name,
            ruler.ascended.iso_8601()
        );
        checked += 1;
    }
    assert!(checked > 150);
}

#[test]
fn restored_and_union_rulers_come_from_the_right_entry() {
    if crate::skip_without_assets() {
        return;
    }
    let ruler = |save, tag| {
        let ws = workspace(save);
        let country = ws.query().save_country(&CountryTag::new(tag)).unwrap();
        let ruler = ws.country_details(country).ruler;
        (ruler.name, ruler.ascended)
    };

    // Florence's ruler first took the throne on 1460-04-27.
    assert_eq!(
        ruler("Lippe.eu4", *b"LAN"),
        (
            String::from("Piero Ulivelli"),
            Eu4Date::from_ymd(1470, 5, 1)
        )
    );
    // Sweden's ruler only has an entry for becoming heir.
    assert_eq!(
        ruler("cilli.eu4", *b"SWE"),
        (String::from("Abel II"), Eu4Date::from_ymd(1484, 8, 15))
    );
}

#[test]
fn active_leaders_come_first_from_the_newest() {
    if crate::skip_without_assets() {
        return;
    }
    let ws = premade2_workspace();
    let england = ws.query().save_country(&CountryTag::new(*b"ENG")).unwrap();
    let leaders: Vec<_> = ws
        .country_leaders(england)
        .into_iter()
        .take(5)
        .map(|x| (x.active, x.activation))
        .collect();
    assert_eq!(
        leaders,
        [
            (true, Some(Eu4Date::from_ymd(1494, 4, 17))),
            (true, Some(Eu4Date::from_ymd(1494, 1, 3))),
            (true, Some(Eu4Date::from_ymd(1486, 10, 24))),
            (true, Some(Eu4Date::from_ymd(1475, 7, 15))),
            (false, Some(Eu4Date::from_ymd(1475, 9, 25))),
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
