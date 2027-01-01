/** Read a required value without swallowing a long option or a single-letter flag. */
export function optionValue(value: string | undefined): string | undefined {
  if (value !== undefined && /^-(?:-|[a-z]$)/i.test(value)) return undefined;
  return value;
}
