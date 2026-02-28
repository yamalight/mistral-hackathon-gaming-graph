import { useState, useCallback, useRef, useEffect } from "react";
import type { GraphNode } from "./graph-data";
import { searchNodes } from "./graph-data";
import { typeColors } from "./constants";

interface TopBarProps {
  games: GraphNode[];
  onSelectNode: (nodeId: string) => void;
  onShowAll: () => void;
}

export function TopBar({ games, onSelectNode, onShowAll }: TopBarProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<GraphNode[]>([]);
  const [showResults, setShowResults] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (query.length < 2) {
      setSearchResults([]);
      setShowResults(false);
      return;
    }
    timerRef.current = setTimeout(() => {
      const results = searchNodes(query);
      setSearchResults(results);
      setShowResults(true);
    }, 200);
  }, []);

  const handleSelectResult = useCallback(
    (node: GraphNode) => {
      setShowResults(false);
      setSearchQuery("");
      onSelectNode(node.id);
    },
    [onSelectNode]
  );

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowResults(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-2 overflow-x-auto">
      {/* Show All + Game chips */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <button
          onClick={onShowAll}
          className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
        >
          All Games
        </button>
        {games.map((game) => (
          <button
            key={game.id}
            onClick={() => onSelectNode(game.id)}
            className="whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium bg-slate-800 text-slate-300 hover:bg-slate-700 transition-colors"
          >
            {game.label}
          </button>
        ))}
      </div>

      {/* Search */}
      <div ref={searchRef} className="relative ml-auto flex-shrink-0">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => handleSearch(e.target.value)}
          placeholder="Search nodes..."
          className="w-56 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-200 placeholder-slate-500 outline-none focus:border-indigo-500"
        />
        {showResults && searchResults.length > 0 && (
          <div className="absolute right-0 top-full z-50 mt-1 max-h-64 w-80 overflow-y-auto rounded-md border border-slate-700 bg-slate-900 shadow-xl">
            {searchResults.map((node) => (
              <button
                key={node.id}
                onClick={() => handleSelectResult(node)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-800"
              >
                <span
                  className="inline-block h-2 w-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: typeColors[node.type] || typeColors.default }}
                />
                <span className="text-slate-200 truncate">{node.label}</span>
                <span className="ml-auto text-xs text-slate-500">{node.type}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
