//! Reports Rust panics through `console.error`, so they show up in the browser's developer tools
//! rather than only as an opaque `RuntimeError: unreachable`.
use std::panic::PanicHookInfo;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(message: &str);

    type Error;

    // Hardened environments or `Error.prepareStackTrace` overrides may make any use of `Error`
    // throw, so errors are caught rather than escaping the panic hook before anything is logged.
    // The accessors are also non-standard, so they may be missing.

    #[wasm_bindgen(catch, constructor)]
    fn new() -> Result<Error, JsValue>;

    #[wasm_bindgen(catch, method, structural, getter)]
    fn stack(this: &Error) -> Result<Option<String>, JsValue>;

    // Only V8 and JavaScriptCore support this. Read as a `JsValue` because the glue would coerce
    // a non-number (which turns stack capture off in V8) into a number.
    #[wasm_bindgen(catch, static_method_of = Error, getter = stackTraceLimit)]
    fn stack_trace_limit() -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, static_method_of = Error, setter = stackTraceLimit)]
    fn set_stack_trace_limit(limit: f64) -> Result<(), JsValue>;
}

/// The number of frames to capture. Unwinding a panic alone takes about 10 frames, which is V8's
/// default limit, so without raising it no frames from the panicking code would show up. A limit
/// of 0 means stack capture was turned off on purpose, so it is left alone.
const MIN_STACK_FRAMES: f64 = 100.0;

/// Logs the panic message followed by the JavaScript stack at the point of the panic, which
/// includes the Wasm frames (with function names if the module kept its name section).
fn hook(info: &PanicHookInfo) {
    let capture_stack = || Error::new().ok()?.stack().ok().flatten();
    let stack = match Error::stack_trace_limit()
        .ok()
        .and_then(|limit| limit.as_f64())
    {
        Some(limit) if limit > 0.0 && limit < MIN_STACK_FRAMES => {
            let raised = Error::set_stack_trace_limit(MIN_STACK_FRAMES).is_ok();
            let stack = capture_stack();
            if raised {
                let _ = Error::set_stack_trace_limit(limit);
            }
            stack
        }
        _ => capture_stack(),
    };

    // The stack is part of the message itself, rather than relying on the console to attach one,
    // because consoles differ in whether they show a stack for `console.error` and Firefox's
    // console rewrites the stack it attaches in a way that mangles Rust symbols. The trailing
    // blank line works around Safari's console rewriting messages that end in stack frames
    // (rustwasm/console_error_panic_hook#7).
    match stack {
        Some(stack) => console_error(&format!("{info}\n\nStack:\n\n{stack}\n\n")),
        None => console_error(&format!("{info}\n\n")),
    }
}

/// Installs the panic hook the first time this is called. Later calls do nothing.
#[inline]
pub fn set_once() {
    use std::sync::Once;
    static SET_HOOK: Once = Once::new();
    SET_HOOK.call_once(|| {
        std::panic::set_hook(Box::new(hook));
    });
}
