#![allow(nonstandard_style)]
#![allow(clippy::empty_docs)]

use eu4save::CountryTag;
use serde::Serialize;
use std::collections::HashMap;
use tsify::Tsify;

use eu4app::{
    CountryCasualties, CountryCulture, CountryDevEffiency, CountryInfo, CountryLeader,
    CountryManaExpenditure, CountryStateDetails, CountryWar, Estate, GreatPower, IdeaGroup,
    LocalizedCountryExpense, LocalizedCountryIncome, LocalizedTag, OwnedDevelopmentStates,
    PlayerHistory, ProvinceItem, ProvincePlace, RunningMonarch, SingleCountryWarCasualties, War,
};

/// Looks like bindgen doesn't include generics in the typescript signature
/// so we create concrete types for all the return types
macro_rules! wasm_wrapper {
    ($name:ident,$ty:ty) => {
        #[derive(Debug, Tsify, Serialize)]
        #[serde(transparent)]
        pub struct $name(pub $ty);

        #[allow(clippy::from_over_into)]
        impl Into<$name> for $ty {
            fn into(self) -> $name {
                $name(self)
            }
        }
    };
}

wasm_wrapper!(CountryCultures, Vec<CountryCulture>);
wasm_wrapper!(StringList, Vec<String>);
wasm_wrapper!(CountriesIncome, HashMap<CountryTag, LocalizedCountryIncome>);
wasm_wrapper!(CountriesExpenses, HashMap<CountryTag, LocalizedCountryExpense>);
wasm_wrapper!(OwnedDevelopmentStatesList, Vec<OwnedDevelopmentStates>);
wasm_wrapper!(CountriesCasualties, Vec<CountryCasualties>);
wasm_wrapper!(LocalizedTags, Vec<LocalizedTag>);
wasm_wrapper!(GreatPowers, Vec<GreatPower>);
wasm_wrapper!(CountryStateDetailsList, Vec<CountryStateDetails>);
wasm_wrapper!(CountryTags, Vec<CountryTag>);
wasm_wrapper!(CountryInfoList, Vec<CountryInfo>);
wasm_wrapper!(RunningMonarchs, Vec<RunningMonarch>);
wasm_wrapper!(CountryLeaders, Vec<CountryLeader>);
wasm_wrapper!(
    SingleCountryWarCasualtiesList,
    Vec<SingleCountryWarCasualties>
);
wasm_wrapper!(Wars, Vec<War>);
wasm_wrapper!(CountryWars, Vec<CountryWar>);
wasm_wrapper!(PlayerHistories, Vec<PlayerHistory>);
wasm_wrapper!(IdeaGroups, Vec<IdeaGroup>);
wasm_wrapper!(OptionalCountryTag, Option<CountryTag>);
wasm_wrapper!(ProvinceList, Vec<ProvinceItem>);
wasm_wrapper!(ProvincePlaces, Vec<ProvincePlace>);
wasm_wrapper!(CountryDevEfficiencies, Vec<CountryDevEffiency>);
wasm_wrapper!(CountriesManaExpenditure, Vec<CountryManaExpenditure>);

#[derive(Debug, Tsify, Serialize)]
#[serde(transparent)]
pub struct Estates<'a>(pub Vec<Estate<'a>>);

#[derive(Debug, Tsify, Serialize)]
#[serde(transparent)]
pub struct Players<'a>(pub HashMap<&'a str, &'a str>);
