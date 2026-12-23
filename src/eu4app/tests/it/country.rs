use crate::{parse, premade2_workspace, workspace};
use eu4app::{Assume, CountryHistoryEventKind, CountryStat, Eu4Workspace, MonarchKind};
use eu4save::{CountryTag, Eu4Date, PdsDate, ProvinceId};

/// The name and start of each ruler
fn rulers(ws: Eu4Workspace, tag: [u8; 3]) -> Vec<(String, String)> {
    let country = ws.query().save_country(&CountryTag::new(tag)).unwrap();
    let rulers = ws.country_rulers(country).into_iter();
    rulers.map(|x| (x.name, x.start)).collect()
}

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
    let ruler = |ws: &Eu4Workspace, tag| {
        let country = ws.query().save_country(&CountryTag::new(tag)).unwrap();
        let ruler = ws.country_details(country).ruler;
        (ruler.name, ruler.ascended)
    };

    // Florence's ruler first took the throne on 1460-04-27.
    let ws = workspace("Lippe.eu4");
    assert_eq!(
        ruler(&ws, *b"LAN"),
        (
            String::from("Piero Ulivelli"),
            Eu4Date::from_ymd(1470, 5, 1)
        )
    );

    // A union names the ruler that Lithuania already has.
    assert_eq!(
        ruler(&ws, *b"LIT"),
        (String::from("Kazimierz"), Eu4Date::from_ymd(1440, 1, 1))
    );

    // Ansbach's ruler inspires its army too. Regiments on reduced maintenance
    // keep three quarters of their morale.
    let ansbach = CountryTag::new(*b"ANS");
    let morale = ws
        .modifiers()
        .country_stat(ansbach, CountryStat::LandMorale)
        .unwrap()
        .evaluate(Assume::Certain)
        .total
        .value;
    let armies = &ws.query().country(&ansbach).unwrap().armies;
    let regiments = armies.iter().flat_map(|x| &x.regiments);
    let highest = regiments.map(|x| x.morale).fold(0.0, f32::max);
    assert_eq!((highest * 1_000.0).round() as i32, morale * 3 / 4 / 10);

    // Sweden has its ruler as an heir. Denmark's king since 1515, he came to
    // Sweden's throne by a union.
    assert_eq!(
        ruler(&workspace("cilli.eu4"), *b"SWE"),
        (String::from("Abel II"), Eu4Date::from_ymd(1518, 5, 23))
    );

    // Einar I ruled Sweden between two unions under Abel II.
    assert_eq!(
        ruler(&workspace("ita1.eu4"), *b"SWE"),
        (String::from("Abel II"), Eu4Date::from_ymd(1556, 10, 29))
    );
}

#[test]
fn rulers_include_those_of_a_union() {
    if crate::skip_without_assets() {
        return;
    }
    assert_eq!(
        rulers(premade2_workspace(), *b"ARA"),
        [
            ("Alfons V", "1444-11-11"),
            ("Joan II", "1449-10-09"),
            ("Juana I", "1464-06-01"),
        ]
        .map(|(name, start)| (name.to_string(), start.to_string()))
    );
}

#[test]
fn elected_kings_rule_poland_and_its_junior_partner() {
    if crate::skip_without_assets() {
        return;
    }
    // Poland crowned Lithuania's ruler in 1445, so their union did not change
    // who ruled Lithuania.
    let elected = [
        ("Wladyslaw IV", "1471-06-06"),
        ("Stefan I", "1480-01-10"),
        ("August II", "1487-04-10"),
    ];
    let poland = [("", "1444-11-11"), ("Kazimierz", "1445-10-21")];
    let lithuania = [("Kazimierz", "1444-11-11")];
    for (tag, before) in [(*b"POL", &poland[..]), (*b"LIT", &lithuania[..])] {
        let expected = before.iter().chain(&elected);
        let expected: Vec<_> = expected
            .map(|(name, start)| (name.to_string(), start.to_string()))
            .collect();
        assert_eq!(rulers(premade2_workspace(), tag), expected);
    }

    let ws = premade2_workspace();
    let poland = ws.query().save_country(&CountryTag::new(*b"POL")).unwrap();
    let years = ws.country_history(poland).unwrap().data;
    let events = years.iter().flat_map(|x| &x.events);
    let crowned: Vec<_> = events
        .filter_map(|x| match &x.event {
            CountryHistoryEventKind::Monarch(m) if matches!(m.kind, MonarchKind::Monarch) => {
                Some(m.name.as_str())
            }
            _ => None,
        })
        .collect();
    assert_eq!(
        crowned,
        ["", "Kazimierz", "Wladyslaw IV", "Stefan I", "August II"]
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
