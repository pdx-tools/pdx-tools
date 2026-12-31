use wasm_bindgen::prelude::*;

/// A view into wasm memory, which is valid until the next call
#[wasm_bindgen]
#[derive(Debug)]
pub struct BufferParts {
    ptr: *const u8,
    len: usize,
}

#[wasm_bindgen]
impl BufferParts {
    pub fn ptr(&self) -> *const u8 {
        self.ptr
    }

    /// Of the array, not in bytes: a location has several colors in one array
    pub fn len(&self) -> usize {
        self.len
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
}

impl BufferParts {
    pub fn new<T>(data: &[T]) -> Self {
        Self {
            ptr: data.as_ptr().cast(),
            len: data.len(),
        }
    }
}
