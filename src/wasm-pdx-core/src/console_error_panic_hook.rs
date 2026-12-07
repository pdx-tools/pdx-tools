//! Logs the Rust panic message and Wasm frames in DevTools. The browser's separate
//! `RuntimeError: unreachable` stack uses its own capture limit.
use std::panic::PanicHookInfo;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(message: &str);

    type Error;

    // Catch failures in Error APIs so the panic message is logged even without a stack.
    #[wasm_bindgen(catch, constructor)]
    fn new() -> Result<Error, JsValue>;

    #[wasm_bindgen(catch, method, structural, getter)]
    fn stack(this: &Error) -> Result<Option<String>, JsValue>;

    // Avoid JS glue coercion so V8's non-number settings can still disable stack capture.
    #[wasm_bindgen(catch, static_method_of = Error, getter = stackTraceLimit)]
    fn stack_trace_limit() -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, static_method_of = Error, setter = stackTraceLimit)]
    fn set_stack_trace_limit(limit: f64) -> Result<(), JsValue>;
}

/// Panic handling alone can fill V8's default of 10 frames. Raising the limit makes room for the
/// panicking function and its callers.
const MIN_STACK_FRAMES: f64 = 100.0;

fn hook(info: &PanicHookInfo) {
    let capture_stack = || Error::new().ok()?.stack().ok().flatten();
    // Respect disabled capture (zero or a non-number) and restore the limit after capture
    // so subsequent errors use the original limit.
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

    // Put the stack in the message itself: Node's `console.error` prints a string without a
    // stack, and Firefox's console cuts off Wasm function names in the stack it attaches
    // (https://bugzilla.mozilla.org/show_bug.cgi?id=1519569).
    match stack {
        Some(stack) => console_error(&format!("{info}\n\nStack:\n\n{stack}")),
        None => console_error(&info.to_string()),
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
