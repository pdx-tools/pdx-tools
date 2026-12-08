/// https://stackoverflow.com/a/75760898
export function isOfType<
  GenericType extends string,
  Union extends { kind: GenericType },
  SpecificType extends GenericType,
>(val: SpecificType) {
  return (obj: Union): obj is Extract<Union, { kind: SpecificType }> => obj.kind === val;
}

export function check<T>(t: T | undefined | null, msg?: string): T {
  if (t === undefined || t === null) {
    throw new Error(msg ?? "unexpected null or undefined");
  } else {
    return t;
  }
}
