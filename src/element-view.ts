import { makeSnippet } from "./searcher.js";
import type { ScoredSearchRow, ScoredSearchRowV2, SiteSearchResult } from "./types.js";

/** v2 layered rows carry a display breadcrumb; v1 rows carry a section label. */
export function isLayeredRow(row: ScoredSearchRow): row is ScoredSearchRowV2 {
  return "breadcrumb" in row;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Typed words first, then typo corrections, so both can be found and highlighted. */
function highlightTerms(query: string, corrected: Readonly<Record<string, string>>): string[] {
  return [query, ...Object.values(corrected)]
    .join(" ")
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 1);
}

export function highlightSnippet(
  text: string,
  query: string,
  corrected: Readonly<Record<string, string>> = {},
): string {
  const terms = highlightTerms(query, corrected);
  const snippet = makeSnippet(text, terms.join(" "), 90);
  if (terms.length === 0) return escapeHtml(snippet);
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  return snippet
    .split(pattern)
    .map((part, i) => (i % 2 === 1 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
    .join("");
}

/** Render the result list items, with highlighted snippets. */
export function renderResults(result: SiteSearchResult, query: string): string {
  return result.results
    .map((row, index) => {
      const layered = isLayeredRow(row);
      const meta = layered
        ? `<span class="kss-breadcrumb">${escapeHtml(row.breadcrumb.join(" › "))}</span>`
        : row.section
          ? `<span class="kss-section">${escapeHtml(String(row.section))}</span>`
          : "";
      return `
          <li role="option" id="kss-option-${index}" aria-selected="false" data-index="${index}">
            <span class="kss-title">${escapeHtml(row.title)}</span>
            ${meta}
            <span class="kss-snippet">${highlightSnippet(row.text, query, result.correctedKeywords)}</span>
          </li>`;
    })
    .join("");
}