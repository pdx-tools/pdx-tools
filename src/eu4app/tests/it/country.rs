use crate::workspace;
use eu4save::CountryTag;

#[test]
fn ruler_averages() {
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
