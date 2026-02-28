# Gaming Knowledge Graphs

A hackathon project that builds knowledge graphs from Steam game reviews and marketing data using Mistral LLMs, then lets you explore and query them visually through an interactive web app.

## How it works

1. **Fetch reviews** — Pull user reviews and app info for each game from the Steam API
2. **Sample top 50** — Select the 50 longest, non-repetitive reviews (min 100 chars) for richer content
3. **Extract triples** — Use Mistral Large to extract subject-predicate-object triples from reviews and game descriptions into N3 format
4. **Merge into a knowledge graph** — Combine and deduplicate triples from all sources into per-game TTL files
5. **Normalize the schema** — Use the LLM to merge synonymous types, predicates, and entities across all games into a single `merged.ttl`
6. **Enrich with LLM knowledge** — Augment the graph with additional factual relationships the LLM already knows
7. **Visualize** — Render the KG as an interactive force-directed graph with game comparison
8. **Query** — Query the graph using SPARQL via Comunica

## Included games

RimWorld, Dwarf Fortress, No Man's Sky, Cyberpunk 2077, Hades, Disco Elysium, Baldur's Gate 3, Terraria, The Witcher 3: Wild Hunt, Elden Ring, Kunitsu-Gami, Snacko, Doll Nest

## Tech stack

- **Runtime** — [Bun](https://bun.sh)
- **LLM** — [Mistral Large](https://mistral.ai) via the Vercel AI SDK (`@ai-sdk/mistral`, `ai`)
- **Knowledge graph** — [N3.js](https://github.com/rdfjs/N3.js) for RDF parsing/writing, [Comunica](https://comunica.dev) for in-browser SPARQL queries
- **Frontend** — React, D3.js, Tailwind CSS 4
- **Data validation** — Zod
- **Linting / formatting** — Biome

## Setup

```bash
bun install
```

Copy `.env.example` to `.env` and fill in your Mistral API key:

```bash
cp .env.example .env
```

Required environment variable:

- `MISTRAL_API_KEY` — your Mistral API key

## Generating the dataset

Run the processing scripts sequentially (1 through 5). Each script depends on the output of the previous one.

```bash
bun run processing/scripts/1-fetch-reviews-info.ts
bun run processing/scripts/2-extract-triples.ts
bun run processing/scripts/3-assemble-knowledge-graphs.ts
bun run processing/scripts/4-normalize-knowledge-graphs.ts
bun run processing/scripts/5-enrich-knowledge-graph.ts
```

### What each script does

1. **fetch-reviews-info** — Fetches up to 100+ reviews and app details from the Steam API for each game, saves raw JSON to `data/reviews/` and `data/info/`
2. **extract-triples** — Cleans reviews (filters short/repetitive ones, keeps top 50), then sends each review and game description to Mistral Large to extract N3 triples. Runs 6 concurrent LLM requests. Outputs to `data/triples/<appId>/`
3. **assemble-knowledge-graphs** — Parses all N3 triple files per game, deduplicates, and writes one TTL file per game to `data/kg/<appId>.ttl`
4. **normalize-knowledge-graphs** — Loads all per-game TTLs, then uses the LLM to: normalize types (e.g. merge "mechanic" and "gameplay-mechanic"), normalize predicates, detect entity synonyms, resolve multi-typed entities, normalize labels to Title Case, and deduplicate descriptions. Writes `data/kg/merged.ttl`
5. **enrich-knowledge-graph** — Loads `merged.ttl`, batches entities by type, asks the LLM to add factual relationships it knows about (e.g. "roguelike originated-in Rogue"). Writes `data/kg/enriched.ttl`

Budget roughly ~2 EUR in Mistral API credits for a full run.

## Frontend features

The web app has three main views:

### Graph Explorer

- Interactive force-directed graph rendered on canvas with D3.js
- Nodes color-coded by entity type (game, genre, game-mechanic, setting, character, theme, developer, platform, etc.)
- Links color-coded by predicate (praised-for, criticized-for, has-genre, has-gameplay-mechanic, etc.)
- Hover to highlight a node's neighborhood and show link labels
- Click a node to open a detail panel with descriptions and all connections
- Pan, zoom, and drag nodes
- **Game comparison** — select two games to filter the graph to their shared neighborhood and see a Jaccard similarity score

### Game Browser

- Select a game to see all its properties and connections
- Click on any connected entity to see a popover with its details and connections

### SPARQL Query

- Write and run SPARQL queries against the in-browser RDF store using Comunica
- Common prefixes (`game:`, `prop:`, `obj:`, `type:`, `rdfs:`) are auto-prepended
- Includes example queries:
  - All games and their genres
  - What is Hades praised for?
  - Mechanics shared between Elden Ring and Baldur's Gate 3
  - Games that share mechanics with No Man's Sky
  - Dependency chains between mechanics

## Development

```bash
bun dev
```

Starts the server with hot module reloading on `http://localhost:3000`.

## Production build

```bash
bun run build
```

Builds the frontend to `dist/` (minified, with sourcemaps) and copies the enriched TTL data file.

```bash
bun start
```

Runs the production server.
