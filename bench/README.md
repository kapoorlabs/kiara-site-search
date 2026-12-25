# Benchmarks

Everything Kiara claims about relevance, speed and tokens comes from this folder. The latest results are
in [`results/latest.md`](./results/latest.md), and the raw per-query rankings are in
[`results/latest.json`](./results/latest.json).

## Rerun it yourself

```bash
git clone https://github.com/kapoorlabs/kiara-site-search && cd kiara-site-search
npm install
npm run bench          # downloads both datasets, builds, runs every system, writes results/
```

`node bench/run.mjs --only k8s` or `--only scifact` runs one dataset, and `--systems kiara,bm25` runs a
subset of systems.

## The two datasets

**SciFact (public).** One of the 18 datasets in [BEIR](https://github.com/beir-cellar/beir), the standard
public benchmark for search. It has 5,183 scientific abstracts, 300 test claims, and relevance labels made by
domain experts. We didn't write any of the questions or the answers. `fetch.mjs` downloads the official BEIR
copy, and we score the official test split with nDCG@10, the same setup as the
[BEIR paper](https://arxiv.org/abs/2104.08663) (Thakur et al., NeurIPS 2021). That makes our numbers directly
comparable with the scores published there:

| System | SciFact nDCG@10 | Source |
| --- | :-: | --- |
| **Kiara** (MCP server: keyword index + bge-small re-ranker on CPU) | **0.737** | this repo |
| **Kiara, keyword index only** (no model) | **0.689** | this repo |
| BM25 + cross-encoder re-ranker | 0.688 | BEIR paper, Table 2 |
| BM25 (our implementation, k1 1.2, b 0.75) | 0.683 | this repo |
| docT5query | 0.675 | BEIR paper |
| ColBERT | 0.671 | BEIR paper |
| BM25 (Elasticsearch) | 0.665 | BEIR paper |
| GenQ | 0.644 | BEIR paper |
| TAS-B | 0.643 | BEIR paper |
| DeepCT | 0.630 | BEIR paper |
| SPARTA | 0.582 | BEIR paper |
| ANCE | 0.507 | BEIR paper |
| DPR | 0.318 | BEIR paper |
| grep / ripgrep | 0.031 | this repo |

The BEIR paper's systems date from 2021. Today's large embedding models score in the same range on SciFact,
some a little higher. They need a model and a vector for every page; Kiara's re-ranker is a 33M-parameter
model that runs on CPU.

**Kubernetes docs (ours).** 1,792 Markdown files from
[kubernetes/website](https://github.com/kubernetes/website) (commit `7420e6b`, `content/en/docs`). There are 50
real questions with hand-made relevance labels in
[`datasets/k8s-docs/queries.jsonl`](./datasets/k8s-docs/queries.jsonl): 2 means "this page answers it" and
1 means "related". Each question is asked three ways: as a natural question, as bare keywords, and as
keywords with seeded random typos. We wrote these labels ourselves, which is why SciFact is the number to
trust if you're sceptical.

## The systems

| Name | What it does |
| --- | --- |
| `grep`, `rg` | Case-insensitive search for any query word. Files are ranked by matching-line count, like `rg -i -c`, and the agent reads its top 5 files whole. |
| `bm25` | A textbook BM25 over the same files (k1 1.2, b 0.75); the agent reads the top 5 files whole. |
| `kiara` | The real MCP server, called through the MCP SDK in-process. Question-like queries are re-ranked with `Xenova/bge-small-en-v1.5`, with vectors cached on disk. The agent reads Kiara's response: paragraphs with line numbers, not whole files. |
| `kiara-lexical` | The same server with re-ranking off: keyword index only, no model. This is what the in-browser demo runs. |
| `kiara-stdio` | The same as `kiara`, over a real stdio connection, to show the transport adds almost no latency. Kubernetes only. |

## The metrics

- **nDCG@10**: are the right pages at the top of the first 10 results? 1.0 is perfect.
- **R@5**: share of the relevant pages that appear in the top 5.
- **MRR@10**: 1 ÷ the rank of the first relevant page.
- **p50 / p95 ms**: median and 95th-percentile search time, after one untimed warm-up per query.
- **payload tok (median)**: what the agent has to read per search (characters ÷ 4). For grep, rg and BM25,
  that's the top 5 files in full; for Kiara, it's its actual response.
- **rel-2 in payload**: how often a page that answers the question is in what the agent reads. Only the
  Kubernetes questions have these labels; SciFact shows 0 here.
- **startup ms**: time to index the docs and answer a first search (warm vector cache for `kiara`).

Results in `results/latest.md` were measured on an Apple M5 Ultra with Node 26, ripgrep 15 and BSD grep 2.6.
Absolute times vary by machine; relevance scores don't.
