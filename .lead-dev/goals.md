# Goals: kiara-viz graph readability, demo-page graph, CONTRIBUTING

From the user: dragging a node moves every other node; only the dragged node should move (edges stretch),
so the user can spread a dense graph by hand. Add a vertical density slider at the far right. Suggest and add
easy filters. Put the visualization on the demo page (Kubernetes public docs). Add CONTRIBUTING.md with
contribution steps and PR hygiene that keep quality high. Five iterations.

## Constraints
- Viewer stays one offline HTML file; no new runtime dependencies.
- Keep the warm "Soft Paper" look (`src/viz/client/app.css` tokens); dark theme keeps working.
- Respect `prefers-reduced-motion`; all new controls keyboard-accessible with labels.
- Public API and CLI flags stay backward compatible.
- Commit each iteration: yes. Push: no.

## Check commands
- `npm run typecheck`
- `npx vitest run`
- `npm run build` (also builds the viewer client)
- `npm run site:build`

## Acceptance checklist
1. Checks pass (typecheck, all tests, build, site build).
2. Dragging a node moves only that node; other nodes stay still; edges stretch; the node stays where dropped.
3. A vertical spacing slider sits at the right edge of the graph; up = more spread, down = denser; the layout
   re-settles and re-fits; value persists (localStorage); keyboard-operable; labelled.
4. Hugo/site-style links (`/docs/concepts/x/`, `x/_index.md`, pretty URLs) resolve, so the Kubernetes docs
   produce edges. Covered by unit tests.
5. Filters: click a folder in the legend to hide/show it; a "Hide unlinked files" toggle; both compose with search.
6. The demo page has a section with the kiara-viz graph of the Kubernetes docs (concepts section), built in CI,
   loaded lazily so the page stays fast.
7. CONTRIBUTING.md (setup, checks, project map, PR hygiene, review expectations) + PR template; linked from README.
8. Screenshots reviewed by the lead for each UI change (desktop and mobile), no console errors.
