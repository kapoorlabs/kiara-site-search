import {
  booleanField,
  numberField,
  textField,
  type SchemaFieldInput,
} from "@kapoorlabs/kiara-ts";
import type { FieldSpec, SearchRow } from "./types.js";

const STANDARD_TEXT_FIELDS = ["url", "title", "section", "category", "tags"] as const;

/** Schema inputs for the six standard row fields plus any custom bundle fields. */
export function buildSchemaFields(
  fields: readonly FieldSpec[],
): SchemaFieldInput<SearchRow, string>[] {
  const inputs: SchemaFieldInput<SearchRow, string>[] = [];
  for (const name of STANDARD_TEXT_FIELDS) {
    inputs.push(textField(name, { caseInsensitive: true }));
  }
  inputs.push(textField("text", { caseInsensitive: true, oneEditAway: true }));
  for (const spec of fields) {
    if (spec.type === "number") {
      inputs.push(numberField(spec.name));
    } else if (spec.type === "boolean") {
      inputs.push(booleanField(spec.name));
    } else {
      inputs.push(textField(spec.name, { caseInsensitive: spec.caseInsensitive ?? true }));
    }
  }
  return inputs;
}