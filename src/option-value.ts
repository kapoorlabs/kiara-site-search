/** Keep negative numbers available to the numeric validators. */
export function optionValue(value: string | undefined, flag: string, fail: (message: string) => never): string {
  if (value === undefined || /^-(?:-|[a-z])/i.test(value)) {
    fail("Missing value for " + flag);
  }
  return value;
}
