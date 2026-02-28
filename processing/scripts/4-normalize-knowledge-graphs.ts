import N3 from 'n3';
import PQueue from 'p-queue';
import { games } from '../config.ts';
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

const gameSlug = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

// build game slug lookup: obj:slug -> game:slug
const gameSlugSet = new Set(games.map((g) => gameSlug(g.name)));

const kgDir = `${import.meta.dirname}/../../data/kg`;

// ── Step 1: Load all TTL files into one N3.Store ──────────────────────
console.log('Step 1: Loading all TTL files...');
const rawStore = new N3.Store();
const ttlFiles = [...new Bun.Glob('*.ttl').scanSync(kgDir)].filter(
  (f) => f !== 'merged.ttl',
);

for (const file of ttlFiles) {
  const content = await Bun.file(`${kgDir}/${file}`).text();
  const toParse = `${N3_PREFIXES}\n${content}`;
  try {
    const parser = new N3.Parser();
    const quads = parser.parse(toParse);
    for (const quad of quads) {
      rawStore.addQuad(quad);
    }
  } catch (err) {
    console.error(`  Parse error in ${file}: ${err}`);
  }
}
console.log(`  Loaded ${rawStore.size} quads from ${ttlFiles.length} files`);

// ── Step 2: Analyze — extract unique types, predicates, entities ──────
console.log('\nStep 2: Analyzing raw data...');

// Collect unique types with frequencies
const typeCounts = new Map<string, number>();
const typeExamples = new Map<string, string[]>();
for (const quad of rawStore.match(
  null,
  N3.DataFactory.namedNode(URN.rdfType),
)) {
  const typeVal = quad.object.value;
  if (!typeVal.startsWith('urn:type:')) continue;
  const shortType = typeVal.replace('urn:type:', '');
  typeCounts.set(shortType, (typeCounts.get(shortType) ?? 0) + 1);
  const examples = typeExamples.get(shortType) ?? [];
  if (examples.length < 3) {
    const subj = quad.subject.value.replace('urn:obj:', '');
    if (!examples.includes(subj)) examples.push(subj);
  }
  typeExamples.set(shortType, examples);
}
console.log(`  Found ${typeCounts.size} unique types`);

// Collect unique predicates with frequencies (excluding source, description, rdf:type, rdfs:label)
const skipPredicates = new Set([
  URN.prop('source'),
  URN.prop('description'),
  URN.rdfType,
  URN.rdfsLabel,
]);
const predCounts = new Map<string, number>();
for (const quad of rawStore) {
  if (skipPredicates.has(quad.predicate.value)) continue;
  if (!quad.predicate.value.startsWith('urn:prop:')) continue;
  const shortPred = quad.predicate.value.replace('urn:prop:', '');
  predCounts.set(shortPred, (predCounts.get(shortPred) ?? 0) + 1);
}
console.log(`  Found ${predCounts.size} unique predicates`);

// Collect all obj: entities with their labels
const entityLabels = new Map<string, string[]>();
for (const quad of rawStore.match(
  null,
  N3.DataFactory.namedNode(URN.rdfsLabel),
)) {
  if (!quad.subject.value.startsWith('urn:obj:')) continue;
  const id = quad.subject.value.replace('urn:obj:', '');
  const labels = entityLabels.get(id) ?? [];
  const label = quad.object.value;
  if (!labels.includes(label)) labels.push(label);
  entityLabels.set(id, labels);
}
console.log(`  Found ${entityLabels.size} unique entities with labels`);

// Collect entities with multiple types
const entityTypes = new Map<string, Set<string>>();
for (const quad of rawStore.match(
  null,
  N3.DataFactory.namedNode(URN.rdfType),
)) {
  if (!quad.subject.value.startsWith('urn:obj:')) continue;
  if (!quad.object.value.startsWith('urn:type:')) continue;
  const entity = quad.subject.value.replace('urn:obj:', '');
  const typeSet = entityTypes.get(entity) ?? new Set();
  typeSet.add(quad.object.value.replace('urn:type:', ''));
  entityTypes.set(entity, typeSet);
}

// ── Step 3: LLM calls ────────────────────────────────────────────────
console.log('\nStep 3: Generating LLM mappings...');

// ── Call 1: Type Normalization ──
console.log('  3a: Type normalization...');
const typeInput = [...typeCounts.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(
    ([t, count]) =>
      `${t} (${count}x, e.g. ${(typeExamples.get(t) ?? []).join(', ')})`,
  )
  .join('\n');

const typeMappingSchema = z.object({
  mappings: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
    }),
  ),
});

const typeResult = await generateObject({
  schema: typeMappingSchema,
  messages: [
    {
      role: 'user',
      content: `Here are all entity types in a gaming knowledge graph with frequencies and example entities for each:

${typeInput}

Merge synonymous or overlapping types into canonical forms. You decide what the canonical types should be — just ensure the final set is coherent, non-overlapping, and covers all the data. Every type listed above must appear exactly once as a "from" value. Types that are already good canonical forms should map to themselves.

Return a JSON object with a "mappings" array where each entry has "from" (original type) and "to" (canonical type).`,
    },
  ],
});
const typeMappings = new Map(typeResult.mappings.map((m) => [m.from, m.to]));
const canonicalTypes = new Set(typeMappings.values());
console.log(
  `    ${typeCounts.size} types → ${canonicalTypes.size} canonical types`,
);

// ── Call 2: Predicate Normalization ──
console.log('  3b: Predicate normalization...');
const predInput = [...predCounts.entries()]
  .sort((a, b) => b[1] - a[1])
  .map(([p, count]) => `${p} (${count}x)`)
  .join('\n');

const predResult = await generateObject({
  schema: typeMappingSchema, // same schema
  messages: [
    {
      role: 'user',
      content: `Here are all predicates used in a gaming knowledge graph with frequencies:

${predInput}

Merge synonymous predicates into canonical forms. You decide the canonical set — just ensure it's coherent and non-overlapping. Every predicate listed above must appear exactly once as a "from" value. Predicates that are already good canonical forms should map to themselves.

Return a JSON object with a "mappings" array where each entry has "from" (original predicate) and "to" (canonical predicate).`,
    },
  ],
});
const predMappings = new Map(predResult.mappings.map((m) => [m.from, m.to]));
const canonicalPreds = new Set(predMappings.values());
console.log(
  `    ${predCounts.size} predicates → ${canonicalPreds.size} canonical predicates`,
);

// ── Call 3: Entity Synonym Groups ──
console.log('  3c: Entity synonym detection...');
const entityEntries = [...entityLabels.entries()].map(([id, labels]) => ({
  id,
  labels: labels.join('; '),
}));

const synonymSchema = z.object({
  synonyms: z.array(
    z.object({
      canonical: z.string(),
      aliases: z.array(z.string()),
    }),
  ),
});

const batchSize = 500;
const batches: Array<typeof entityEntries> = [];
for (let i = 0; i < entityEntries.length; i += batchSize) {
  batches.push(entityEntries.slice(i, i + batchSize));
}

const synonymGroups: Array<{ canonical: string; aliases: string[] }> = [];
const queue = new PQueue({ concurrency: 3 });

for (let i = 0; i < batches.length; i++) {
  const batch = batches[i]!;
  const batchIdx = i + 1;
  queue.add(async () => {
    console.log(
      `    Batch ${batchIdx}/${batches.length} (${batch.length} entities)...`,
    );
    const batchInput = batch.map((e) => `${e.id} → ${e.labels}`).join('\n');

    const result = await generateObject({
      schema: synonymSchema,
      messages: [
        {
          role: 'user',
          content: `Here are entity IDs and their labels from a gaming knowledge graph:

${batchInput}

Find groups that refer to the same concept (e.g. spelling variants, abbreviations, full/short forms, singular/plural) and pick a canonical ID for each group. Only group things that truly mean the same thing — don't merge distinct concepts. If an entity has no synonyms, do not include it.

Return a JSON object with a "synonyms" array where each entry has "canonical" (the best ID to keep) and "aliases" (array of IDs that should be merged into the canonical one).`,
        },
      ],
    });
    synonymGroups.push(...result.synonyms);
  });
}
await queue.onIdle();

// Build entity remap: alias -> canonical
const entityRemap = new Map<string, string>();
for (const group of synonymGroups) {
  for (const alias of group.aliases) {
    entityRemap.set(alias, group.canonical);
  }
}
console.log(
  `    Found ${synonymGroups.length} synonym groups, ${entityRemap.size} aliases remapped`,
);

// ── Call 4: Multi-Type Resolution ──
console.log('  3d: Multi-type resolution...');

// After type mappings, find entities that still have multiple canonical types
const entityCanonicalTypes = new Map<string, Set<string>>();
for (const [entity, types] of entityTypes) {
  // resolve entity through synonym remap
  const canonEntity = entityRemap.get(entity) ?? entity;
  const canonTypes = entityCanonicalTypes.get(canonEntity) ?? new Set();
  for (const t of types) {
    const mapped = typeMappings.get(t) ?? t;
    canonTypes.add(mapped);
  }
  entityCanonicalTypes.set(canonEntity, canonTypes);
}

const multiTyped = [...entityCanonicalTypes.entries()]
  .filter(([, types]) => types.size > 1)
  .map(([entity, types]) => ({
    entity,
    types: [...types],
    labels: entityLabels.get(entity)?.join('; ') ?? '',
  }));

console.log(`    ${multiTyped.length} entities with multiple types`);

const multiTypeSchema = z.object({
  resolutions: z.array(
    z.object({
      entity: z.string(),
      canonicalType: z.string(),
    }),
  ),
});

const multiTypeRemap = new Map<string, string>();
if (multiTyped.length > 0) {
  // batch into chunks of ~200
  const mtBatchSize = 200;
  const mtBatches: Array<typeof multiTyped> = [];
  for (let i = 0; i < multiTyped.length; i += mtBatchSize) {
    mtBatches.push(multiTyped.slice(i, i + mtBatchSize));
  }

  for (let i = 0; i < mtBatches.length; i++) {
    const batch = mtBatches[i]!;
    console.log(
      `    Multi-type batch ${i + 1}/${mtBatches.length} (${batch.length} entities)...`,
    );

    const mtInput = batch
      .map(
        (e) =>
          `${e.entity} (labels: ${e.labels}) → types: ${e.types.join(', ')}`,
      )
      .join('\n');

    const result = await generateObject({
      schema: multiTypeSchema,
      messages: [
        {
          role: 'user',
          content: `These entities in a gaming knowledge graph were assigned multiple types. For each, pick the single most appropriate type from the listed options.

${mtInput}

Return a JSON object with a "resolutions" array where each entry has "entity" (the entity ID) and "canonicalType" (the single best type).`,
        },
      ],
    });

    for (const r of result.resolutions) {
      multiTypeRemap.set(r.entity, r.canonicalType);
    }
  }
}
console.log(`    Resolved ${multiTypeRemap.size} multi-typed entities`);

// ── Step 4: Apply mappings to build normalized store ──────────────────
console.log('\nStep 4: Applying mappings...');
const outStore = new N3.Store();
const df = N3.DataFactory;

// Helper: remap a term
const remapTerm = (term: N3.NamedNode): N3.NamedNode => {
  const val = term.value;

  // remap obj: entities
  if (val.startsWith('urn:obj:')) {
    const id = val.replace('urn:obj:', '');
    const canonical = entityRemap.get(id) ?? id;
    // check if this obj is actually a game reference
    if (gameSlugSet.has(canonical)) {
      return df.namedNode(URN.game(canonical));
    }
    return df.namedNode(URN.obj(canonical));
  }

  // remap predicates
  if (val.startsWith('urn:prop:')) {
    const id = val.replace('urn:prop:', '');
    if (skipPredicates.has(val)) return term; // keep source, description as-is
    const mapped = predMappings.get(id) ?? id;
    return df.namedNode(URN.prop(mapped));
  }

  // remap types
  if (val.startsWith('urn:type:')) {
    const id = val.replace('urn:type:', '');
    const mapped = typeMappings.get(id) ?? id;
    return df.namedNode(URN.type(mapped));
  }

  return term;
};

// Process all quads
for (const quad of rawStore) {
  let subj = quad.subject as N3.NamedNode;
  let pred = quad.predicate as N3.NamedNode;
  let obj: N3.NamedNode | N3.Literal;

  // remap subject
  subj = remapTerm(subj);

  // remap predicate
  pred = remapTerm(pred);

  if (quad.object.termType === 'NamedNode') {
    let remapped = remapTerm(quad.object as N3.NamedNode);

    // For rdf:type triples on obj: entities, apply multi-type resolution
    if (pred.value === URN.rdfType && subj.value.startsWith('urn:obj:')) {
      const entityId = subj.value.replace('urn:obj:', '');
      const resolvedType = multiTypeRemap.get(entityId);
      if (resolvedType) {
        // only keep the resolved canonical type
        const remappedType = remapped.value.replace('urn:type:', '');
        if (remappedType !== resolvedType) continue; // skip non-canonical types
      }
    }

    // Cross-game references: if obj is typed as game, remap to game: namespace
    if (pred.value === URN.rdfType && remapped.value === URN.type('game')) {
      const entityId = subj.value.replace('urn:obj:', '');
      if (gameSlugSet.has(entityId)) {
        // This entity is a game — remap subject to game: namespace
        subj = df.namedNode(URN.game(entityId));
      }
    }

    obj = remapped;
  } else {
    // Literal value (labels, descriptions, etc.)
    obj = quad.object as N3.Literal;
  }

  outStore.addQuad(df.quad(subj, pred, obj));
}

// ── Normalize labels: Title Case, deduplicate ──
console.log('  Normalizing labels...');
const toTitleCase = (s: string): string =>
  s.replace(
    /\w\S*/g,
    (txt) => txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase(),
  );

// Collect all labels per subject, then keep one Title Case version
const labelQuads = outStore.match(null, df.namedNode(URN.rdfsLabel));
const labelsBySubject = new Map<string, Set<string>>();
for (const q of labelQuads) {
  const set = labelsBySubject.get(q.subject.value) ?? new Set();
  set.add(q.object.value);
  labelsBySubject.set(q.subject.value, set);
}

// Remove all existing labels and add normalized ones
for (const q of [...outStore.match(null, df.namedNode(URN.rdfsLabel))]) {
  outStore.removeQuad(q);
}
for (const [subj, labels] of labelsBySubject) {
  // pick the first label, Title Case it
  const normalized = new Set<string>();
  for (const label of labels) {
    normalized.add(toTitleCase(label));
  }
  // deduplicate — keep unique Title-Cased labels (usually just one)
  const unique = [...normalized].slice(0, 1); // single canonical label
  for (const label of unique) {
    outStore.addQuad(
      df.namedNode(subj),
      df.namedNode(URN.rdfsLabel),
      df.literal(label),
    );
  }
}

// ── Deduplicate descriptions: Jaccard >0.7, keep ≤3 shortest distinct ──
console.log('  Deduplicating descriptions...');
const wordSet = (s: string): Set<string> =>
  new Set(s.toLowerCase().split(/\s+/).filter(Boolean));

const jaccard = (a: Set<string>, b: Set<string>): number => {
  let intersection = 0;
  for (const w of a) {
    if (b.has(w)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 1 : intersection / union;
};

const descQuads = outStore.match(null, df.namedNode(URN.prop('description')));
const descsBySubject = new Map<string, string[]>();
for (const q of descQuads) {
  const arr = descsBySubject.get(q.subject.value) ?? [];
  arr.push(q.object.value);
  descsBySubject.set(q.subject.value, arr);
}

// Remove all existing descriptions
for (const q of [
  ...outStore.match(null, df.namedNode(URN.prop('description'))),
]) {
  outStore.removeQuad(q);
}

// Add deduplicated descriptions
for (const [subj, descs] of descsBySubject) {
  // sort by length ascending
  const sorted = [...new Set(descs)].sort((a, b) => a.length - b.length);

  // greedily pick descriptions that are distinct (Jaccard < 0.7 with all already picked)
  const kept: string[] = [];
  const keptWordSets: Set<string>[] = [];
  for (const desc of sorted) {
    if (kept.length >= 3) break;
    const ws = wordSet(desc);
    const tooSimilar = keptWordSets.some((k) => jaccard(ws, k) > 0.7);
    if (!tooSimilar) {
      kept.push(desc);
      keptWordSets.push(ws);
    }
  }

  for (const desc of kept) {
    outStore.addQuad(
      df.namedNode(subj),
      df.namedNode(URN.prop('description')),
      df.literal(desc),
    );
  }
}

// ── Step 5: Write merged.ttl + print stats ──────────────────────────
console.log('\nStep 5: Writing merged.ttl...');
const ttl = await new Promise<string>((resolve, reject) => {
  const writer = new N3.Writer({ prefixes: PREFIXES });
  for (const quad of outStore) {
    writer.addQuad(quad);
  }
  writer.end((err, result) => {
    if (err) reject(err);
    else resolve(result);
  });
});

const outPath = `${kgDir}/merged.ttl`;
await Bun.write(outPath, ttl);

// Stats
const outTypeCounts = new Set<string>();
for (const q of outStore.match(null, df.namedNode(URN.rdfType))) {
  if (q.object.value.startsWith('urn:type:')) outTypeCounts.add(q.object.value);
}

const outPredCounts = new Set<string>();
for (const q of outStore) {
  if (
    q.predicate.value.startsWith('urn:prop:') &&
    !skipPredicates.has(q.predicate.value)
  )
    outPredCounts.add(q.predicate.value);
}

console.log(`\n=== Normalization Stats ===`);
console.log(`  Quads: ${rawStore.size} → ${outStore.size}`);
console.log(`  Types: ${typeCounts.size} → ${outTypeCounts.size}`);
console.log(`  Predicates: ${predCounts.size} → ${outPredCounts.size}`);
console.log(`  Entity synonyms merged: ${entityRemap.size}`);
console.log(`  Multi-typed entities resolved: ${multiTypeRemap.size}`);
console.log(`  Output: ${outPath}`);

console.log('\nDone!');
