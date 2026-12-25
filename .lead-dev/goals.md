# Goals — kiara-viz filters

Repo: ~/Documents/repos/kapoorlabs/kiara-site-search. Push: no (user asks separately).

Add the filters the lead suggested, so dense doc maps are easy to narrow down:
1. Neighbourhood focus (one file plus everything 1 or 2 links away).
2. Minimum links.
3. Front-matter field filter (tags, content_type, status… detected automatically).
4. Recently changed (git dates, else file mtime; hidden when every file has the same date).
5. Broken links (files whose relative links point at missing files).
6. Sidebar search results dim when their file is hidden by a filter.

All filters compose with each other and with search. Warm theme, keyboard accessible, works on phones.

## Checklist
1. Checks pass: `npm run typecheck && npx vitest run && npm run build && npm run site:build`.
2. Data: VizNode carries `broken` (unresolved relative in-root links) and `updated` (ISO date); unit tests.
3. Pure `visibleIds(model, filters)` in the client model with unit tests covering every filter and their composition.
4. Focus: shift-click a node or "Map around this file" in the reader focuses it; 1/2-hop choice; a clear way out.
5. Min links, field filter, changed-within and broken-only controls in a compact "More filters" panel; controls
   hide when the data has nothing to filter.
6. Sidebar results for hidden files are dimmed and labelled.
7. README "Visualize your docs" documents the filters.
8. Lead reviewed desktop + phone screenshots on the Kubernetes concepts map; no console errors.
9. (user, added) The reader uses all available horizontal width on wide monitors (no 44rem column), with comfortable
   side padding; tables/code/images still fit.
