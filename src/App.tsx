import "./index.css";
import { useState, useEffect, useCallback, useMemo } from "react";
import { loadStore, getFullGraph, getGameConnectedNodes, type GraphData } from "./graph-data";
import { gameNames } from "./constants";
import { GraphView } from "./GraphView";
import { QueryView } from "./QueryView";
import { DetailPanel } from "./DetailPanel";
import { GameBrowser } from "./GameBrowser";

type Tab = "graph" | "games" | "sparql";

export function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("graph");

  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const emptySet = useMemo(() => new Set<string>(), []);
  const [compareA, setCompareA] = useState("");
  const [compareB, setCompareB] = useState("");

  const gameSlugs = useMemo(() => Object.keys(gameNames), []);

  const GAME_PREFIX = "urn:game:";

  const activeGameIds = useMemo(() => {
    const ids = new Set<string>();
    if (compareA) ids.add(GAME_PREFIX + compareA);
    if (compareB) ids.add(GAME_PREFIX + compareB);
    if (selectedNode && selectedNode.startsWith(GAME_PREFIX)) ids.add(selectedNode);
    return ids;
  }, [compareA, compareB, selectedNode]);

  const similarity = useMemo(() => {
    if (!compareA || !compareB || compareA === compareB) return null;
    const nodesA = getGameConnectedNodes(GAME_PREFIX + compareA);
    const nodesB = getGameConnectedNodes(GAME_PREFIX + compareB);
    let shared = 0;
    for (const id of nodesA) {
      if (nodesB.has(id)) shared++;
    }
    const union = new Set([...nodesA, ...nodesB]).size;
    const jaccard = union > 0 ? shared / union : 0;
    // Map 0-10% Jaccard to 0-100% display scale
    const scaled = Math.min(1, jaccard / 0.1);
    return { shared, totalA: nodesA.size, totalB: nodesB.size, score: scaled };
  }, [compareA, compareB]);

  const highlightedNodes = useMemo(() => {
    if (activeGameIds.size < 2) return undefined;
    const perGame: Set<string>[] = [];
    for (const gid of activeGameIds) {
      perGame.push(getGameConnectedNodes(gid));
    }
    const common = new Set<string>();
    const first = perGame[0]!;
    for (const id of first) {
      if (perGame.every((s) => s.has(id))) common.add(id);
    }
    return common.size > 0 ? common : undefined;
  }, [activeGameIds]);

  const hiddenNodes = useMemo(() => {
    if (activeGameIds.size === 0 || !graphData) return undefined;
    // Collect non-game nodes connected to active games
    const connectedNodes = new Set<string>();
    for (const gid of activeGameIds) {
      for (const id of getGameConnectedNodes(gid)) {
        connectedNodes.add(id);
      }
    }
    // Visible = active games + their connected nodes
    const visible = new Set<string>(activeGameIds);
    for (const id of connectedNodes) visible.add(id);
    // Also show other games that link to visible non-game nodes in the graph
    const graphNodeIds = new Set(graphData.nodes.map((n) => n.id));
    const visibleNonGame = new Set<string>();
    for (const id of connectedNodes) {
      if (graphNodeIds.has(id)) visibleNonGame.add(id);
    }
    for (const node of graphData.nodes) {
      if (node.type !== "game" || visible.has(node.id)) continue;
      // Check if this game links to any of the visible non-game nodes
      const gameNodes = getGameConnectedNodes(node.id);
      for (const id of gameNodes) {
        if (visibleNonGame.has(id)) {
          visible.add(node.id);
          break;
        }
      }
    }
    const hidden = new Set<string>();
    for (const node of graphData.nodes) {
      if (visible.has(node.id)) continue;
      hidden.add(node.id);
    }
    return hidden.size > 0 ? hidden : undefined;
  }, [activeGameIds, graphData]);

  useEffect(() => {
    loadStore()
      .then(() => {
        setGraphData(getFullGraph());
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, []);

  const handleSelectNode = useCallback((nodeId: string | null) => {
    setSelectedNode(nodeId);
  }, []);

  if (loading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0f1117]">
        <div className="text-center">
          <div className="mb-4 h-10 w-10 mx-auto animate-spin rounded-full border-4 border-indigo-500 border-t-transparent" />
          <p className="text-slate-400">Loading knowledge graph...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0f1117]">
        <div className="text-center text-red-400">
          <p className="text-xl mb-2">Failed to load graph</p>
          <p className="text-sm">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#0f1117]">
      <header className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <h1 className="text-lg font-semibold text-slate-200">Gaming Knowledge Graph Explorer</h1>
        <div className="flex gap-1">
          <button
            onClick={() => setTab("graph")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "graph" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            Graph Explorer
          </button>
          <button
            onClick={() => setTab("games")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "games" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            Game Browser
          </button>
          <button
            onClick={() => setTab("sparql")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "sparql" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            SPARQL Query
          </button>
        </div>
      </header>

      {tab === "graph" && (
        <div className="relative flex flex-1 flex-col overflow-hidden">
          {/* Game comparison bar */}
          <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Compare</span>
            <select
              value={compareA}
              onChange={(e) => setCompareA(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">Select game...</option>
              {gameSlugs.map((slug) => (
                <option key={slug} value={slug}>{gameNames[slug]}</option>
              ))}
            </select>
            <span className="text-xs text-slate-600">vs</span>
            <select
              value={compareB}
              onChange={(e) => setCompareB(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">Select game...</option>
              {gameSlugs.map((slug) => (
                <option key={slug} value={slug}>{gameNames[slug]}</option>
              ))}
            </select>
            {highlightedNodes && (
              <span className="text-xs text-amber-400">{highlightedNodes.size} common nodes</span>
            )}
            {(compareA || compareB) && (
              <button
                onClick={() => { setCompareA(""); setCompareB(""); }}
                className="text-xs text-slate-500 hover:text-slate-300"
              >
                Clear
              </button>
            )}
          </div>
          <div className="relative flex flex-1 overflow-hidden">
            <div className="flex-1">
              {graphData && (
                <GraphView
                  graphData={graphData}
                  hiddenTypes={emptySet}
                  selectedNode={selectedNode}
                  onSelectNode={handleSelectNode}
                  highlightedNodes={highlightedNodes}
                  hiddenNodes={hiddenNodes}
                />
              )}
            </div>
            {selectedNode && (
              <DetailPanel nodeId={selectedNode} onClose={() => setSelectedNode(null)} onExplore={handleSelectNode} onSelectNode={handleSelectNode} />
            )}
            {similarity && (
              <div className="absolute bottom-4 right-4 rounded-lg border border-slate-700 bg-slate-900/95 p-4 shadow-xl backdrop-blur-sm">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">Similarity</h4>
                <div className="text-3xl font-bold text-amber-400 mb-2">
                  {Math.round(similarity.score * 100)}%
                </div>
                <div className="text-xs text-slate-400 space-y-1">
                  <p>{similarity.shared} shared objects</p>
                  <p>{gameNames[compareA]} — {similarity.totalA} objects</p>
                  <p>{gameNames[compareB]} — {similarity.totalB} objects</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {tab === "games" && <GameBrowser />}
      {tab === "sparql" && <QueryView />}
    </div>
  );
}

export default App;
