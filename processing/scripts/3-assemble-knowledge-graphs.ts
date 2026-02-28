import N3 from 'n3';
import { games } from '../config.ts';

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

const triplesDir = `${import.meta.dirname}/../../data/triples`;
const reviewsDir = `${import.meta.dirname}/../../data/reviews`;
const kgDir = `${import.meta.dirname}/../../data/kg`;
await Bun.$`mkdir -p ${kgDir}`;

for (const game of games) {
  console.log(`\nAssembling ${game.name} (${game.appId})...`);

  const gameDir = `${triplesDir}/${game.appId}`;

  // build set of allowed filenames from top-50 cleaned reviews
  const reviewsFile = Bun.file(`${reviewsDir}/${game.appId}.json`);
  const allowedFiles = new Set<string>(['info.n3']);
  if (await reviewsFile.exists()) {
    const reviews = (await reviewsFile.json()) as Array<{
      recommendationid: string;
      review: string;
    }>;
    const cleaned = cleanReviews(reviews);
    for (const r of cleaned) {
      allowedFiles.add(`review-${r.recommendationid}.n3`);
    }
  }

  const store = new N3.Store();
  const glob = new Bun.Glob('*.n3');
  let fileCount = 0;
  let parseErrors = 0;

  for await (const file of glob.scan(gameDir)) {
    if (!allowedFiles.has(file)) continue;
    const content = await Bun.file(`${gameDir}/${file}`).text();
    const toParse = `${N3_PREFIXES}\n${content}`;

    try {
      const parser = new N3.Parser();
      const quads = parser.parse(toParse);
      for (const quad of quads) {
        store.addQuad(quad);
      }
      fileCount++;
    } catch (err) {
      parseErrors++;
      console.error(`  Parse error in ${file}: ${err}`);
    }
  }

  console.log(
    `  Parsed ${fileCount} files, ${parseErrors} errors, ${store.size} unique quads`,
  );

  if (store.size === 0) {
    console.log('  No quads found, skipping');
    continue;
  }

  // write deduplicated graph as TTL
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

  const outPath = `${kgDir}/${game.appId}.ttl`;
  await Bun.write(outPath, ttl);
  console.log(`  Saved ${outPath} (${store.size} quads)`);
}

console.log('\nDone!');
