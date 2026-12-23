/**
 * Run a wasm `parse` of `save`. When it fails, the error names the field that
 * failed, which takes a parse in a second module that is loaded only then.
 */
export async function parseOrExplain<T>(save: Uint8Array, parse: () => T): Promise<T> {
  try {
    return parse();
  } catch (error) {
    // An error with a name of its own is the file's fault, which its message
    // already tells the user, or a crash of the module.
    if (!(error instanceof Error) || error.name !== "Error") throw error;
    const field = await import("./failedField")
      .then((x) => x.failedField(save))
      .catch(() => undefined);
    throw field === undefined ? error : new Error(field, { cause: error });
  }
}
