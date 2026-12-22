import { stemEnglishToken } from "@kapoorlabs/kiara-ts";
import { LexiconError } from "./stopwords.js";

/** A synonym group: entry 0 is the canonical term, the rest map onto it. */
export type SynonymGroup = readonly string[];

/** Stemmed form → canonical (stemmed) term. */
export type SynonymMap = ReadonlyMap<string, string>;

/**
 * Built-in seed thesaurus: technical synonym groups distilled from WordNet
 * 3.1 synsets (Princeton WordNet — permissive license, see README), with
 * inflection families the stemmer alone does not converge (e.g. "pay" vs
 * "payment"). Lookup happens on stemmed forms, so members may be listed in
 * any inflection; the canonical term is also stemmed before use.
 */
export const DEFAULT_SYNONYM_GROUPS: readonly SynonymGroup[] = [
  ["error", "exception", "failure", "fail"],
  ["warning", "warn"],
  ["install", "setup"],
  ["uninstall"],
  ["configuration", "config", "setting"],
  ["create", "make", "generate", "produce"],
  ["delete", "remove", "destroy", "drop"],
  ["update", "refresh"],
  ["migrate", "migration"],
  ["deploy", "deployment"],
  ["build", "compile", "compilation"],
  ["run", "execute", "invoke"],
  ["start", "begin", "commence", "initiate"],
  ["stop", "halt"],
  ["restart", "reboot"],
  ["end", "finish", "terminate"],
  ["search", "find", "lookup", "query"],
  ["documentation", "docs", "manual"],
  ["guide", "tutorial", "walkthrough"],
  ["example", "sample", "demo"],
  ["overview", "introduction", "intro"],
  ["requirement", "prerequisite"],
  ["dependency", "dependence"],
  ["download", "fetch"],
  ["merge", "combine"],
  ["issue", "bug", "problem"],
  ["fix", "repair", "patch"],
  ["feature", "capability"],
  ["function", "method", "procedure", "routine"],
  ["parameter", "argument"],
  ["option", "flag", "switch"],
  ["environment", "env"],
  ["directory", "folder", "dir"],
  ["extension", "plugin", "addon"],
  ["template", "layout"],
  ["component", "module", "widget"],
  ["library", "package"],
  ["database", "db"],
  ["cache", "caching"],
  ["index", "indexing"],
  ["authentication", "auth", "login"],
  ["permission", "privilege"],
  ["encrypt", "encryption"],
  ["decrypt", "decryption"],
  ["hash", "checksum"],
  ["certificate", "cert"],
  ["validate", "verify", "verification"],
  ["test", "testing"],
  ["debug", "debugging", "troubleshoot"],
  ["log", "logging"],
  ["monitor", "monitoring", "observe"],
  ["metric", "measure", "telemetry"],
  ["alert", "notification", "notify"],
  ["chart", "graph", "plot"],
  ["import", "ingest"],
  ["parse", "parsing"],
  ["serialize", "serialization"],
  ["encode", "encoding"],
  ["decode", "decoding"],
  ["compress", "compression"],
  ["archive", "backup"],
  ["restore", "recover"],
  ["sync", "synchronize"],
  ["async", "asynchronous"],
  ["concurrent", "parallel"],
  ["optimize", "optimization"],
  ["performance", "speed"],
  ["scale", "scaling"],
  ["limit", "quota"],
  ["retry", "retries"],
  ["style", "styling"],
  ["color", "colour"],
  ["image", "picture", "graphic"],
  ["event", "trigger"],
  ["listener", "handler"],
  ["proxy", "gateway"],
  ["security", "protection"],
  ["license", "licence"],
  ["version", "release", "revision"],
  ["polyfill", "shim"],
  ["deprecate", "deprecation"],
  ["legacy", "obsolete"],
  ["experimental", "beta"],
  ["payment", "pay"],
  ["subscribe", "subscription"],
  ["repository", "repo"],
  ["software", "program", "application", "app"],
  ["website", "site"],
  ["click", "tap"],
  ["media", "asset"],
  ["snippet", "excerpt"],
  ["comment", "annotation"],
  ["contribute", "contribution"],
  ["support", "help"],
  ["answer", "solution"],
  ["storage", "disk"],
  ["defense", "defence"],
  ["locale", "localization"],
  ["translate", "translation"],
  ["internationalization", "i18n"],
  ["navigate", "navigation"],
  ["modal", "dialog", "popup"],
  ["tooltip", "hint"],
  ["carousel", "slider"],
  ["information", "info"],
  ["notice", "announcement"],
  ["email", "mail"],
  ["product", "item"],
  ["price", "cost"],
  ["discount", "coupon"],
  ["warranty", "guarantee"],
  ["policy", "rule"],
  ["agreement", "contract"],
  ["approve", "approval"],
  ["compliance", "regulation"],
];

/**
 * Build the lookup map: every member (and the canonical term itself) is
 * stemmed to form the key; the value is the stemmed canonical term. Later
 * groups win on keyed collisions (defaults are collision-free; user files
 * are validated upstream).
 */
export function buildSynonymMap(groups: readonly SynonymGroup[]): SynonymMap {
  const map = new Map<string, string>();
  for (const group of groups) {
    if (group.length === 0) continue;
    const canonical = stemEnglishToken(group[0].toLowerCase());
    for (const member of group) {
      const word = member.trim().toLowerCase();
      if (!word) continue;
      map.set(stemEnglishToken(word), canonical);
    }
  }
  return map;
}

/**
 * Parse a synonym file: one group per line, comma-separated, `#` comments.
 * The first word of each line is the canonical term. An empty file is valid
 * (it disables synonym canonicalization).
 */
export function parseSynonymFile(text: string): SynonymGroup[] {
  const groups: SynonymGroup[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const members = line
      .split(",")
      .map((member) => member.trim().toLowerCase())
      .filter(Boolean);
    if (members.length < 2) {
      throw new LexiconError(
        `synonym file line ${i + 1}: "${line}" — each group needs at least two comma-separated words (canonical first)`,
      );
    }
    for (const member of members) {
      if (/\s/.test(member)) {
        throw new LexiconError(
          `synonym file line ${i + 1}: "${member}" — synonyms must be single words`,
        );
      }
    }
    groups.push([...new Set(members)]);
  }
  return groups;
}