import N3 from 'n3';
import { mkdir } from 'node:fs/promises';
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
const cacheDir = `${kgDir}/cache`;
await mkdir(cacheDir, { recursive: true });

// ── LLM cache: saves input+output to JSON, reuses on matching input ──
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

const typePrompt = `Here are all entity types in a gaming knowledge graph with frequencies and example entities for each:

${typeInput}

Merge synonymous or overlapping types into canonical forms. You decide what the canonical types should be — just ensure the final set is coherent, non-overlapping, and covers all the data. Every type listed above must appear exactly once as a "from" value. Types that are already good canonical forms should map to themselves.

Return a JSON object with a "mappings" array where each entry has "from" (original type) and "to" (canonical type).`;

const typeResult = await cachedGenerate('type-normalization', typePrompt, () =>
  generateObject({
    schema: typeMappingSchema,
    messages: [{ role: 'user', content: typePrompt }],
  }),
);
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

const predPrompt = `Here are all predicates used in a gaming knowledge graph with frequencies:

${predInput}

Merge synonymous predicates into canonical forms. You decide the canonical set — just ensure it's coherent and non-overlapping. Every predicate listed above must appear exactly once as a "from" value. Predicates that are already good canonical forms should map to themselves.

CRITICAL: Do NOT merge predicates that have opposite directions. In RDF triples (subject predicate object), the direction matters:
- "supported-by" (subject is supported BY object) is the REVERSE of "supports" (subject supports object) — do NOT merge these
- "inspired" (subject inspired object) is the REVERSE of "inspired-by" (subject was inspired BY object) — do NOT merge these
- "co-developed-with" (collaboration) is NOT the same as "developed-using" (tool/engine usage) — do NOT merge these
- Only merge predicates that truly mean the same thing in the same direction (e.g. "has-feature" and "features" are the same)

Return a JSON object with a "mappings" array where each entry has "from" (original predicate) and "to" (canonical predicate).`;

const predResult = await cachedGenerate(
  'predicate-normalization',
  predPrompt,
  () =>
    generateObject({
      schema: typeMappingSchema,
      messages: [{ role: 'user', content: predPrompt }],
    }),
);
const predMappings = new Map(predResult.mappings.map((m) => [m.from, m.to]));

// Fix direction-reversing predicate merges
// "developed" (active: X developed Y) must NOT become "developed-by" (passive: X developed-by Y)
const predDirectionFixes: Record<string, string> = {
  developed: 'developed',
  'developed-with': 'co-developed-with',
};
for (const [from, to] of Object.entries(predDirectionFixes)) {
  if (predMappings.has(from)) {
    predMappings.set(from, to);
  }
}

const canonicalPreds = new Set(predMappings.values());
console.log(
  `    ${predCounts.size} predicates → ${canonicalPreds.size} canonical predicates`,
);

// ── Call 3: Entity Synonym Groups ──
console.log('  3c: Entity synonym detection...');
const entityEntries = [...entityLabels.entries()]
  .map(([id, labels]) => ({ id, labels: labels.join('; ') }));

const synonymSchema = z.object({
  synonyms: z.array(
    z.object({
      canonical: z.string(),
      aliases: z.array(z.string()),
    }),
  ),
});

// Group entities by their longest word (stem) so potential synonyms
// like "exploration", "space-exploration", "exploration-game" are together
const stemOf = (id: string) => {
  const words = id.split('-');
  return words.reduce((a, b) => (a.length >= b.length ? a : b));
};

const stemGroups = new Map<string, typeof entityEntries>();
for (const entry of entityEntries) {
  const stem = stemOf(entry.id);
  const group = stemGroups.get(stem) ?? [];
  group.push(entry);
  stemGroups.set(stem, group);
}

// Pack stem groups into batches, keeping each group intact
const batchSize = 500;
const synonymBatches: Array<typeof entityEntries> = [];
let currentBatch: typeof entityEntries = [];
for (const group of stemGroups.values()) {
  if (currentBatch.length + group.length > batchSize && currentBatch.length > 0) {
    synonymBatches.push(currentBatch);
    currentBatch = [];
  }
  currentBatch.push(...group);
}
if (currentBatch.length > 0) synonymBatches.push(currentBatch);

console.log(
  `    ${entityEntries.length} entities → ${stemGroups.size} stem groups → ${synonymBatches.length} batches`,
);

const synonymPromptText = `Find groups that refer to the EXACT SAME concept (e.g. spelling variants, abbreviations, singular/plural, hyphenation differences) and pick a canonical ID for each group.

STRICT RULES — do NOT merge:
- Sub-types with parent types (e.g. "side-quests" and "quests" are DIFFERENT, "dark-atmosphere" and "atmosphere" are DIFFERENT)
- Qualified/modified concepts with the base concept (e.g. "steep-learning-curve" ≠ "learning-curve", "clunky-crafting-system" ≠ "crafting-system")
- Criticisms with features (e.g. "missing-dialogue-options" ≠ "dialogue-options", "no-expansions" ≠ "expansions")
- Specific games/products with generic concepts (e.g. "racing" ≠ a specific racing game)
- Entities that just share a common word (e.g. "hidden-items" ≠ "hidden-npcs" ≠ "hidden-paths")
- An entity with itself — never include an entity as its own alias

ONLY merge when two IDs are genuinely interchangeable names for the same thing. When in doubt, do NOT merge.

Return a JSON object with a "synonyms" array where each entry has "canonical" (the best ID to keep) and "aliases" (array of OTHER IDs that should be merged into the canonical one). If no synonyms exist in this batch, return an empty array.`;

const synonymGroups: Array<{ canonical: string; aliases: string[] }> = [];
const synonymQueue = new PQueue({ concurrency: 6 });
for (let i = 0; i < synonymBatches.length; i++) {
  const batchIdx = i;
  synonymQueue.add(async () => {
    const batch = synonymBatches[batchIdx]!;
    console.log(
      `    Batch ${batchIdx + 1}/${synonymBatches.length} (${batch.length} entities)...`,
    );
    const batchInput = batch.map((e) => `${e.id} → ${e.labels}`).join('\n');

    const synonymPrompt = `Here are entity IDs and their labels from a gaming knowledge graph:

${batchInput}

${synonymPromptText}`;

    const result = await cachedGenerate(
      `synonym-batch-${batchIdx + 1}`,
      synonymPrompt,
      () =>
        generateObject({
          schema: synonymSchema,
          messages: [{ role: 'user', content: synonymPrompt }],
        }),
    );
    synonymGroups.push(...result.synonyms);
  });
}
await synonymQueue.onIdle();

// Filter self-references from synonym output
for (const group of synonymGroups) {
  group.aliases = group.aliases.filter((a) => a !== group.canonical);
}
// Remove empty groups
const filteredSynonyms = synonymGroups.filter((g) => g.aliases.length > 0);
console.log(
  `    LLM returned ${synonymGroups.length} groups, ${filteredSynonyms.length} after filtering self-refs`,
);

// Hardcoded synonyms the LLM consistently misses
const hardcodedSynonyms: Array<{ canonical: string; aliases: string[] }> = [
  { canonical: 'soulslike', aliases: ['souls-like', 'soulsborne', 'soulsborne-like', 'souls-game', 'soulslike-genre', 'soulsborne-games'] },
  { canonical: 'za-um', aliases: ['zaum', 'za-um-studio', 'zameen-studios'] },
  { canonical: 'fromsoftware', aliases: ['from-software'] },
  { canonical: 'science-fiction', aliases: ['sci-fi'] },
  { canonical: 'exploration', aliases: ['space-exploration'] },
  { canonical: 'exploration-reward', aliases: ['exploration-rewards'] },
];

// Build entity remap: alias -> canonical
const entityRemap = new Map<string, string>();
for (const group of filteredSynonyms) {
  for (const alias of group.aliases) {
    entityRemap.set(alias, group.canonical);
  }
}
// Apply hardcoded synonyms (override LLM if conflicting)
for (const group of hardcodedSynonyms) {
  // If the LLM remapped our canonical to something else, undo that
  entityRemap.delete(group.canonical);
  for (const alias of group.aliases) {
    entityRemap.set(alias, group.canonical);
  }
}
console.log(
  `    Final: ${filteredSynonyms.length + hardcodedSynonyms.length} synonym groups, ${entityRemap.size} aliases remapped`,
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
  // Group by type combination so entities with the same conflict are resolved together
  const mtTypeGroups = new Map<string, typeof multiTyped>();
  for (const entry of multiTyped) {
    const key = [...entry.types].sort().join('+');
    const group = mtTypeGroups.get(key) ?? [];
    group.push(entry);
    mtTypeGroups.set(key, group);
  }

  // Pack type groups into batches, splitting oversized groups
  const mtBatchSize = 300;
  const mtBatches: Array<typeof multiTyped> = [];
  let mtCurrentBatch: typeof multiTyped = [];
  for (const group of mtTypeGroups.values()) {
    // Split large groups into chunks
    for (let g = 0; g < group.length; g += mtBatchSize) {
      const chunk = group.slice(g, g + mtBatchSize);
      if (mtCurrentBatch.length + chunk.length > mtBatchSize && mtCurrentBatch.length > 0) {
        mtBatches.push(mtCurrentBatch);
        mtCurrentBatch = [];
      }
      mtCurrentBatch.push(...chunk);
    }
  }
  if (mtCurrentBatch.length > 0) mtBatches.push(mtCurrentBatch);

  console.log(
    `    ${multiTyped.length} entities → ${mtTypeGroups.size} type groups → ${mtBatches.length} batches`,
  );

  const mtPromptText = `These entities in a gaming knowledge graph were assigned multiple types. For each, pick the single most appropriate type from the listed options.`;

  const mtQueue = new PQueue({ concurrency: 6 });
  for (let i = 0; i < mtBatches.length; i++) {
    const batchIdx = i;
    mtQueue.add(async () => {
      const batch = mtBatches[batchIdx]!;
      console.log(
        `    Batch ${batchIdx + 1}/${mtBatches.length} (${batch.length} entities)...`,
      );

      const mtInput = batch
        .map(
          (e) =>
            `${e.entity} (labels: ${e.labels}) → types: ${e.types.join(', ')}`,
        )
        .join('\n');

      const mtPrompt = `${mtPromptText}

${mtInput}

Return a JSON object with a "resolutions" array where each entry has "entity" (the entity ID) and "canonicalType" (the single best type).`;

      const mtResult = await cachedGenerate(
        `multi-type-batch-${batchIdx + 1}`,
        mtPrompt,
        () =>
          generateObject({
            schema: multiTypeSchema,
            messages: [{ role: 'user', content: mtPrompt }],
          }),
      );

      for (const r of mtResult.resolutions) {
        multiTypeRemap.set(r.entity, r.canonicalType);
      }
    });
  }
  await mtQueue.onIdle();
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

  // Skip self-referencing triples (e.g. sub-type-of self)
  if (obj.termType === 'NamedNode' && subj.value === obj.value) continue;

  outStore.addQuad(df.quad(subj, pred, obj));
}

// ── Remove inverted triples (e.g. "developer developed-by game") ──
console.log('  Removing inverted triples...');

// Build a type lookup from the outStore for entity type checking
const entityTypeMap = new Map<string, string>();
for (const q of outStore.match(null, df.namedNode(URN.rdfType))) {
  if (q.object.value.startsWith('urn:type:')) {
    entityTypeMap.set(q.subject.value, q.object.value.replace('urn:type:', ''));
  }
}

// Types that are "creators" (developers, studios, etc.) — they should be subjects of developed-by, not objects
const creatorTypes = new Set(['developer', 'organization', 'company', 'publisher', 'studio']);
// Types that are "products" (games, DLC, etc.) — they should be objects of developed-by, not subjects
const productTypes = new Set(['game', 'game-series', 'game-expansion', 'dlc']);

const invertedPredicates = new Set([
  URN.prop('developed-by'),
  URN.prop('published-by'),
  URN.prop('created-by'),
]);
const quadsToRemove: N3.Quad[] = [];
for (const quad of outStore) {
  if (!invertedPredicates.has(quad.predicate.value)) continue;
  if (quad.object.termType !== 'NamedNode') continue;

  const subjType = entityTypeMap.get(quad.subject.value);
  const objType = entityTypeMap.get(quad.object.value);
  const objIsGame = quad.object.value.startsWith('urn:game:');

  // Creator developed-by product/game → inverted (should be product developed-by creator)
  if (subjType && creatorTypes.has(subjType)) {
    quadsToRemove.push(quad as N3.Quad);
  }
  // Non-game-entity developed-by game → inverted
  else if (!quad.subject.value.startsWith('urn:game:') && objIsGame) {
    quadsToRemove.push(quad as N3.Quad);
  }
  // Anything developed-by a product → inverted (products don't develop things)
  else if (objType && productTypes.has(objType) && !objIsGame) {
    quadsToRemove.push(quad as N3.Quad);
  }
}
for (const q of quadsToRemove) {
  outStore.removeQuad(q);
}
console.log(`  Removed ${quadsToRemove.length} inverted triples`);

// ── Normalize labels: Title Case, deduplicate ──
console.log('  Normalizing labels...');
// Words that should stay uppercase
const ACRONYMS = new Set([
  'DLC', 'NPC', 'RPG', 'VR', 'AR', 'UI', 'UX', 'AI', 'HP', 'MP', 'XP',
  'QOL', 'PC', 'PS', 'PS3', 'PS4', 'PS5', 'FPS', 'RNG', 'PVP', 'PVE',
  'MMO', 'MMORPG', 'CRPG', 'ARPG', 'JRPG', 'WRPG', 'FSR', 'DLSS',
  'HDD', 'SSD', 'GPU', 'CPU', 'RAM', 'HDR', 'RTX', 'AAA', 'OST',
  'BGM', 'QTE', 'AOE', 'DPS', 'GTA', 'GOG', 'EA', 'ID', '2D', '3D',
]);
// Words with special casing
const SPECIAL_CASE: Record<string, string> = {
  steamvr: 'SteamVR', fromsoftware: 'FromSoftware', fromsoft: 'FromSoft',
  playstation: 'PlayStation', xbox: 'Xbox', directx: 'DirectX',
  openworld: 'OpenWorld', gameplay: 'Gameplay', roguelike: 'Roguelike',
  roguelite: 'Roguelite', soulslike: 'Soulslike', soulsborne: 'Soulsborne',
  metroidvania: 'Metroidvania', minecraft: 'Minecraft',
};

const toTitleCase = (s: string): string =>
  s.replace(/\w\S*/g, (txt) => {
    const upper = txt.toUpperCase();
    if (ACRONYMS.has(upper)) return upper;
    const lower = txt.toLowerCase();
    if (SPECIAL_CASE[lower]) return SPECIAL_CASE[lower];
    return txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase();
  });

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
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

for (const [subj, labels] of labelsBySubject) {
  const normalized = new Set<string>();
  for (const label of labels) {
    normalized.add(toTitleCase(label));
  }
  // Pick the label whose slug best matches the entity ID, then shortest
  const entityId = subj.replace(/^urn:obj:/, '');
  const sorted = [...normalized].sort((a, b) => {
    const aMatch = slugify(a) === entityId ? 0 : 1;
    const bMatch = slugify(b) === entityId ? 0 : 1;
    if (aMatch !== bMatch) return aMatch - bMatch;
    return a.length - b.length;
  });
  const unique = sorted.slice(0, 1);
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
