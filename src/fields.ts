import {
  booleanField,
  numberField,
  textField,
  type SchemaFieldInput,
} from "@kapoorlabs/kiara-ts";
import type { FieldSpec, SearchRow, SearchRowV2 } from "./types.js";

const STANDARD_TEXT_FIELDS = ["url", "title", "section", "category", "tags"] as const;

/** v2 hierarchy term fields, declared in tree order (plan §7). */
const LAYER_TERMS_FIELDS = ["fileTerms", "headingTerms", "sectionTerms", "paragraphTerms"] as const;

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

/**
 * Schema inputs for v2 layered rows (plan §7): the four hierarchy term
 * fields are declared FIRST, in hierarchy order, so kiara's internal
 * ExecutionIndex tree branches file → heading → section → paragraph — the
 * document tree compiled into the index. Storage and filter fields follow;
 * `text` and `crumbs` are storage-only (raw text must not bypass the
 * normalized term pipeline).
 */
export function buildSchemaFieldsV2(
  fields: readonly FieldSpec[],
): SchemaFieldInput<SearchRowV2, string>[] {
  const inputs: SchemaFieldInput<SearchRowV2, string>[] = [];
  for (const name of LAYER_TERMS_FIELDS) {
    inputs.push(textField(name, { caseInsensitive: true, oneEditAway: true }));
  }
  inputs.push(textField("url", { caseInsensitive: true }));
  inputs.push(textField("title", { caseInsensitive: true }));
  inputs.push(textField("path", { caseInsensitive: true }));
  inputs.push(textField("text", { caseInsensitive: true, ignoreIndex: true }));
  inputs.push(textField("crumbs", { caseInsensitive: true, ignoreIndex: true }));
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