// Entity type → color map
export const typeColors: Record<string, string> = {
  "game-mechanic": "#6366f1", // indigo
  genre: "#f59e0b", // amber
  game: "#ef4444", // red
  setting: "#10b981", // emerald
  character: "#ec4899", // pink
  theme: "#8b5cf6", // violet
  developer: "#06b6d4", // cyan
  platform: "#78716c", // stone
  update: "#84cc16", // lime
  default: "#94a3b8", // slate
};

// Predicate → color map for graph links
export const predicateColors: Record<string, string> = {
  "praised-for": "#22c55e",
  "criticized-for": "#ef4444",
  enables: "#3b82f6",
  requires: "#f97316",
  "commonly-paired-with": "#a855f7",
  "contrasts-with": "#f43f5e",
  "enhanced-by": "#14b8a6",
  "compared-to": "#eab308",
  "sub-type-of": "#64748b",
  "has-genre": "#f59e0b",
  "has-gameplay-mechanic": "#6366f1",
  "has-feature": "#0ea5e9",
  "has-setting": "#10b981",
  default: "#475569",
};

// Game slug → display name (from processing/config.ts)
export const gameNames: Record<string, string> = {
  rimworld: "RimWorld",
  "dwarf-fortress": "Dwarf Fortress",
  "no-man-s-sky": "No Man's Sky",
  "cyberpunk-2077": "Cyberpunk 2077",
  hades: "Hades",
  "disco-elysium": "Disco Elysium",
  "baldur-s-gate-3": "Baldur's Gate 3",
  terraria: "Terraria",
  "the-witcher-3-wild-hunt": "The Witcher 3: Wild Hunt",
  "elden-ring": "Elden Ring",
  "kunitsu-gami": "Kunitsu-Gami",
  snacko: "Snacko",
  "doll-nest": "Doll Nest",
};

// SPARQL prefix header
export const SPARQL_PREFIXES = `PREFIX game: <urn:game:>
PREFIX review: <urn:review:>
PREFIX prop: <urn:prop:>
PREFIX type: <urn:type:>
PREFIX obj: <urn:obj:>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
`;

// Metadata predicates to skip in graph visualization
export const SKIP_PREDICATES = new Set([
  "urn:prop:source",
  "urn:prop:description",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
  "http://www.w3.org/2000/01/rdf-schema#label",
]);

// Example SPARQL queries
export const exampleQueries = [
  {
    name: "All games and their genres",
    query: `SELECT ?game ?genre ?genreLabel WHERE {
  ?game prop:has-genre ?genre .
  ?genre rdfs:label ?genreLabel .
  FILTER(STRSTARTS(STR(?game), "urn:game:"))
}`,
  },
  {
    name: "What is Hades praised for?",
    query: `SELECT ?quality ?label WHERE {
  game:hades prop:praised-for ?quality .
  ?quality rdfs:label ?label .
}`,
  },
  {
    name: "Mechanics shared between Elden Ring and Baldur's Gate 3",
    query: `SELECT ?label WHERE {
  game:elden-ring prop:has-gameplay-mechanic ?m .
  game:baldur-s-gate-3 prop:has-gameplay-mechanic ?m .
  ?m rdfs:label ?label .
}`,
  },
  {
    name: "Chains of requirements: what do mechanics depend on?",
    query: `SELECT ?mechanicLabel ?requiresLabel ?deepRequiresLabel WHERE {
  ?mechanic prop:requires ?requires .
  ?requires prop:requires ?deepRequires .
  ?mechanic rdfs:label ?mechanicLabel .
  ?requires rdfs:label ?requiresLabel .
  ?deepRequires rdfs:label ?deepRequiresLabel .
}`,
  },
  {
    name: "Games that share mechanics with No Man's Sky",
    query: `SELECT DISTINCT ?mechanicLabel ?otherGame WHERE {
  game:no-man-s-sky prop:has-gameplay-mechanic ?mechanic .
  ?otherGame prop:has-gameplay-mechanic ?mechanic .
  FILTER(?otherGame != game:no-man-s-sky)
  ?mechanic rdfs:label ?mechanicLabel .
}`,
  },
  {
    name: "Full dependency ecosystem: mechanics and their requirements",
    query: `SELECT ?game ?mechLabel ?dep1Label ?dep2Label WHERE {
  ?game prop:has-gameplay-mechanic ?mech .
  ?mech prop:requires ?dep1 .
  ?dep1 prop:requires ?dep2 .
  ?mech rdfs:label ?mechLabel .
  ?dep1 rdfs:label ?dep1Label .
  ?dep2 rdfs:label ?dep2Label .
}`,
  },
];
