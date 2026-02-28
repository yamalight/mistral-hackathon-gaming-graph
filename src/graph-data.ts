import { Parser, Store, type Quad } from "n3";
import { gameNames, SKIP_PREDICATES } from "./constants";

export interface GraphNode {
  id: string;
  label: string;
  type: string;
  descriptions: string[];
  connectionCount: number;
}

export interface GraphLink {
  source: string;
  target: string;
  predicate: string;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

const GAME_PREFIX = "urn:game:";
const TYPE_PREFIX = "urn:type:";
const OBJ_PREFIX = "urn:obj:";
const PROP_PREFIX = "urn:prop:";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
const PROP_DESCRIPTION = "urn:prop:description";

let cachedStore: Store | null = null;
let nodeIndex: Map<string, GraphNode> | null = null;

export async function loadStore(): Promise<Store> {
  if (cachedStore) return cachedStore;

  const t0 = performance.now();
  const res = await fetch("/data/enriched.ttl");
  const ttl = await res.text();
  const t1 = performance.now();
  console.log(`TTL fetched in ${(t1 - t0).toFixed(0)}ms (${(ttl.length / 1024).toFixed(0)}KB)`);

  const store = new Store();
  const parser = new Parser();
  const quads = parser.parse(ttl);
  store.addQuads(quads);
  const t2 = performance.now();
  console.log(`TTL parsed in ${(t2 - t1).toFixed(0)}ms (${store.size} quads)`);

  cachedStore = store;
  buildNodeIndex(store);
  return store;
}

function buildNodeIndex(store: Store) {
  const nodes = new Map<string, GraphNode>();

  // Add game nodes (subjects with game: prefix)
  for (const slug of Object.keys(gameNames)) {
    const id = GAME_PREFIX + slug;
    nodes.set(id, {
      id,
      label: gameNames[slug] ?? slug,
      type: "game",
      descriptions: [],
      connectionCount: 0,
    });
  }

  // Add typed nodes from rdf:type quads
  for (const quad of store.getQuads(null, RDF_TYPE, null, null)) {
    const id = quad.subject.value;
    if (nodes.has(id)) continue;
    const typeVal = quad.object.value.replace(TYPE_PREFIX, "") || "unknown";
    nodes.set(id, {
      id,
      label: id.replace(OBJ_PREFIX, "").replace(/-/g, " "),
      type: typeVal,
      descriptions: [],
      connectionCount: 0,
    });
  }

  // Fill labels from rdfs:label
  for (const quad of store.getQuads(null, RDFS_LABEL, null, null)) {
    const node = nodes.get(quad.subject.value);
    if (node) node.label = quad.object.value;
  }

  // Fill descriptions from prop:description
  for (const quad of store.getQuads(null, PROP_DESCRIPTION, null, null)) {
    const node = nodes.get(quad.subject.value);
    if (node) node.descriptions.push(quad.object.value);
  }

  // Ensure all referenced named nodes exist (even without rdf:type)
  for (const quad of store.getQuads(null, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    for (const term of [quad.subject, quad.object]) {
      if (term.termType !== "NamedNode") continue;
      if (!nodes.has(term.value)) {
        nodes.set(term.value, {
          id: term.value,
          label: term.value.replace(OBJ_PREFIX, "").replace(GAME_PREFIX, "").replace(/-/g, " "),
          type: "unknown",
          descriptions: [],
          connectionCount: 0,
        });
      }
    }
  }

  // Count connections
  for (const quad of store.getQuads(null, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    const s = nodes.get(quad.subject.value);
    const o = nodes.get(quad.object.value);
    if (s) s.connectionCount++;
    if (o) o.connectionCount++;
  }

  nodeIndex = nodes;
}

function getNodes(): Map<string, GraphNode> {
  if (!nodeIndex) throw new Error("Store not loaded");
  return nodeIndex;
}

function getStore(): Store {
  if (!cachedStore) throw new Error("Store not loaded");
  return cachedStore;
}

export function getGameList(): GraphNode[] {
  const nodes = getNodes();
  return Object.keys(gameNames)
    .map((slug) => nodes.get(GAME_PREFIX + slug)!)
    .filter(Boolean);
}

export function getFullGraph(): GraphData {
  const store = getStore();
  const nodes = getNodes();
  const gameIds = new Set(Object.keys(gameNames).map((s) => GAME_PREFIX + s));

  // Count how many distinct games each node connects to
  const gameConnections = new Map<string, Set<string>>();
  for (const gameId of gameIds) {
    for (const quad of store.getQuads(gameId, null, null, null)) {
      if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
      if (quad.object.termType !== "NamedNode") continue;
      const targetId = quad.object.value;
      if (!gameConnections.has(targetId)) gameConnections.set(targetId, new Set());
      gameConnections.get(targetId)!.add(gameId);
    }
  }

  // Keep primary game nodes + non-game nodes connected to 2+ games
  const keepNodes = new Set<string>(gameIds);
  for (const [nodeId, games] of gameConnections) {
    if (games.size < 2) continue;
    const node = nodes.get(nodeId);
    if (node?.type === "game" && !gameIds.has(nodeId)) continue;
    keepNodes.add(nodeId);
  }

  const graphNodes = new Map<string, GraphNode>();
  for (const id of keepNodes) {
    const node = nodes.get(id);
    if (node) graphNodes.set(id, node);
  }

  // Collect links between kept nodes
  const links: GraphLink[] = [];
  const linkSet = new Set<string>();
  for (const gameId of gameIds) {
    for (const quad of store.getQuads(gameId, null, null, null)) {
      if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
      if (quad.object.termType !== "NamedNode") continue;
      if (!keepNodes.has(quad.object.value)) continue;
      const key = `${gameId}->${quad.object.value}:${quad.predicate.value}`;
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({
          source: gameId,
          target: quad.object.value,
          predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
        });
      }
    }
  }

  // Links between non-game kept nodes
  for (const nid of keepNodes) {
    if (gameIds.has(nid)) continue;
    for (const quad of store.getQuads(nid, null, null, null)) {
      if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
      if (quad.object.termType !== "NamedNode") continue;
      if (!keepNodes.has(quad.object.value)) continue;
      const key = `${nid}->${quad.object.value}:${quad.predicate.value}`;
      if (!linkSet.has(key)) {
        linkSet.add(key);
        links.push({
          source: nid,
          target: quad.object.value,
          predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
        });
      }
    }
  }

  return { nodes: Array.from(graphNodes.values()), links };
}

export function getGameGraph(gameId: string): GraphData {
  const store = getStore();
  const nodes = getNodes();
  const graphNodes = new Map<string, GraphNode>();
  const links: GraphLink[] = [];

  // Add the game node
  const gameNode = nodes.get(gameId);
  if (gameNode) graphNodes.set(gameId, gameNode);

  // All quads where game is subject
  for (const quad of store.getQuads(gameId, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    const targetNode = nodes.get(quad.object.value);
    if (targetNode) {
      graphNodes.set(quad.object.value, targetNode);
      links.push({
        source: gameId,
        target: quad.object.value,
        predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
      });
    }
  }

  // All quads where game is object
  for (const quad of store.getQuads(null, null, gameId, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    const sourceNode = nodes.get(quad.subject.value);
    if (sourceNode) {
      graphNodes.set(quad.subject.value, sourceNode);
      links.push({
        source: quad.subject.value,
        target: gameId,
        predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
      });
    }
  }

  // Add links between connected nodes (not through game)
  const nodeSet = new Set(graphNodes.keys());
  for (const nid of nodeSet) {
    if (nid === gameId) continue;
    for (const quad of store.getQuads(nid, null, null, null)) {
      if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
      if (quad.object.termType !== "NamedNode") continue;
      if (nodeSet.has(quad.object.value) && quad.object.value !== gameId) {
        links.push({
          source: nid,
          target: quad.object.value,
          predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
        });
      }
    }
  }

  return { nodes: Array.from(graphNodes.values()), links };
}

export function getNodeGraph(nodeId: string): GraphData {
  const store = getStore();
  const nodes = getNodes();
  const graphNodes = new Map<string, GraphNode>();
  const links: GraphLink[] = [];

  const centerNode = nodes.get(nodeId);
  if (centerNode) graphNodes.set(nodeId, centerNode);

  // Outgoing
  for (const quad of store.getQuads(nodeId, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    const targetNode = nodes.get(quad.object.value);
    if (targetNode) {
      graphNodes.set(quad.object.value, targetNode);
      links.push({
        source: nodeId,
        target: quad.object.value,
        predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
      });
    }
  }

  // Incoming
  for (const quad of store.getQuads(null, null, nodeId, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    const sourceNode = nodes.get(quad.subject.value);
    if (sourceNode) {
      graphNodes.set(quad.subject.value, sourceNode);
      links.push({
        source: quad.subject.value,
        target: nodeId,
        predicate: quad.predicate.value.replace(PROP_PREFIX, ""),
      });
    }
  }

  return { nodes: Array.from(graphNodes.values()), links };
}

export interface NodeDetail {
  node: GraphNode;
  connections: { predicate: string; direction: "out" | "in"; targets: GraphNode[] }[];
}

export function getNodeDetail(nodeId: string): NodeDetail | null {
  const store = getStore();
  const nodes = getNodes();
  const node = nodes.get(nodeId);
  if (!node) return null;

  const connMap = new Map<string, { direction: "out" | "in"; targets: GraphNode[] }>();

  // Outgoing
  for (const quad of store.getQuads(nodeId, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    const pred = quad.predicate.value.replace(PROP_PREFIX, "");
    const key = `out:${pred}`;
    if (!connMap.has(key)) connMap.set(key, { direction: "out", targets: [] });
    const target = nodes.get(quad.object.value);
    if (target) connMap.get(key)!.targets.push(target);
  }

  // Incoming
  for (const quad of store.getQuads(null, null, nodeId, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    const pred = quad.predicate.value.replace(PROP_PREFIX, "");
    const key = `in:${pred}`;
    if (!connMap.has(key)) connMap.set(key, { direction: "in", targets: [] });
    const source = nodes.get(quad.subject.value);
    if (source) connMap.get(key)!.targets.push(source);
  }

  const connections = Array.from(connMap.entries()).map(([key, val]) => ({
    predicate: key.split(":").slice(1).join(":"),
    direction: val.direction,
    targets: val.targets,
  }));

  return { node, connections };
}

export function searchNodes(query: string, type?: string): GraphNode[] {
  const nodes = getNodes();
  const q = query.toLowerCase();
  const results: GraphNode[] = [];
  for (const node of nodes.values()) {
    if (type && node.type !== type) continue;
    if (node.label.toLowerCase().includes(q)) {
      results.push(node);
    }
  }
  return results.sort((a, b) => b.connectionCount - a.connectionCount).slice(0, 50);
}

export function getStats(): { typeCounts: [string, number][]; predicateCounts: [string, number][] } {
  const nodes = getNodes();
  const store = getStore();

  const typeCounts = new Map<string, number>();
  for (const node of nodes.values()) {
    typeCounts.set(node.type, (typeCounts.get(node.type) || 0) + 1);
  }

  const predicateCounts = new Map<string, number>();
  for (const quad of store.getQuads(null, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    const pred = quad.predicate.value.replace(PROP_PREFIX, "");
    predicateCounts.set(pred, (predicateCounts.get(pred) || 0) + 1);
  }

  return {
    typeCounts: [...typeCounts.entries()].sort((a, b) => b[1] - a[1]),
    predicateCounts: [...predicateCounts.entries()].sort((a, b) => b[1] - a[1]),
  };
}

export function getGameConnectedNodes(gameId: string): Set<string> {
  const store = getStore();
  const result = new Set<string>();
  for (const quad of store.getQuads(gameId, null, null, null)) {
    if (SKIP_PREDICATES.has(quad.predicate.value)) continue;
    if (quad.object.termType !== "NamedNode") continue;
    result.add(quad.object.value);
  }
  return result;
}

export { cachedStore as store };
