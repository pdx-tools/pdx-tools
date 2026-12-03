/**
 * The `name` of errors raised when the browser or device lacks something the
 * map needs, such as WebGL2. The app shows these to the user and does not
 * report them as bugs.
 *
 * Comlink keeps the name of an error thrown in the map worker, so it is how
 * the app recognizes one. This module has no dependencies, so the app can
 * import it without loading the map.
 */
export const UNSUPPORTED_ENVIRONMENT = "UnsupportedEnvironmentError";
