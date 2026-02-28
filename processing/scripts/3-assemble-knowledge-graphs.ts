import N3 from 'n3';
import { games } from '../config.ts';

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
const kgDir = `${import.meta.dirname}/../../data/kg`;
await Bun.$`mkdir -p ${kgDir}`;

for (const game of games) {
  console.log(`\nAssembling ${game.name} (${game.appId})...`);

  const gameDir = `${triplesDir}/${game.appId}`;

  const store = new N3.Store();
  const glob = new Bun.Glob('*.n3');
  let fileCount = 0;
  let parseErrors = 0;

  for await (const file of glob.scan(gameDir)) {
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
