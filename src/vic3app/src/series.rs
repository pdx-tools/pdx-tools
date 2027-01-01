use crate::world::{CountryIdx, World, day_number};
use vic3save::Vic3Date;
use vic3save::models::{Country, Series};
use vic3save::timeline::Timeline;

/// A figure of a country over time
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Measure {
    /// Pounds a year
    Gdp,
    Prestige,
    /// Pounds a year for each person
    GdpPerHead,
    /// The mean over all people
    StandardOfLiving,
    /// From 0 to 1
    Literacy,
}

/// A sample stands for the days after it, up to this many. The rarest samples of a [`Series`]
/// are a quarter of a year apart.
const SAMPLE_LASTS_DAYS: i32 = 130;

/// The first samples come weeks after the start of the game. For these first
/// days, a country has the figures of its first sample.
const OPENING_DAYS: i32 = 60;
const OPENING_SAMPLE_DAYS: i32 = 100;

/// The first day of the game, 1 January 1836
pub const START_DAY: i32 = 1836 * 365;

/// A figure over time
#[derive(Debug, Default)]
pub(crate) struct Samples {
    /// The days and the values, oldest first
    values: Vec<(i32, f64)>,
}

/// All that a save has of a country over time
#[derive(Debug)]
pub(crate) struct Record {
    gdp: Samples,
    prestige: Samples,
    people: Samples,
    standard_of_living: Samples,
    literacy: Samples,
}

impl Record {
    /// `prestige` is that of the save's `day`. `timeline` has the dates of the samples, if they
    /// cannot be counted back from the last one.
    pub(crate) fn new(
        country: &Country<'_>,
        day: i32,
        prestige: f64,
        timeline: Option<&Timeline>,
    ) -> Self {
        let samples = |series: &Series<'_>| match timeline {
            Some(timeline) => Samples::new(series.iter_on(timeline)),
            None => Samples::new(series.iter()),
        };
        let mut prestiges = samples(&country.prestige);
        // The last sample can be weeks old.
        if prestiges.on(day).is_some() && !prestige.is_nan() {
            prestiges.values.push((day, prestige));
        }
        let today = (day, country.pop_statistics.people() as f64);
        let mut people = match timeline {
            Some(timeline) => Samples::new(country.pop_statistics.records_on(timeline)),
            None => Samples::new(country.pop_statistics.records()),
        };
        people
            .values
            .retain(|(x, people)| *x < day && *people > 0.0);
        people.values.extend((today.1 > 0.0).then_some(today));
        // Version 1.1 has no literacy, and records what the buildings sell in a week as GDP.
        let is_weekly = country.literacy == Series::default();
        let gdp = (!is_weekly).then(|| samples(&country.gdp).once_known());
        Self {
            gdp: gdp.unwrap_or_default(),
            prestige: prestiges,
            people,
            standard_of_living: samples(&country.standard_of_living).once_known(),
            literacy: samples(&country.literacy).once_known(),
        }
    }

    /// A measure, with the value that `on` finds in its samples
    fn value(&self, measure: Measure, on: impl Fn(&Samples) -> Option<f64>) -> Option<f64> {
        match measure {
            Measure::Gdp => on(&self.gdp),
            Measure::Prestige => on(&self.prestige),
            // Both change at once when land changes hands, so an old quotient would be wrong.
            Measure::GdpPerHead => Some(on(&self.gdp)? / on(&self.people)?),
            Measure::StandardOfLiving => on(&self.standard_of_living),
            Measure::Literacy => on(&self.literacy),
        }
    }
}

impl Samples {
    fn new(samples: impl Iterator<Item = (Vic3Date, f64)>) -> Self {
        Self {
            values: samples.map(|(x, y)| (day_number(&x), y)).collect(),
        }
    }

    /// Without the zeros that the game writes at its start until it first works out a figure, such
    /// as the literacy of a player's country on the first day. Later, a country can have a GDP of 0.
    fn once_known(mut self) -> Self {
        let opening = START_DAY + OPENING_DAYS;
        let values = self.values.iter();
        let unknown = values.take_while(|(day, x)| *day < opening && *x == 0.0);
        let unknown = unknown.count();
        self.values.drain(..unknown);
        self
    }

    fn on(&self, day: i32) -> Option<f64> {
        let after = self.values.partition_point(|(x, _)| *x <= day);
        match self.values[..after].last() {
            Some(&(sampled, value)) => (day - sampled <= SAMPLE_LASTS_DAYS).then_some(value),
            None => {
                let (first, value) = *self.values.first()?;
                let near = first - day <= OPENING_SAMPLE_DAYS;
                let opening = day < START_DAY + OPENING_DAYS && near;
                opening.then_some(value)
            }
        }
    }

    /// The value on a day of a chart that has a day every `apart` days until `end`. If the sample
    /// after the last one is overdue, the last one counts for a single day of the chart, which draws
    /// it as a dot.
    fn on_chart(&self, day: i32, apart: i32, end: i32) -> Option<f64> {
        let after = self.values.partition_point(|(x, _)| *x <= day);
        if let Some((sampled, _)) = self.values[..after].last() {
            let next = self.values.get(after).map_or(end, |(x, _)| *x);
            if next - sampled > SAMPLE_LASTS_DAYS && day - sampled >= apart {
                return None;
            }
        }
        self.on(day)
    }
}

/// The lines of a chart, all with a value for the same days
#[derive(Debug)]
pub struct Lines {
    pub days: Vec<i32>,
    /// One country after another, each with a value for every day. NaN without
    /// a record.
    pub values: Vec<f64>,
    /// By country: the place in `days` of its first GDP, or 0 if the save has no GDP for it. A chart
    /// starts the line there, so that the days before the country existed do not show as a gap.
    pub starts: Vec<u32>,
}

impl World {
    /// The people of a country, as the game last counted them until a day. `None` without a count
    /// that is recent.
    pub fn people(&self, country: CountryIdx, day: i32) -> Option<f64> {
        self.country(country).record.people.on(day)
    }

    /// The figure of a country on a day. `None` without a record of it.
    pub fn value(&self, country: CountryIdx, measure: Measure, day: i32) -> Option<f64> {
        self.country(country).record.value(measure, |x| x.on(day))
    }

    /// The figures of `countries` from the start of the game to the day of the save. Each country
    /// has samples on days of its own, six weeks or so apart, so all of them are read every four
    /// weeks.
    pub fn lines(&self, countries: &[CountryIdx], measure: Measure) -> Lines {
        const DAYS_APART: i32 = 28;
        let mut days: Vec<_> = (START_DAY..self.day())
            .step_by(DAYS_APART as usize)
            .collect();
        days.push(self.day());
        let values = countries.iter().flat_map(|country| {
            let record = &self.country(*country).record;
            days.iter()
                .map(|day| record.value(measure, |x| x.on_chart(*day, DAYS_APART, self.day())))
        });
        let starts = countries.iter().map(|country| {
            let has_gdp = |day: &i32| self.value(*country, Measure::Gdp, *day).is_some();
            days.iter().position(has_gdp).unwrap_or(0) as u32
        });
        Lines {
            starts: starts.collect(),
            values: values.map(|x| x.unwrap_or(f64::NAN)).collect(),
            days,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{GameBundle, SaveLoader};
    use arena_serde::Arena;
    use std::collections::HashMap;
    use std::sync::Arc;

    fn of(values: Vec<(i32, f64)>) -> Samples {
        Samples { values }
    }

    #[test]
    fn a_value_lasts_until_its_next_sample_is_overdue() {
        let first = START_DAY + 40;
        let samples = of(vec![(first, 1.0), (first + 90, 2.0)]);
        assert_eq!(samples.on(START_DAY), Some(1.0));
        assert_eq!(samples.on(first + 89), Some(1.0));
        assert_eq!(samples.on(first + 90 + 130), Some(2.0));
        assert_eq!(samples.on(first + 90 + 131), None);

        // On a chart, one that no other follows in time is a dot, unless the chart ends first.
        let drawn = |from: i32, end: i32| {
            let days = (from..=end).step_by(28);
            days.filter(|x| samples.on_chart(*x, 28, end).is_some())
                .count()
        };
        assert_eq!(drawn(first + 90, first + 90 + 140), 1);
        assert_eq!(drawn(first + 90, first + 90 + 112), 5);
        assert_eq!(drawn(first, first + 84), 4);

        // A country that formed later has no figure before its first sample.
        let later = of(vec![(START_DAY + 80, 1.0)]);
        assert_eq!(later.on(START_DAY + 59), Some(1.0));
        assert_eq!(later.on(START_DAY + 60), None);

        // A 0 of the first day is one that the game had not worked out yet.
        let started = of(vec![(START_DAY, 0.0), (START_DAY + 33, 0.15)]).once_known();
        assert_eq!(started.on(START_DAY), Some(0.15));
        // A later 0 is a figure, as of a country that makes nothing.
        let poor = of(vec![(START_DAY, 0.0), (first + 90, 0.0)]).once_known();
        assert_eq!(poor.on(first + 90), Some(0.0));
    }

    /// Great Britain, and a revolt in Travancore that began on 16 March 1837
    #[test]
    fn a_line_has_a_value_for_each_day_from_the_start_of_its_country() {
        let save = std::fs::read(pdx_fixtures::request("vic3", "chile-debug.v3")).unwrap();
        let tokens: HashMap<u16, &str> = HashMap::new();
        let loader = SaveLoader::open(&*save, save.len() as u64, &tokens).unwrap();
        let arena = Arena::new();
        let save = loader.parse(&tokens, &arena).unwrap();
        let mut world = World::new(&save, Arc::new(GameBundle::default()));
        let countries = [1, 16777699].map(|id| {
            let mut countries = world.countries();
            countries.find(|(_, x)| x.id.value() == id).unwrap().0
        });

        let lines = world.lines(&countries, Measure::Prestige);
        let days: Vec<_> = lines.days.iter().map(|x| x - START_DAY).collect();
        assert_eq!(
            (days.len(), &days[..2], &days[22..]),
            (24, &[0, 28][..], &[616, 620][..])
        );
        let (britain, revolt) = lines.values.split_at(24);
        assert_eq!(
            (britain[0], &britain[22..]),
            (1415.0, &[1418.0, 1428.0][..])
        );
        assert!(revolt[..16].iter().all(|x| x.is_nan()));
        assert_eq!(revolt[16..], [7.0, 7.0, 7.0, 7.0, 7.0, 5.0, 5.0, 5.0]);

        // This version records no GDP. With the prestige as one, the revolt starts with its first.
        assert_eq!(lines.starts, [0, 0]);
        for country in countries {
            let record = &mut world.countries[country.value()].record;
            record.gdp = std::mem::take(&mut record.prestige);
        }
        assert_eq!(world.lines(&countries, Measure::Gdp).starts, [0, 16]);
    }
}
