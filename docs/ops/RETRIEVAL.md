# Retrieval and citations

How generation picks the textbook and teacher PDF passages it sends to the model, how it cites PDF pages, and why embeddings are not being added. Implements steps 1–3 of #391. The decision at the end supersedes #208 and the RAG part of #236.

## Measured recall

The labelled set is `apps/api/src/lib/retrieval/__test__/recall-set.ts`. It has 169 queries:

- **corpus** (85): three real curriculum books, `ipas-kelas-6`, `ipas-kelas-4` and `matematika-kelas-6`.
- **pdf** (84): three PDF-like documents. Two are the reading text of `ipas-kelas-3` and `pendidikan-pancasila-kelas-6`, laid out as extracted PDF text (hard-wrapped lines, running header, page number, at most 60 pages). The third is a hand-written 33-page teaching module with repeated worksheet boilerplate.

Each expected target is one passage, identified by a short anchor phrase. Textbook targets also name their chapter, and PDF targets resolve to the pages holding the anchor. Passage-level labels are used because chapter-level labels are too easy on books with 4–8 chapters.

| Kind | Meaning |
|---|---|
| direct | Uses the passage's own key terms. |
| paraphrase | Asks for the same content in other words, often keeping one shared term. |
| reworded | Tries to avoid the passage's key terms. Added after the first baseline run showed that most PDF paraphrases kept a keyword. It was measured on the old code before any change. |
| multi | Two to four topics, as separate topics or as one string split by commas, semicolons, new lines or "dan". |
| mixed | A chosen chapter plus a custom topic from another chapter. Only the custom topic's target is scored. |

Metrics, averaged per query:

- **recall@5**: share of targets in the ranker's top 5 chunks for the joined query. This measures ranking alone, so per-topic quotas do not affect it.
- **Context recall**: share of targets in the material that `resolveRetrievalContext` returns for a 20-question sheet. This is what the model sees.

"Before" is commit `0f12eb4`, measured before any retrieval code changed. Textbook "before" in the first table is the old `USE_RAG=1` path.

| Source | Kind | Queries | recall@5 before | recall@5 after | Context recall before | Context recall after | Avg chars before | Avg chars after | Flagged low relevance |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|
| corpus | direct | 27 | 0.741 | 0.963 | 0.926 | 1.000 | 21,725 | 18,519 | 0% |
| corpus | paraphrase | 32 | 0.531 | 0.844 | 0.781 | 0.969 | 21,767 | 23,455 | 6% |
| corpus | reworded | 12 | 0.333 | 0.500 | 0.500 | 1.000 | 21,612 | 57,091 | 42% |
| corpus | multi | 9 | 0.463 | 0.630 | 0.759 | 0.926 | 21,552 | 18,181 | 0% |
| corpus | mixed | 5 | 0.800 | 1.000 | 0.000 | 1.000 | 21,616 | 29,846 | 0% |
| corpus | all | 85 | 0.578 | 0.820 | 0.739 | 0.980 | 21,700 | 26,453 | 8% |
| pdf | direct | 24 | 1.000 | 1.000 | 1.000 | 1.000 | 16,142 | 15,341 | 0% |
| pdf | paraphrase | 30 | 0.933 | 0.933 | 0.967 | 0.967 | 16,043 | 15,718 | 10% |
| pdf | reworded | 20 | 0.700 | 0.750 | 0.900 | 0.950 | 15,960 | 15,477 | 25% |
| pdf | multi | 10 | 0.917 | 0.917 | 1.000 | 1.000 | 16,688 | 15,868 | 0% |
| pdf | all | 84 | 0.895 | 0.907 | 0.964 | 0.976 | 16,128 | 15,570 | 10% |
| all | direct | 51 | 0.863 | 0.980 | 0.961 | 1.000 | 19,098 | 17,024 | 0% |
| all | paraphrase | 62 | 0.726 | 0.887 | 0.871 | 0.968 | 18,998 | 19,711 | 8% |
| all | reworded | 32 | 0.563 | 0.656 | 0.750 | 0.969 | 18,080 | 31,082 | 31% |
| all | multi | 19 | 0.702 | 0.781 | 0.886 | 0.965 | 18,992 | 16,963 | 0% |
| all | mixed | 5 | 0.800 | 1.000 | 0.000 | 1.000 | 21,616 | 29,846 | 0% |
| all | all | 169 | 0.736 | 0.863 | 0.851 | 0.978 | 18,931 | 21,044 | 9% |

Against the old default path (`USE_RAG` off), which sent the whole book for custom topics:

| Kind | Context recall before | Context recall after | Avg chars before | Avg chars after |
|---|--:|--:|--:|--:|
| direct | 1.000 | 1.000 | 119,648 | 18,519 |
| paraphrase | 1.000 | 0.969 | 119,990 | 23,455 |
| reworded | 1.000 | 1.000 | 119,581 | 57,091 |
| multi | 1.000 | 0.926 | 119,380 | 18,181 |
| mixed | 0.000 | 1.000 | 21,616 | 29,846 |
| all | 0.941 | 0.980 | 113,972 | 26,453 |

Context recall at other sheet sizes, after the change: 0.966 at 5 questions (8 chunks, 13,620 chars on average) and 0.994 at 40 questions (25 chunks, 31,546 chars).

Limits of these numbers:

- One author wrote the queries and labels. They are not real teacher queries.
- A single anchor per target undercounts broad topics. The worst remaining miss, "Gaya gesek dan gaya magnet", did retrieve about 9,700 characters of the right chapter but not the two labelled sentences.
- The same set was used to choose the fill strategy and the low-relevance threshold, so the results are somewhat optimistic.
- The PDF documents have 33–100 chunks, so 15 chunks cover 15–45% of each. Denser PDFs will score lower.
- Recall says the passage reached the model. It does not measure question quality.

### Running it

```bash
cd apps/api && pnpm exec vitest run src/lib/retrieval/__test__/retrieval-recall.test.ts
```

The test prints the report and runs with the API suite in CI in about two seconds. It fails when recall@5 drops below 0.78 (corpus), 0.87 (pdf) or 0.95 (direct queries), or when context recall drops below 0.95 for either source.

## Behaviour

`prepareGenerateContext` always calls `resolveRetrievalContext`. `USE_RAG` is no longer read.

### Ranking and selection

- All ranking is BM25 with Indonesian stemming, in process. Textbook passages are cut from the bundled markdown on each request, so no corpus index is needed. The `index-corpus` script remains, but generation no longer reads its rows. Teacher PDF chunks are read once per request with the same paged SQL on SQLite and D1 (at most 1,200 chunks).
- Function words and generic topic words ("pengertian", "proses", "ulangan harian") are ignored. A topic made only of such words matches nothing.
- **Budget**: `5 + ceil(questions / 2)` chunks, at least 8 and at most 25. That is 8 chunks for 5 questions, 15 for 20 and 25 for 40 or more. Callers that pass no `questionCount` get 15.
- **Per-topic quotas**: each topic is ranked separately and topics take turns picking their best chunk, so unused places go to the others. Free text is split on new lines, semicolons and commas (not decimal commas). "dan" does not split. At most 8 topics are ranked; extra ones are merged into the eighth.
- Chunks scoring under 20% of a topic's best score are not treated as matches.
- **Low relevance**: a topic is low relevance when no chunk holds at least 30% of its IDF-weighted terms. Terms missing from the document count against it. On a spot check of 10 off-topic or generic queries over the six documents, 43 of 60 were flagged. No direct query in the set was flagged.
- **Filling**: spare places go to the neighbours of matched chunks, then to chunks spread evenly over the document. With no match, the whole selection is an even spread.
- Output is always in document order.

### By source

| Request | Material sent |
|---|---|
| Chapters only | The chosen chapters in full, as before. |
| Custom topics only | Matched passages and their neighbours, grouped under chapter headings. If no topic is relevant, the whole book, which was the old default. |
| Chapters and custom topics | The chosen chapters in full plus matched passages from other chapters. Custom topics get their share of the budget, at least 3 chunks. An unmatched custom topic adds nothing. |
| `pdf_guru` | The free topic, plus any listed topics it does not contain. Fewer than 50 characters of material is still refused. Low relevance does not refuse the request. |
| `combine` | Textbook material followed by PDF excerpts. A topic is low relevance only if neither source covers it. |

Repair rounds and parallel parts reuse the material retrieved for their generation, and the answer-key check reads its first 12,000 characters.

Question replacement and curriculum validation rebuild the material through `resolveExamGrounding`, which calls the same `resolveRetrievalContext`. Replacement searches the PDF for the question's topic with the budget for one question; validation uses the exam's topics and question count. When the PDF is gone or too short, `combine` falls back to the textbook and `pdf_guru` to the topic alone. A hand-written question has no topic, so its replacement searches with the exam's topics. Copies made by the owner keep the PDF; a copy of another teacher's sheet does not, and falls back the same way.

### Chunks

Chunks hold at most 1,500 characters. Cuts prefer a paragraph break or heading in the second half of the window, with no overlap. Otherwise they fall at a sentence end, a line break or a space, keeping up to 200 characters of overlap. Immediate ingest at upload and the queued ingest job cut chunks the same way. PDFs uploaded earlier keep their old chunks, which still work.

### Errors

- `pdf_guru`: a database error fails retrieval with `ApiDatabaseError`, and generation returns `database_error`. The PDF is the only source, so reporting it as insufficient material would mislead the teacher.
- `combine`: a database error drops the PDF excerpts, keeps the textbook material and sets the status to `error`.

### Citations

`citeQuestionSourcePage` keeps a model-supplied `sourcePage` when that page is in the material. Otherwise it compares the question and its correct answer with each PDF chunk using BM25, ignoring function words, question boilerplate and bare numbers. The best chunk is cited only when it shares at least 2 terms and 30% of the question's term weight. In `combine` mode the textbook part is chunked and compared too, and no page is cited when a textbook chunk scores higher. A model page that is not in the material is replaced by a supported page or removed.

## Summary for logs and traces

`RetrievalContext.summary` holds counts and fixed names only:

```ts
summary: {
  status: "ok" | "low_relevance" | "error"
  chunks: number              // chunks sent; whole chapters count as their chunk equivalent
  matchedChunks: number       // of those, chunks chosen by match or as part of a chosen chapter
  topics: number
  lowRelevanceTopics: number
  chars: number               // length of curriculumText
  steps: ReadonlyArray<string>
}
```

`status` is `error` if a read failed, else `low_relevance` if any topic is low relevance, else `ok`. Step names are `bab`, `bm25`, `per-topic`, `neighbours`, `spread`, `full-corpus`, `scan-capped` and `pdf-error`. In `combine` mode the PDF steps carry a `pdf-` prefix.

`low_relevance` and `error` are logged through `logAiEvent` at `warn` level with scope `api.ai.retrieval`, the source mode and the summary fields. A failed `pdf_guru` read returns no context, so only the log line and the trace record it. Queued generation resolves context twice, once on enqueue and once in the worker, so it can log twice.

With [AI tracing](AI-TRACING.md) on, every summary is also attached to the `retrieval` span of the generation, replacement or validation trace (`topic-only` marks a fallback to the bare topic), with snake_case names and comma-joined `steps`.

## Decision on embeddings: no-go

Embeddings are not being added. This supersedes #208 in full and the two RAG criteria of #236 (an embedding model with a queryable index, and topic-focused retrieval with a default-on policy). It also settles #236's agentic search criterion: the fixed three-step expansion is removed in favour of per-topic quotas. The R2 and PDF image criteria of #236 are unaffected.

Reasons:

1. The context sent to the model already contains 97.8% of labelled targets, and 96.8% for paraphrases. The most embeddings could add on this set is about two points.
2. Most requests pick chapters, which need no search. Each search covers one book or one PDF of at most 60 pages.
3. The weak spot is real: reworded queries reach only 0.656 recall@5. Filling around matches and the whole-book fallback lift their context recall to 0.969, at the cost of sending the whole book for 7 of the 80 custom-only textbook queries (9%).
4. #208 assumed Postgres and pgvector. The app now runs on SQLite and D1. Embeddings would add a paid provider, per-upload cost, re-indexing and a new failure mode.

### When to reopen

Reopen and trial hybrid search if any of these holds:

- Context recall on this set falls below **0.90** overall or below **0.85** for paraphrased and reworded queries combined, and lexical fixes do not restore it.
- A set of at least 50 real teacher queries, labelled the same way, shows context recall below **0.85**.
- More than **25%** of at least 200 production retrievals that ran a search are `low_relevance`, and a manual review of a sample finds that most of them had relevant material in the document.
- Search has to span many documents at once, or documents well beyond 60 pages.

If reopened, start with multilingual embeddings stored beside the chunks and compared in process. Do not use FTS5 virtual tables: D1 cannot export a database that has them, and the rollback plan in `docs/ops/CLOUDFLARE.md` relies on `wrangler d1 export`.
