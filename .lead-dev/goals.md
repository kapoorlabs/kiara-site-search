# Goal 1: the best experience for reading and searching docs (`kiara-viz`)

Use with the lead-dev-loop plugin:
`copilot --agent lead-dev-loop:lead` then `/lead-dev-loop .lead-dev/goals.md`.

## Acceptance criteria

1. **Layout**: an Obsidian-style shell. The header holds only the title, search and controls. A left sidebar (resizable, collapsible with Ctrl+\) has Search, Files and Links tabs. Long link lists never take vertical space from the map or the reader.
2. **Search**: full-text and typo tolerant (`refnd` finds "refund"), with section-level results and highlighted snippets, plus keyboard navigation (`/`, Ctrl/⌘+K, ↑/↓, Enter, Esc).
3. **Search filters the map**: only matches plus a small number of closest neighbours are shown (as faded context); clearing the search restores the full graph.
4. **Graph feel**: zoom is smooth and eased; dragging is fluid; nodes and labels are readable without heavy overlap. p95 frame time is ≤ 20 ms on a 300-file corpus.
5. **Reading**: a warm paper theme (own palette, OFL fonts) with a remembered dark toggle and a comfortable measure. It renders callouts, tables, task lists, highlighted code, local images and Mermaid. The sidebar shows the outline and labelled links to and from the page.
6. **Navigation**: ✕, Esc and Back return to the map focused on the last-read file; `#doc=` deep links work.
7. **Packaging**: a single offline HTML file with no console errors in light or dark mode; `npm run typecheck`, `npx vitest run` and `npm run build` pass.

## How to verify

- Generate a map from a realistic corpus (`npx kiara-viz ./docs`) and inspect it in headless Chrome (screenshots for light, dark, search and reader).
- Measure zoom and drag frame times on a generated 300-file corpus.
