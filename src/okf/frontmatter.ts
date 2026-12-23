/**
 * YAML front matter for Markdown files (OKF v0.3 §4): a block that starts at
 * a line that is exactly `---` and ends at the next `---` line, parsed as a
 * YAML 1.2 mapping with the core schema.
 *
 * Real-world docs often carry front matter that is not valid YAML (e.g.
 * `title: Retries: the basics`). Instead of dropping the file, parsing falls
 * back to a loose `key: value` reader and reports a warning.
 */
import { parseDocument, stringify, isMap } from "yaml";

export type FrontMatterData = Record<string, unknown>;

export interface FrontMatterResult {
  /** Parsed mapping; `null` when the file has no front-matter block. */
  readonly data: FrontMatterData | null;
  /** Everything after the closing fence (the whole file without front matter). */
  readonly body: string;
  /** Raw YAML between the fences; `null` without front matter. */
  readonly raw: string | null;
  /** Problem found while parsing (invalid YAML, not a mapping). */
  readonly warning?: string;
  /** True when `data` came from a valid block-style YAML mapping. */
  readonly strict: boolean;
}

interface Block {
  readonly raw: string;
  /** Offsets where the raw YAML starts / ends inside the original text. */
  readonly rawStart: number;
  readonly rawEnd: number;
  /** Offset right after the closing fence line. */
  readonly end: number;
}

const OPEN_FENCE = /^(\uFEFF?[ \t\r\n]*)---[ \t]*\r?\n/;
const CLOSE_FENCE = /^---[ \t]*(?:\r?\n|$)/m;

function findBlock(content: string): Block | null {
  const open = OPEN_FENCE.exec(content);
  if (!open) return null;
  const rawStart = open[0].length;
  const close = CLOSE_FENCE.exec(content.slice(rawStart));
  if (!close) return null;
  // The raw block excludes the newline that precedes the closing fence.
  let rawEnd = rawStart + close.index;
  if (rawEnd > rawStart && content[rawEnd - 1] === "\n") rawEnd--;
  if (rawEnd > rawStart && content[rawEnd - 1] === "\r") rawEnd--;
  return {
    raw: content.slice(rawStart, rawEnd),
    rawStart,
    rawEnd,
    end: rawStart + close.index + close[0].length,
  };
}

/** Parse the front matter of a Markdown file. Never throws. */
export function parseFrontMatterBlock(content: string): FrontMatterResult {
  const block = findBlock(content);
  if (!block) return { data: null, body: content, raw: null, strict: false };
  const body = content.slice(block.end);

  const document = parseDocument(block.raw, { version: "1.2", schema: "core", uniqueKeys: false });
  if (document.errors.length > 0) {
    return {
      data: parseLooseYaml(block.raw),
      body,
      raw: block.raw,
      strict: false,
      warning: `front matter is not valid YAML (${document.errors[0].message.split("\n")[0]}); read loosely`,
    };
  }
  const value: unknown = document.toJS({ maxAliasCount: 100 });
  if (value === null || value === undefined) {
    return { data: {}, body, raw: block.raw, strict: block.raw.trim() === "" };
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    return { data: {}, body, raw: block.raw, strict: false, warning: "front matter is not a YAML mapping" };
  }
  const blockStyle = isMap(document.contents) && !document.contents.flow;
  return { data: value as FrontMatterData, body, raw: block.raw, strict: blockStyle };
}

/** Loose `key: value` reader used when the block is not valid YAML. */
function parseLooseYaml(raw: string): FrontMatterData {
  const data: FrontMatterData = {};
  for (const line of raw.split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!pair) continue;
    let value = pair[2].trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    } else if (value.startsWith("[") && value.endsWith("]")) {
      data[pair[1]] = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      continue;
    }
    if (value) data[pair[1]] = value;
  }
  return data;
}

/** Serialize values as a YAML block mapping (no fences). */
export function toYaml(values: FrontMatterData): string {
  if (Object.keys(values).length === 0) return "";
  return stringify(values, { version: "1.2", lineWidth: 0 });
}

/**
 * Return `content` with `additions` added to its front matter, keeping every
 * existing key and its formatting untouched (OKF §4: a producer SHOULD NOT
 * re-serialize values it did not change). `transformBody` rewrites the body.
 *
 * Files without front matter get a new block. Front matter that is not a
 * valid block-style YAML mapping — or that already holds one of the added
 * keys with an empty value — is rebuilt from what could be read.
 */
export function withFrontMatter(
  content: string,
  additions: FrontMatterData,
  transformBody: (body: string) => string = (body) => body,
): string {
  const block = findBlock(content);
  const extra = toYaml(additions);
  if (!block) {
    return `---\n${extra}---\n\n${transformBody(content.replace(/^\uFEFF/, "").replace(/^\s*\n/, ""))}`;
  }
  const parsed = parseFrontMatterBlock(content);
  const body = transformBody(content.slice(block.end));
  const existing = parsed.data ?? {};
  const overwrites = Object.keys(additions).some((key) => key in existing);
  if ((!parsed.strict || overwrites) && block.raw.trim() !== "") {
    return `---\n${toYaml({ ...(parsed.data ?? {}), ...additions })}---\n${body}`;
  }
  const head = block.raw.trim() === "" ? "" : `${block.raw}\n`;
  return `---\n${head}${extra}---\n${body}`;
}

/** OKF §11.2 rule 1: null, "" and [] count as absent. */
export function isAbsent(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Scalar front-matter value as display text; `undefined` when absent or structured. */
export function scalarText(value: unknown): string | undefined {
  if (isAbsent(value)) return undefined;
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return undefined;
}
