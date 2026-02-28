import PQueue from 'p-queue';
import type { SteamReview } from 'processing/types';
import { games } from '../config.ts';
import { generateText } from '../llm/index.ts';

const stripHtml = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

const getLongestDescription = (info: Record<string, unknown>): string => {
  const candidates = [
    info.detailed_description,
    info.about_the_game,
    info.short_description,
  ].filter((d): d is string => typeof d === 'string');
  const longest = candidates.sort((a, b) => b.length - a.length)[0];
  return longest ? stripHtml(longest) : '';
};

const MIN_REVIEW_LENGTH = 100;

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

const splitSentences = (text: string): string[] =>
  [...segmenter.segment(text)].map((s) => s.segment.trim().toLowerCase());

const isRepetitive = (text: string): boolean => {
  const sentences = splitSentences(text);
  if (sentences.length < 3) return false;
  const counts = new Map<string, number>();
  for (const s of sentences) {
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const maxCount = Math.max(...counts.values());
  return maxCount / sentences.length > 0.5;
};

const cleanReviews = (
  reviews: Array<{ recommendationid: string; review: string }>,
) => {
  return reviews
    .filter((r) => r.review.length >= MIN_REVIEW_LENGTH)
    .filter((r) => !isRepetitive(r.review))
    .sort((a, b) => b.review.length - a.review.length)
    .slice(0, 50);
};

const gameSlug = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

const buildSystemPrompt = (gameName: string, sourceUri: string) => {
  const slug = gameSlug(gameName);
  return `You are a knowledge graph extraction system. Output ONLY valid N3 (Notation3) triples. No prefix declarations, no markdown, no explanations, no code fences.

Rules:
- Subject is always: game:${slug}
- Predicate uses prop: prefix (e.g. prop:has-genre, prop:developed-by, prop:features, prop:has-gameplay-mechanic, prop:set-in, prop:compared-to, prop:praised-for, prop:criticized-for)
- Object must be a named node with obj: prefix (e.g. obj:rpg, obj:ludeon-studios, obj:base-building)
- Each object node must be fully defined with its own triples:
  - rdf:type with a type: prefixed class (e.g. type:genre, type:developer, type:mechanic, type:setting, type:quality, type:feature)
  - rdfs:label for human-readable name
  - prop:description for brief explanation of the claim
  - prop:source linking to: ${sourceUri}
- Use lowercase-kebab-case for local names
- Extract as many meaningful triples as possible
- Focus on factual, specific claims rather than vague opinions

Example output format:
obj:rpg rdf:type type:genre ; rdfs:label "RPG" ; prop:description "The game is a role-playing game" ; prop:source ${sourceUri} .
game:${slug} prop:has-genre obj:rpg .`;
};

const extractFromText = async (
  gameName: string,
  sourceUri: string,
  text: string,
) => {
  const result = await generateText({
    messages: [
      {
        role: 'system',
        content: buildSystemPrompt(gameName, sourceUri),
      },
      {
        role: 'user',
        content: `Extract knowledge graph triples about "${gameName}" from the following text:\n\n${text}`,
      },
    ],
  });
  return result.text;
};

const N3_PREFIXES = `@prefix game: <urn:game:> .
@prefix review: <urn:review:> .
@prefix prop: <urn:prop:> .
@prefix type: <urn:type:> .
@prefix obj: <urn:obj:> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
`;

const triplesDir = `${import.meta.dirname}/../../data/triples`;
const infoDir = `${import.meta.dirname}/../../data/info`;
const reviewsDir = `${import.meta.dirname}/../../data/reviews`;
await Bun.$`mkdir -p ${triplesDir}`;

for (const game of games) {
  console.log(`\nProcessing ${game.name} (${game.appId})...`);

  const infoFile = Bun.file(`${infoDir}/${game.appId}.json`);
  const reviewsFile = Bun.file(`${reviewsDir}/${game.appId}.json`);

  if (!(await infoFile.exists()) || !(await reviewsFile.exists())) {
    console.log(`Skipping ${game.name}: missing data files`);
    continue;
  }

  const info = (await infoFile.json()) as Record<string, unknown>;
  const reviews = (await reviewsFile.json()) as Array<{
    recommendationid: string;
    review: string;
  }>;

  const slug = gameSlug(game.name);
  const gameDir = `${triplesDir}/${game.appId}`;
  await Bun.$`mkdir -p ${gameDir}`;

  // extract from game description
  const description = getLongestDescription(info);
  if (description) {
    const infoPath = `${gameDir}/info.n3`;
    if (await Bun.file(infoPath).exists()) {
      console.log('Description triples already exist, skipping');
    } else {
      console.log(
        `Extracting from description (${description.length} chars)...`,
      );
      const n3 = await extractFromText(game.name, `game:${slug}`, description);
      await Bun.write(infoPath, n3);
      console.log(`Saved to ${infoPath}`);
    }
  }

  // extract from each review individually
  const cleaned = cleanReviews(reviews);
  console.log(
    `Reviews: ${reviews.length} total -> ${cleaned.length} after cleaning`,
  );

  const queue = new PQueue({ concurrency: 6 });
  for (let i = 0; i < cleaned.length; i++) {
    const r = cleaned[i] as SteamReview;
    const idx = i + 1;
    queue.add(async () => {
      const reviewPath = `${gameDir}/review-${r.recommendationid}.n3`;
      if (await Bun.file(reviewPath).exists()) {
        console.log(
          `Review ${idx}/${cleaned.length} (${r.recommendationid}) already exists, skipping`,
        );
        return;
      }
      console.log(
        `Extracting from review ${idx}/${cleaned.length} (${r.recommendationid})...`,
      );
      const n3 = await extractFromText(
        game.name,
        `review:${r.recommendationid}`,
        r.review,
      );
      await Bun.write(reviewPath, n3);
      console.log(`Saved to ${reviewPath}`);
    });
  }
  await queue.onIdle();

  // combine all parts into single file
  const partFiles = new Bun.Glob('*.n3');
  const parts: string[] = [];
  for await (const file of partFiles.scan(gameDir)) {
    const content = await Bun.file(`${gameDir}/${file}`).text();
    parts.push(content);
  }
  const combined = `${N3_PREFIXES}\n${parts.join('\n\n')}`;
  const tripleCount = combined
    .split('\n')
    .filter((l) => l.trim().endsWith('.')).length;
  console.log(`Total ~${tripleCount} triples for ${game.name}`);

  const triplesPath = `${triplesDir}/${game.appId}.n3`;
  await Bun.write(triplesPath, combined);
  console.log(`Saved combined triples to ${triplesPath}`);
}

console.log('\nDone!');
