//! Tables as classes with one getter per column

use js_sys::{
    Float32Array, Float64Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array,
};
use serde::Serialize;
use tsify::{Ts, Tsify};
use wasm_bindgen::prelude::*;

/// A column as the type that its getter returns.
pub trait Column<Js> {
    fn to_js(&self) -> Result<Js, JsError>;
}

macro_rules! typed_arrays {
    ($($value:ty => $array:ty),+ $(,)?) => {$(
        impl Column<$array> for Vec<$value> {
            fn to_js(&self) -> Result<$array, JsError> {
                Ok(<$array>::from(self.as_slice()))
            }
        }
    )+};
}

typed_arrays! {
    u8 => Uint8Array,
    u16 => Uint16Array,
    u32 => Uint32Array,
    i16 => Int16Array,
    i32 => Int32Array,
    f32 => Float32Array,
    f64 => Float64Array,
}

impl<T: Clone> Column<T> for T {
    fn to_js(&self) -> Result<T, JsError> {
        Ok(self.clone())
    }
}

impl<T: Serialize + Tsify> Column<Vec<Ts<T>>> for Vec<T> {
    fn to_js(&self) -> Result<Vec<Ts<T>>, JsError> {
        self.iter().map(|value| Ok(value.into_ts()?)).collect()
    }
}

impl<T: Serialize + Tsify> Column<Ts<T>> for T {
    fn to_js(&self) -> Result<Ts<T>, JsError> {
        Ok(self.into_ts()?)
    }
}

/// Write the class of a table. Each line is a field, its name in JavaScript if
/// that is another, and its type there. JavaScript copies the columns out and
/// frees the class.
#[macro_export]
macro_rules! table {
    ($class:ident($table:ty) {
        $($field:ident $(as $name:ident)?: $js:ty,)+
    }) => {
        #[wasm_bindgen]
        #[derive(Debug)]
        pub struct $class($table);

        #[wasm_bindgen]
        impl $class {
            $(
                #[wasm_bindgen(getter $(, js_name = $name)?)]
                pub fn $field(&self) -> Result<$js, JsError> {
                    $crate::columns::Column::to_js(&self.0.$field)
                }
            )+
        }
    };
}
