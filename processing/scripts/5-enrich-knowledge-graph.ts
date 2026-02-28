import N3 from 'n3';
import PQueue from 'p-queue';
import { mkdir } from 'node:fs/promises';
import { generateObject, z } from '../llm/index.ts';

// ── Prefixes ──────────────────────────────────────────────────────────
const N3_PREFIXES = `@prefix game: <urn:game:> .
@prefix review: <urn:review:> .
@prefix prop: <urn:prop:> .
@prefix type: <urn:type:> .
@prefix obj: <urn:obj:> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
`;

const PREFIXES: Record<string, string> = {
  game: 'urn:game:',
  review: 'urn:review:',
  prop: 'urn:prop:',
  type: 'urn:type:',
  obj: 'urn:obj:',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
};

const URN = {
  type: (v: string) => `urn:type:${v}`,
  prop: (v: string) => `urn:prop:${v}`,
  obj: (v: string) => `urn:obj:${v}`,
  game: (v: string) => `urn:game:${v}`,
  rdfType: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type',
  rdfsLabel: 'http://www.w3.org/2000/01/rdf-schema#label',
};

const kgDir = `${import.meta.dirname}/../../data/kg`;
const cacheDir = `${kgDir}/enrich-cache`;
await mkdir(cacheDir, { recursive: true });
const df = N3.DataFactory;

// ── Cache helper ─────────────────────────────────────────────────────
async function cachedGenerate<T>(
  key: string,
  input: string,
  fn: () => Promise<T>,
): Promise<T> {
  const path = `${cacheDir}/${key}.json`;
  try {
    const cached = await Bun.file(path).json();
    if (cached.input === input) {
      console.log(`    (cached: ${key})`);
      return cached.output as T;
    }
  } catch {}
  const output = await fn();
  await Bun.write(path, JSON.stringify({ input, output }, null, 2));
  return output;
}

// ── Step 1: Load merged.ttl ──────────────────────────────────────────
console.log('Step 1: Loading merged.ttl...');
const store = new N3.Store();
const content = await Bun.file(`${kgDir}/merged.ttl`).text();
const toParse = `${N3_PREFIXES}\n${content}`;
try {
  const parser = new N3.Parser();
  const quads = parser.parse(toParse);
  for (const quad of quads) {
    store.addQuad(quad);
  }
} catch (err) {
  console.error(`  Parse error: ${err}`);
  process.exit(1);
}
const originalQuadCount = store.size;
console.log(`  Loaded ${originalQuadCount} quads`);

// ── Step 2: Extract entity info ──────────────────────────────────────
console.log('\nStep 2: Extracting entity info...');

interface EntityInfo {
  id: string;
  type: string;
  label: string;
  descriptions: string[];
  relatedGames: string[];
}

const entities: EntityInfo[] = [];
const allSubjects = new Set<string>();

for (const quad of store.match(null, df.namedNode(URN.rdfType))) {
  if (!quad.subject.value.startsWith('urn:obj:')) continue;
  allSubjects.add(quad.subject.value);
}

for (const subjectUri of allSubjects) {
  const id = subjectUri.replace('urn:obj:', '');

  // Get type
  const typeQuads = store.match(
    df.namedNode(subjectUri),
    df.namedNode(URN.rdfType),
  );
  let type = '';
  for (const q of typeQuads) {
    if (q.object.value.startsWith('urn:type:')) {
      type = q.object.value.replace('urn:type:', '');
      break;
    }
  }

  // Get label
  const labelQuads = store.match(
    df.namedNode(subjectUri),
    df.namedNode(URN.rdfsLabel),
  );
  let label = '';
  for (const q of labelQuads) {
    label = q.object.value;
    break;
  }

  // Get descriptions
  const descriptions: string[] = [];
  for (const q of store.match(
    df.namedNode(subjectUri),
    df.namedNode(URN.prop('description')),
  )) {
    descriptions.push(q.object.value);
  }

  // Get related games (from source property)
  const relatedGames: string[] = [];
  for (const q of store.match(
    df.namedNode(subjectUri),
    df.namedNode(URN.prop('source')),
  )) {
    if (q.object.value.startsWith('urn:game:')) {
      relatedGames.push(q.object.value.replace('urn:game:', ''));
    }
  }

  entities.push({ id, type, label, descriptions, relatedGames });
}

console.log(`  Found ${entities.length} obj: entities`);

// ── Step 3: Batch entities by type ───────────────────────────────────
console.log('\nStep 3: Batching entities by type...');

const byType = new Map<string, EntityInfo[]>();
for (const entity of entities) {
  const group = byType.get(entity.type) ?? [];
  group.push(entity);
  byType.set(entity.type, group);
}

const batchSize = 30;
const batches: EntityInfo[][] = [];
for (const [, group] of byType) {
  for (let i = 0; i < group.length; i += batchSize) {
    batches.push(group.slice(i, i + batchSize));
  }
}

console.log(
  `  ${entities.length} entities → ${batches.length} batches across ${byType.size} types`,
);

// ── Step 4: LLM enrichment ───────────────────────────────────────────
console.log('\nStep 4: Enriching with LLM...');

const enrichmentSchema = z.object({
  enrichments: z.array(
    z.object({
      subject: z
        .string()
        .describe('The entity ID being enriched (e.g. "exploration")'),
      predicate: z
        .string()
        .describe(
          'The relationship slug (e.g. "originated-in", "commonly-paired-with")',
        ),
      object: z
        .string()
        .describe('The target entity ID slug (e.g. "roguelike", "dark-souls")'),
      objectType: z
        .string()
        .describe(
          'The type of the target entity (e.g. "genre", "game-mechanic")',
        ),
      objectLabel: z
        .string()
        .describe('Human-readable label for the target entity'),
      description: z
        .string()
        .describe('Brief factual description of this relationship'),
    }),
  ),
});

type Enrichment = z.infer<typeof enrichmentSchema>['enrichments'][number];
const allEnrichments: Enrichment[] = [];

// Collect existing predicates for the prompt
const existingPredicates = new Set<string>();
for (const quad of store) {
  if (quad.predicate.value.startsWith('urn:prop:')) {
    existingPredicates.add(quad.predicate.value.replace('urn:prop:', ''));
  }
}

const queue = new PQueue({ concurrency: 6 });

for (let i = 0; i < batches.length; i++) {
  const batch = batches[i]!;
  const batchIdx = i + 1;
  queue.add(async () => {
    console.log(
      `  Batch ${batchIdx}/${batches.length} (${batch.length} entities, type: ${batch[0]!.type})...`,
    );

    const entityDescriptions = batch
      .map((e) => {
        let desc = `- ${e.id} (label: "${e.label}", type: ${e.type})`;
        if (e.descriptions.length > 0) {
          desc += `\n  Descriptions: ${e.descriptions.slice(0, 2).join('; ')}`;
        }
        if (e.relatedGames.length > 0) {
          desc += `\n  Found in games: ${e.relatedGames.join(', ')}`;
        }
        return desc;
      })
      .join('\n');

    const promptContent = `You are enriching a gaming knowledge graph. Below are entities that need enrichment with factual relationships.

ENTITIES:
${entityDescriptions}

EXISTING PREDICATES IN THE GRAPH (reuse these when appropriate):
${[...existingPredicates].sort().join(', ')}

SUGGESTED NEW PREDICATES (use if existing ones don't fit):
originated-in, commonly-paired-with, requires, influences, enhanced-by, alternative-to, evolved-from, sub-type-of, enables, contrasts-with

RULES:
1. Only add facts you are HIGHLY CONFIDENT about — verified gaming knowledge
2. Do NOT repeat information already present in the entity descriptions
3. Return an EMPTY enrichments array if you are uncertain — this is perfectly acceptable
4. Maximum 5 enrichments per entity
5. Object IDs should be lowercase slugs (e.g. "dark-souls", "roguelike-genre")
6. Focus on meaningful relationships that add real knowledge to the graph
7. Do NOT add trivial or obvious relationships

Return a JSON object with an "enrichments" array.`;

    try {
      const cacheKey = `enrich-batch-${String(batchIdx).padStart(4, '0')}`;
      const result = await cachedGenerate(cacheKey, promptContent, () =>
        generateObject({
          schema: enrichmentSchema,
          messages: [{ role: 'user', content: promptContent }],
        }),
      );

      allEnrichments.push(...result.enrichments);
      console.log(
        `    → ${result.enrichments.length} enrichments from batch ${batchIdx}`,
      );
    } catch (err) {
      console.error(`    Error in batch ${batchIdx}: ${err}`);
    }
  });
}

await queue.onIdle();
console.log(`  Total enrichments collected: ${allEnrichments.length}`);

// ── Step 5: Add enrichments to the store ─────────────────────────────
console.log('\nStep 5: Adding enrichments to store...');

let newTriples = 0;
let newEntities = 0;
let skipped = 0;

for (const enrichment of allEnrichments) {
  const subjectUri = URN.obj(enrichment.subject);

  // Validate: subject must exist in the graph
  const subjectExists = store.match(df.namedNode(subjectUri), null).size > 0;
  if (!subjectExists) {
    skipped++;
    continue;
  }

  const predicateUri = URN.prop(enrichment.predicate);
  const objectUri = URN.obj(enrichment.object);

  // Deduplicate: skip if triple already exists
  const existing = store.match(
    df.namedNode(subjectUri),
    df.namedNode(predicateUri),
    df.namedNode(objectUri),
  );
  if (existing.size > 0) {
    skipped++;
    continue;
  }

  // Add the main triple
  store.addQuad(
    df.namedNode(subjectUri),
    df.namedNode(predicateUri),
    df.namedNode(objectUri),
  );
  newTriples++;

  // Check if the object entity already exists
  const objectExists =
    store.match(df.namedNode(objectUri), df.namedNode(URN.rdfType)).size > 0;

  if (!objectExists) {
    // Create full definition for new entity
    store.addQuad(
      df.namedNode(objectUri),
      df.namedNode(URN.rdfType),
      df.namedNode(URN.type(enrichment.objectType)),
    );
    store.addQuad(
      df.namedNode(objectUri),
      df.namedNode(URN.rdfsLabel),
      df.literal(enrichment.objectLabel),
    );
    store.addQuad(
      df.namedNode(objectUri),
      df.namedNode(URN.prop('description')),
      df.literal(enrichment.description),
    );
    store.addQuad(
      df.namedNode(objectUri),
      df.namedNode(URN.prop('source')),
      df.literal('llm-enrichment'),
    );
    newEntities++;
  } else {
    // Add description as additional context for existing entities
    const descExists =
      store.match(
        df.namedNode(objectUri),
        df.namedNode(URN.prop('description')),
        df.literal(enrichment.description),
      ).size > 0;
    if (!descExists && enrichment.description) {
      store.addQuad(
        df.namedNode(objectUri),
        df.namedNode(URN.prop('description')),
        df.literal(enrichment.description),
      );
    }
  }
}

console.log(`  New triples: ${newTriples}`);
console.log(`  New entities: ${newEntities}`);
console.log(`  Skipped (not found or duplicate): ${skipped}`);

// ── Step 6: Write enriched.ttl ───────────────────────────────────────
console.log('\nStep 6: Writing enriched.ttl...');
const ttl = await new Promise<string>((resolve, reject) => {
  const writer = new N3.Writer({ prefixes: PREFIXES });
  for (const quad of store) {
    writer.addQuad(quad);
  }
  writer.end((err, result) => {
    if (err) reject(err);
    else resolve(result);
  });
});

const outPath = `${kgDir}/enriched.ttl`;
await Bun.write(outPath, ttl);

console.log(`\n=== Enrichment Stats ===`);
console.log(`  Original quads: ${originalQuadCount}`);
console.log(`  Final quads: ${store.size}`);
console.log(`  New triples added: ${newTriples}`);
console.log(`  New entities created: ${newEntities}`);
console.log(`  Skipped: ${skipped}`);
console.log(`  Output: ${outPath}`);

console.log('\nDone!');
