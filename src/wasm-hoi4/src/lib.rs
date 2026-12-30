use hoi4save::{
    CountryTag, Encoding, FailedResolveStrategy, Hoi4Error, Hoi4File, MeltOptions,
    models::{Hoi4Save, VariableValue},
};
use std::{collections::HashMap, io::Write};
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;
use wasm_pdx_core::blob::BlobWriter;

mod log;

use crate::models::{CountryDetails, Hoi4Metadata};
mod models;

#[wasm_bindgen(typescript_custom_section)]
const COUNTRY_TAG_TYPE: &'static str = r#"export type CountryTag = string;"#;

#[derive(Debug)]
pub struct SaveFileImpl {
    data: Vec<u8>,
    save: Hoi4Save,
    encoding: Encoding,
}

#[wasm_bindgen]
#[derive(Debug)]
pub struct SaveFile(SaveFileImpl);

#[wasm_bindgen]
impl SaveFile {
    pub fn metadata(&self) -> Result<Ts<Hoi4Metadata>, JsError> {
        Ok(self.0.metadata().into_ts()?)
    }

    pub fn country_details(&self, tag: String) -> Result<Ts<CountryDetails>, JsError> {
        Ok(self.0.country_details(tag)?.into_ts()?)
    }
}

impl SaveFileImpl {
    pub fn metadata(&self) -> Hoi4Metadata {
        let mut countries: Vec<_> = self.save.countries.iter().map(|(tag, _)| *tag).collect();
        countries.sort_unstable();
        Hoi4Metadata {
            date: self.save.date,
            is_meltable: self.is_meltable(),
            player: self.save.player,
            countries,
        }
    }

    fn is_meltable(&self) -> bool {
        matches!(self.encoding, Encoding::Binary)
    }

    pub fn country_details(&self, tag: String) -> Result<CountryDetails, Hoi4Error> {
        let tag = tag.parse::<CountryTag>().unwrap();
        let (_, country) = self.save.countries.iter().find(|(t, _)| *t == tag).unwrap();

        let mut file = Hoi4File::from_reader(self.data.as_slice())?;
        let variables = file.parse_variables(tag, wasm_tokens::get_tokens())?;
        let variables: HashMap<_, _> = (variables.unwrap_or_default().into_iter())
            .filter_map(|x| match x.value {
                VariableValue::Number(value) => Some((x.name, value)),
                VariableValue::List(_) => None,
            })
            .collect();

        let variable_groups = variables.iter().filter_map(|(k, v)| {
            k.rsplit_once("^").and_then(|(cat, ind)| {
                if ind == "num" {
                    None
                } else {
                    ind.parse::<usize>().ok().map(|ind| (cat, ind, *v))
                }
            })
        });

        let mut variable_group = HashMap::new();
        for (group, index, value) in variable_groups {
            let elems: &mut Vec<_> = variable_group.entry(group).or_default();
            elems.push((index, value));
        }

        let variable_categories: HashMap<_, _> = variable_group
            .into_iter()
            .map(|(group, mut values)| {
                values.sort_unstable_by_key(|(ind, _)| *ind);
                let result: Vec<_> = values.into_iter().map(|(_, value)| value).collect();
                (String::from(group), result)
            })
            .collect();

        Ok(CountryDetails {
            stability: country.stability,
            war_support: country.war_support,
            variable_categories,
            variables,
        })
    }
}

fn _parse_save(data: Vec<u8>) -> Result<SaveFile, Hoi4Error> {
    let file = Hoi4File::from_slice(&data)?;
    let save = file.parse_save(wasm_tokens::get_tokens())?;
    let encoding = file.encoding();
    Ok(SaveFile(SaveFileImpl {
        data,
        save,
        encoding,
    }))
}

#[wasm_bindgen]
pub fn parse_save(data: Vec<u8>) -> Result<SaveFile, JsError> {
    let s = _parse_save(data)?;
    Ok(s)
}

fn _melt(data: &[u8], out: &mut impl Write) -> Result<(), Hoi4Error> {
    let file = Hoi4File::from_slice(data)?;
    let options = MeltOptions::new().on_failed_resolve(FailedResolveStrategy::Ignore);
    file.melt(options, wasm_tokens::get_tokens(), out)?;
    Ok(())
}

#[wasm_bindgen]
pub fn melt(data: &[u8]) -> Result<web_sys::Blob, JsError> {
    let mut out = BlobWriter::new();
    _melt(data, &mut out)?;
    Ok(out.finish()?)
}
