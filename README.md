# Gaming Knowledge Graphs

A hackathon project that builds knowledge graphs from Steam game reviews and marketing data, then lets you explore and query them visually.

## How it works

1. **Fetch reviews** — Pull user reviews for a game from Steam
2. **Sample top 50** — Select the 50 longest reviews for richer content
3. **Extract triples** — Use an LLM to extract subject-predicate-object triples from reviews and marketing data (label, description, source)
4. **Merge into a knowledge graph** — Combine triples from all reviews into a single unified KG
5. **Auto-cleanup schema** — Automatically normalize and deduplicate the schema for each KG
6. **Enrich with LLM knowledge** — Augment the graph with additional facts the LLM already knows
7. **Visualize** — Render the KG as an interactive force-directed graph
8. **Query** — Query the graph using N3 and a query plugin

## Setup

```bash
bun install
```

Copy `.env.example` to `.env` and fill in your Mistral API key:

```bash
cp .env.example .env
```

## Generating the dataset

Run the processing scripts sequentially (1 through 5). Each script depends on the output of the previous one.

```bash
bun run processing/scripts/1-fetch-reviews-info.ts
bun run processing/scripts/2-extract-triples.ts
bun run processing/scripts/3-assemble-knowledge-graphs.ts
bun run processing/scripts/4-normalize-knowledge-graphs.ts
bun run processing/scripts/5-enrich-knowledge-graph.ts
```

Budget roughly ~2 EUR in Mistral API credits for a full run.

## Development

```bash
bun dev
```

## Production

```bash
bun start
```
