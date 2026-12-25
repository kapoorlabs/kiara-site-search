# Goals: Goal 2: the best local-docs search for agents (kiara-mcp)

Agents should call `kiara-mcp search` instead of grepping files, because Kiara returns the right passage
faster and with fewer tokens. Prove it with a reproducible benchmark against grep, ripgrep and BM25.

## Constraints
- Kiara (`@kapoorlabs/kiara-ts`) must stay on the retrieval path (candidate generation and typo correction).
  Ranking/scoring on top of Kiara candidates may live in site-search.
- If a kiara-ts change is required to reach a target, STOP the loop and write a proposal (`.lead-dev/kiara-ts-proposal.md`).
- Benchmark data lives in `bench/.cache/` (git-ignored); the pinned k8s commit is `7420e6bb42351bac86b577b41cf0aa54e28a4e1a`.
- Public library API (`createSearch`, element, CLI flags) stays backward compatible.
- Commit each iteration: yes
- Push: no

## Check commands
- `npm run typecheck`
- `npx vitest run`
- `npm run build`
- `npm run bench` (writes `bench/results/latest.md`)

## Datasets
- **k8s-docs**: 50 developer questions over the Kubernetes docs (1,792 md files), graded qrels in
  `bench/datasets/k8s-docs/queries.jsonl`, in three forms: `question` (natural), `keywords`, `typo`
  (deterministic single-edit typos of keyword queries, seed 42).
- **scifact**: BEIR SciFact test split (5,183 docs, 300 queries), standard qrels.

## Acceptance checklist
1. Check commands pass (typecheck, tests, build).
2. `npm run bench` runs grep, rg, bm25 and kiara on both datasets and writes a markdown + JSON report.
3. k8s natural questions: Kiara nDCG@10 ≥ BM25 + 0.05 and ≥ rg + 0.15.
4. k8s keyword queries: Kiara nDCG@10 ≥ BM25.
5. k8s typo queries: Kiara nDCG@10 ≥ BM25 + 0.15, and ≤ 0.05 below Kiara's own keyword score.
6. SciFact: Kiara nDCG@10 ≥ BM25 − 0.02.
7. Latency (k8s, warm): Kiara in-process p95 ≤ 10 ms; MCP round-trip p95 ≤ 25 ms; both below rg p50.
8. Payload: median MCP `search` response (limit 5) ≤ 4,000 tokens (chars/4), and for ≥ 90% of natural queries
   the response contains text from a relevance-2 file.
9. Cold start: `kiara-mcp` ready to answer on the k8s docs in ≤ 3 s.
10. Tool descriptions + README tell agents/users to use Kiara instead of grep, with the benchmark table in README.
