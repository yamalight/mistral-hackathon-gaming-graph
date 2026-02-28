import "./index.css";
import { useState, useEffect, useCallback, useMemo } from "react";
import { loadStore, getFullGraph, type GraphData } from "./graph-data";
import { GraphView } from "./GraphView";
import { QueryView } from "./QueryView";
import { DetailPanel } from "./DetailPanel";

type Tab = "graph" | "sparql";

export function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("graph");

  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const emptySet = useMemo(() => new Set<string>(), []);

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
            onClick={() => setTab("sparql")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "sparql" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            SPARQL Query
          </button>
        </div>
      </header>

      {tab === "graph" ? (
        <div className="relative flex flex-1 overflow-hidden">
          <div className="flex-1">
            {graphData && (
              <GraphView
                graphData={graphData}
                hiddenTypes={emptySet}
                selectedNode={selectedNode}
                onSelectNode={handleSelectNode}
              />
            )}
          </div>
          {selectedNode && (
            <DetailPanel nodeId={selectedNode} onClose={() => setSelectedNode(null)} onExplore={handleSelectNode} onSelectNode={handleSelectNode} />
          )}
        </div>
      ) : (
        <QueryView />
      )}
    </div>
  );
}

export default App;
