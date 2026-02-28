import { useState, useMemo, useRef, useEffect } from "react";
import { getNodeDetail, type NodeDetail, type GraphNode } from "./graph-data";
import { gameNames, typeColors, predicateColors } from "./constants";

const GAME_PREFIX = "urn:game:";

const gameSlugs = Object.keys(gameNames);

function ObjectPopover({ node, onClose }: { node: GraphNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const detail = useMemo(() => getNodeDetail(node.id), [node.id]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [onClose]);

  const color = typeColors[node.type] || typeColors.default;

  return (
    <div
      ref={ref}
      className="absolute z-50 w-80 max-h-96 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 shadow-xl"
    >
      <div className="flex items-start justify-between border-b border-slate-800 p-3">
        <div className="min-w-0 flex-1">
          <h4 className="text-sm font-semibold text-slate-200">{node.label}</h4>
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
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      {node.descriptions.length > 0 && (
        <div className="border-b border-slate-800 p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1">Descriptions</p>
          <ul className="space-y-1">
            {node.descriptions.slice(0, 3).map((desc, i) => (
              <li key={i} className="text-xs text-slate-400 leading-relaxed">{desc}</li>
            ))}
            {node.descriptions.length > 3 && (
              <li className="text-xs text-slate-600">+{node.descriptions.length - 3} more</li>
            )}
          </ul>
        </div>
      )}

      {detail && detail.connections.length > 0 && (
        <div className="p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
            Connections ({detail.node.connectionCount})
          </p>
          <div className="space-y-2">
            {detail.connections.map(({ predicate, direction, targets }) => {
              const predColor = predicateColors[predicate] || predicateColors.default;
              return (
                <div key={`${direction}:${predicate}`}>
                  <p className="text-xs font-medium mb-1" style={{ color: predColor }}>
                    {direction === "in" ? "\u2190 " : ""}{predicate}{direction === "out" ? " \u2192" : ""}
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {targets.slice(0, 10).map((t) => {
                      const tColor = typeColors[t.type] || typeColors.default;
                      return (
                        <span
                          key={t.id}
                          className="rounded px-1.5 py-0.5 text-xs"
                          style={{ backgroundColor: tColor + "18", color: tColor }}
                        >
                          {t.label}
                        </span>
                      );
                    })}
                    {targets.length > 10 && (
                      <span className="text-xs text-slate-600">+{targets.length - 10}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function GameBrowser() {
  const [selectedSlug, setSelectedSlug] = useState<string>(gameSlugs[0] ?? "");
  const [popoverNode, setPopoverNode] = useState<{ node: GraphNode; anchor: DOMRect } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const detail = useMemo<NodeDetail | null>(() => {
    if (!selectedSlug) return null;
    return getNodeDetail(GAME_PREFIX + selectedSlug);
  }, [selectedSlug]);

  function handleObjectClick(node: GraphNode, e: React.MouseEvent) {
    const rect = (e.target as HTMLElement).getBoundingClientRect();
    const containerRect = containerRef.current?.getBoundingClientRect();
    if (!containerRect) return;
    setPopoverNode({
      node,
      anchor: new DOMRect(
        rect.left - containerRect.left,
        rect.bottom - containerRect.top + 4,
        rect.width,
        rect.height,
      ),
    });
  }

  return (
    <div ref={containerRef} className="relative flex h-full flex-col overflow-hidden">
      {/* Game selector */}
      <div className="border-b border-slate-800 p-4">
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
          Select Game
        </label>
        <select
          value={selectedSlug}
          onChange={(e) => { setSelectedSlug(e.target.value); setPopoverNode(null); }}
          className="w-full max-w-md rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200 focus:border-indigo-500 focus:outline-none"
        >
          {gameSlugs.map((slug) => (
            <option key={slug} value={slug}>
              {gameNames[slug]}
            </option>
          ))}
        </select>
      </div>

      {/* Game details */}
      {detail && (
        <div className="flex-1 overflow-y-auto p-4">
          <h2 className="text-xl font-bold text-slate-200 mb-1">{detail.node.label}</h2>
          <span
            className="inline-block rounded-full px-2 py-0.5 text-xs font-medium mb-4"
            style={{
              backgroundColor: (typeColors[detail.node.type] || typeColors.default) + "22",
              color: typeColors[detail.node.type] || typeColors.default,
            }}
          >
            {detail.node.type}
          </span>

          {/* Descriptions */}
          {detail.node.descriptions.length > 0 && (
            <div className="mb-6">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Descriptions
              </h3>
              <ul className="space-y-1.5">
                {detail.node.descriptions.map((desc, i) => (
                  <li key={i} className="text-sm text-slate-400 leading-relaxed">
                    {desc}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Connections grouped by predicate */}
          {detail.connections.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                Properties ({detail.node.connectionCount})
              </h3>
              <div className="space-y-4">
                {detail.connections.map(({ predicate, direction, targets }) => {
                  const color = predicateColors[predicate] || predicateColors.default;
                  return (
                    <div key={`${direction}:${predicate}`} className="rounded-lg border border-slate-800 p-3">
                      <p className="text-sm font-medium mb-2" style={{ color }}>
                        {direction === "in" ? "\u2190 " : ""}{predicate}{direction === "out" ? " \u2192" : ""}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {targets.map((target) => {
                          const targetColor = typeColors[target.type] || typeColors.default;
                          return (
                            <button
                              key={target.id}
                              onClick={(e) => handleObjectClick(target, e)}
                              className="rounded px-2 py-1 text-xs cursor-pointer hover:brightness-125 transition-all"
                              style={{
                                backgroundColor: targetColor + "18",
                                color: targetColor,
                              }}
                            >
                              {target.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Popover */}
      {popoverNode && (
        <div style={{ position: "absolute", left: popoverNode.anchor.x, top: popoverNode.anchor.y }}>
          <ObjectPopover node={popoverNode.node} onClose={() => setPopoverNode(null)} />
        </div>
      )}
    </div>
  );
}
