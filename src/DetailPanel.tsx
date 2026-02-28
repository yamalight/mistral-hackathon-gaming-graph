import { useMemo } from "react";
import { getNodeDetail } from "./graph-data";
import { typeColors } from "./constants";

interface DetailPanelProps {
  nodeId: string;
  onClose: () => void;
  onExplore: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
}

export function DetailPanel({ nodeId, onClose, onExplore, onSelectNode }: DetailPanelProps) {
  const detail = useMemo(() => getNodeDetail(nodeId), [nodeId]);

  if (!detail) return null;

  const { node, connections } = detail;
  const color = typeColors[node.type] || typeColors.default;

  return (
    <div className="w-80 flex-shrink-0 border-l border-slate-800 bg-[#0f1117] overflow-y-auto">
      {/* Header */}
      <div className="flex items-start justify-between border-b border-slate-800 p-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-slate-200 break-words">{node.label}</h3>
          <span
            className="mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium"
            style={{ backgroundColor: color + "22", color }}
          >
            {node.type}
          </span>
        </div>
        <button
          onClick={onClose}
          className="ml-2 flex-shrink-0 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-300"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {/* Descriptions */}
      {node.descriptions.length > 0 && (
        <div className="border-b border-slate-800 p-3">
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500">
            Descriptions
          </h4>
          <ul className="space-y-1">
            {node.descriptions.slice(0, 5).map((desc, i) => (
              <li key={i} className="text-xs text-slate-400 leading-relaxed">
                {desc}
              </li>
            ))}
            {node.descriptions.length > 5 && (
              <li className="text-xs text-slate-600">+{node.descriptions.length - 5} more</li>
            )}
          </ul>
        </div>
      )}

      {/* Explore button */}
      <div className="border-b border-slate-800 p-3">
        <button
          onClick={() => onExplore(nodeId)}
          className="w-full rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 transition-colors"
        >
          Explore neighborhood
        </button>
      </div>

      {/* Connections */}
      <div className="p-3">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Connections ({node.connectionCount})
        </h4>
        <div className="space-y-3">
          {connections.map(({ predicate, direction, targets }) => (
            <div key={`${direction}:${predicate}`}>
              <p className="mb-1 text-xs text-slate-500">
                {direction === "out" ? "" : "("}{predicate}{direction === "in" ? " \u2190)" : " \u2192"}
              </p>
              <div className="flex flex-wrap gap-1">
                {targets.slice(0, 20).map((target) => (
                  <button
                    key={target.id}
                    onClick={() => onSelectNode(target.id)}
                    className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-700 transition-colors truncate max-w-[200px]"
                  >
                    {target.label}
                  </button>
                ))}
                {targets.length > 20 && (
                  <span className="px-2 py-0.5 text-xs text-slate-600">+{targets.length - 20}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
