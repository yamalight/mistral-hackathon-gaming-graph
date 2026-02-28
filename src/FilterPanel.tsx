import type { GraphData } from "./graph-data";
import { typeColors } from "./constants";

interface FilterPanelProps {
  graphData: GraphData | null;
  hiddenTypes: Set<string>;
  onToggleType: (type: string) => void;
}

export function FilterPanel({ graphData, hiddenTypes, onToggleType }: FilterPanelProps) {
  if (!graphData) return null;

  // Count nodes by type
  const typeCounts = new Map<string, number>();
  for (const node of graphData.nodes) {
    typeCounts.set(node.type, (typeCounts.get(node.type) || 0) + 1);
  }
  const sorted = [...typeCounts.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <div className="w-48 flex-shrink-0 border-r border-slate-800 p-3 overflow-y-auto">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
        Entity Types
      </h3>
      <div className="space-y-1">
        {sorted.map(([type, count]) => {
          const hidden = hiddenTypes.has(type);
          return (
            <button
              key={type}
              onClick={() => onToggleType(type)}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm transition-colors ${
                hidden ? "opacity-40" : "hover:bg-slate-800"
              }`}
            >
              <span
                className="inline-block h-3 w-3 rounded-sm flex-shrink-0"
                style={{ backgroundColor: typeColors[type] || typeColors.default }}
              />
              <span className="truncate text-slate-300">{type}</span>
              <span className="ml-auto text-xs text-slate-600">{count}</span>
            </button>
          );
        })}
      </div>
      <div className="mt-3 border-t border-slate-800 pt-2">
        <p className="text-xs text-slate-600">
          {graphData.nodes.length} nodes, {graphData.links.length} edges
        </p>
      </div>
    </div>
  );
}
