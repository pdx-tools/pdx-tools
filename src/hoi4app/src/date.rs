use hoi4save::Hoi4Date;
use jomini::common::{Date, PdsDate};
use serde::Serialize;

/// A day of the game, whose calendar has no 29 February
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
pub struct GameDate {
    pub year: i16,
    pub month: u8,
    pub day: u8,
}

impl From<Date> for GameDate {
    fn from(date: Date) -> Self {
        Self {
            year: date.year(),
            month: date.month(),
            day: date.day(),
        }
    }
}

/// The save writes the hour too, which no figure needs.
pub(crate) fn day_of(date: Hoi4Date) -> Date {
    Date::from_ymd(date.year(), date.month(), date.day())
}

impl From<Hoi4Date> for GameDate {
    fn from(date: Hoi4Date) -> Self {
        day_of(date).into()
    }
}
