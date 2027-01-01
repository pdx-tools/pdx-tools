use hoi4save::models::{Variable, VariableValue};
use serde::Serialize;

/// A variable that the scripts of the game or of a mod keep for a country, or
/// an array of them. What it means is only in those scripts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub struct ScriptValue {
    pub name: String,
    pub form: ScriptForm,
    /// One, unless it is a list
    pub values: Vec<f64>,
}

/// How the save has it, which a copy of it needs
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "tsify", derive(tsify::Tsify))]
#[serde(rename_all = "camelCase")]
pub enum ScriptForm {
    /// `name=1`
    Number,
    /// `name={ 1 2 }`
    Block,
    /// `name^0=1 name^1=2 name^num=2`
    Array,
}

/// The variables of a country, in the order of the save. The values of an array
/// are put together when all of them are there.
pub fn script_values(variables: Vec<Variable>) -> Vec<ScriptValue> {
    let array_of = |x: &Variable| Some(x.name.rsplit_once('^')?.0.to_owned());
    let runs = variables.chunk_by(|a, b| array_of(a).is_some() && array_of(a) == array_of(b));
    let values = runs.flat_map(|run| match array_of(&run[0]).zip(array(run)) {
        Some((name, values)) => vec![ScriptValue {
            name,
            form: ScriptForm::Array,
            values,
        }],
        None => run.iter().map(single).collect(),
    });
    values.collect()
}

fn single(Variable { name, value }: &Variable) -> ScriptValue {
    let (form, values) = match value {
        VariableValue::Number(x) => (ScriptForm::Number, vec![*x]),
        VariableValue::List(x) => (ScriptForm::Block, x.clone()),
    };
    ScriptValue {
        name: name.clone(),
        form,
        values,
    }
}

/// The save sorts them as text: 0, 1, 10, 11, 2 and `num`.
fn array(run: &[Variable]) -> Option<Vec<f64>> {
    let mut values = vec![None; run.len() - 1];
    let mut count = None;
    for Variable { name, value } in run {
        let VariableValue::Number(value) = value else {
            return None;
        };
        match name.rsplit_once('^')?.1 {
            "num" => count = Some(*value),
            place => *values.get_mut(place.parse::<usize>().ok()?)? = Some(*value),
        }
    }
    (count == Some(values.len() as f64)).then(|| values.into_iter().collect())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_whole_array_is_one_list() {
        let number = |(name, x): (&str, f64)| Variable {
            name: name.to_owned(),
            value: VariableValue::Number(x),
        };
        let mut variables: Vec<_> = (0..11).map(|i| (format!("a^{i}"), f64::from(i))).collect();
        variables.push(("a^num".to_owned(), 11.0));
        variables.sort_by(|a, b| a.0.cmp(&b.0));
        let variables = variables.iter().map(|(name, x)| (name.as_str(), *x));
        // One of the second array is missing, and the third is empty.
        let others = [("b", 1.0), ("b^1", 2.0), ("b^num", 2.0), ("c^num", 0.0)];
        let variables = variables.chain(others).map(number).collect();

        let found = script_values(variables);
        let found: Vec<_> = (found.iter())
            .map(|x| (x.name.as_str(), x.form, x.values.len()))
            .collect();
        let expected = [
            ("a", ScriptForm::Array, 11),
            ("b", ScriptForm::Number, 1),
            ("b^1", ScriptForm::Number, 1),
            ("b^num", ScriptForm::Number, 1),
            ("c", ScriptForm::Array, 0),
        ];
        assert_eq!(found, expected);
    }
}
