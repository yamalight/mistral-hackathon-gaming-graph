import { useRef, useEffect, useCallback, useMemo } from "react";
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide } from "d3-force";
import { zoom as d3Zoom, zoomIdentity } from "d3-zoom";
import { drag as d3Drag } from "d3-drag";
import { select } from "d3-selection";
import type { GraphData, GraphNode, GraphLink } from "./graph-data";
import { typeColors, predicateColors } from "./constants";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink {
  source: SimNode;
  target: SimNode;
  predicate: string;
}

interface GraphViewProps {
  graphData: GraphData;
  hiddenTypes: Set<string>;
  selectedNode: string | null;
  onSelectNode: (nodeId: string | null) => void;
  highlightedNodes?: Set<string>;
  hiddenNodes?: Set<string>;
}

export function GraphView({ graphData, hiddenTypes, selectedNode, onSelectNode, highlightedNodes, hiddenNodes }: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);
  const transformRef = useRef(zoomIdentity);
  const hoveredRef = useRef<SimNode | null>(null);
  const nodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<SimLink[]>([]);
  const draggedRef = useRef<SimNode | null>(null);
  const selectedRef = useRef<string | null>(selectedNode);
  selectedRef.current = selectedNode;
  const highlightedRef = useRef<Set<string> | undefined>(highlightedNodes);
  highlightedRef.current = highlightedNodes;
  const hiddenNodesRef = useRef<Set<string> | undefined>(hiddenNodes);
  hiddenNodesRef.current = hiddenNodes;

  // Filter data based on hidden types
  const filteredData = useMemo(() => {
    const visibleNodes = graphData.nodes.filter((n) => !hiddenTypes.has(n.type));
    const visibleIds = new Set(visibleNodes.map((n) => n.id));
    const visibleLinks = graphData.links.filter(
      (l) => visibleIds.has(l.source) && visibleIds.has(l.target)
    );
    return { nodes: visibleNodes, links: visibleLinks };
  }, [graphData, hiddenTypes]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const t = transformRef.current;
    const nodes = nodesRef.current;
    const links = linksRef.current;
    const hovered = hoveredRef.current;

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);

    const hidden = hiddenNodesRef.current;
    const highlighted = highlightedRef.current;
    const hasHighlight = highlighted && highlighted.size > 0;

    // Build hovered neighborhood set
    const hoverNeighbors = new Set<string>();
    if (hovered) {
      hoverNeighbors.add(hovered.id);
      for (const link of links) {
        if (link.source === hovered) hoverNeighbors.add(link.target.id);
        else if (link.target === hovered) hoverNeighbors.add(link.source.id);
      }
    }

    // Draw links
    for (const link of links) {
      const s = link.source;
      const e = link.target;
      if (hidden && (hidden.has(s.id) || hidden.has(e.id))) continue;
      const color = predicateColors[link.predicate] || predicateColors.default;
      const linkTouchesHighlight = hasHighlight && (highlighted.has(s.id) || highlighted.has(e.id));
      const linkDimmedByHighlight = hasHighlight && !linkTouchesHighlight;
      const linkTouchesHover = hovered && (s === hovered || e === hovered);
      const linkDimmedByHover = hovered && !linkTouchesHover;
      const dimmed = linkDimmedByHighlight || linkDimmedByHover;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(e.x, e.y);
      ctx.strokeStyle = color + (dimmed ? "15" : linkTouchesHover ? "aa" : "66");
      ctx.lineWidth = linkTouchesHover ? 1 : 0.5;
      ctx.stroke();

      // Arrow
      const dx = e.x - s.x;
      const dy = e.y - s.y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len > 0) {
        const targetRadius = nodeRadius(e);
        const ratio = (len - targetRadius - 2) / len;
        const ax = s.x + dx * ratio;
        const ay = s.y + dy * ratio;
        const angle = Math.atan2(dy, dx);
        const arrowLen = 4;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - arrowLen * Math.cos(angle - 0.4), ay - arrowLen * Math.sin(angle - 0.4));
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - arrowLen * Math.cos(angle + 0.4), ay - arrowLen * Math.sin(angle + 0.4));
        ctx.strokeStyle = color + (dimmed ? "25" : linkTouchesHover ? "cc" : "88");
        ctx.lineWidth = linkTouchesHover ? 1.2 : 0.8;
        ctx.stroke();
      }
    }

    // Draw nodes
    for (const node of nodes) {
      if (hidden && hidden.has(node.id)) continue;
      const r = nodeRadius(node);
      const color = typeColors[node.type] || "#94a3b8";
      const isSelected = node.id === selectedRef.current;
      const isHovered = node === hovered;
      const isHoverNeighbor = hovered && hoverNeighbors.has(node.id);
      const isHighlighted = hasHighlight && highlighted.has(node.id);
      const isDimmedByHighlight = hasHighlight && !isHighlighted && node.type !== "game";
      const isDimmedByHover = hovered && !isHoverNeighbor;
      const isDimmed = isDimmedByHighlight || isDimmedByHover;

      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = isSelected ? "#fff" : isDimmed ? color + "25" : color;
      ctx.fill();

      if (isHighlighted) {
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(node.x, node.y, r + 3, 0, 2 * Math.PI);
        ctx.strokeStyle = "#fbbf2444";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (isSelected || isHovered) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Draw labels (on top of all nodes)
    for (const node of nodes) {
      if (hidden && hidden.has(node.id)) continue;
      const r = nodeRadius(node);
      const isSelected = node.id === selectedRef.current;
      const isHovered = node === hovered;
      const isHoverNeighbor = hovered && hoverNeighbors.has(node.id);
      const isHighlighted = hasHighlight && highlighted.has(node.id);
      const isDimmedByHighlight = hasHighlight && !isHighlighted && node.type !== "game";
      const isDimmedByHover = hovered && !isHoverNeighbor;
      const isDimmed = isDimmedByHighlight || isDimmedByHover;
      const showLabel = node.type === "game" || isHovered || isSelected || isHighlighted || isHoverNeighbor;

      if (!showLabel) continue;

      const fontSize = isHovered ? 13 : isHoverNeighbor ? 11 : node.type === "game" ? 11 : 10;
      const bold = node.type === "game" || isHovered;
      ctx.font = `${bold ? "bold " : ""}${fontSize}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      // Background behind label
      const labelY = node.y + r + 4;
      const metrics = ctx.measureText(node.label);
      const pad = 3;
      ctx.fillStyle = isDimmed ? "#0f111780" : "#0f1117cc";
      ctx.fillRect(
        node.x - metrics.width / 2 - pad,
        labelY - 1,
        metrics.width + pad * 2,
        fontSize + pad * 2 - 1,
      );

      ctx.fillStyle = isDimmed ? "#e2e8f030" : "#e2e8f0";
      ctx.fillText(node.label, node.x, labelY);
    }

    // Hovered link labels (drawn last, on top)
    if (hovered) {
      for (const link of links) {
        if (link.source === hovered || link.target === hovered) {
          const mx = (link.source.x + link.target.x) / 2;
          const my = (link.source.y + link.target.y) / 2;
          ctx.font = "10px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const metrics = ctx.measureText(link.predicate);
          const pad = 3;
          ctx.fillStyle = "#0f1117dd";
          ctx.fillRect(mx - metrics.width / 2 - pad, my - 6 - pad, metrics.width + pad * 2, 12 + pad * 2);
          ctx.fillStyle = "#cbd5e1";
          ctx.fillText(link.predicate, mx, my);
        }
      }
    }

    ctx.restore();
  }, []);

  // Setup simulation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Size canvas to container
    const container = canvas.parentElement!;
    const resize = () => {
      canvas.width = container.clientWidth;
      canvas.height = container.clientHeight;
      draw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Build simulation nodes/links
    const radius = Math.min(canvas.width, canvas.height) * 0.35;
    const simNodes: SimNode[] = filteredData.nodes.map((n) => ({
      ...n,
      x: (Math.random() - 0.5) * radius,
      y: (Math.random() - 0.5) * radius,
      vx: 0,
      vy: 0,
    }));

    const nodeMap = new Map(simNodes.map((n) => [n.id, n]));
    const simLinks: SimLink[] = [];
    for (const l of filteredData.links) {
      const source = nodeMap.get(l.source);
      const target = nodeMap.get(l.target);
      if (source && target) simLinks.push({ source, target, predicate: l.predicate });
    }

    nodesRef.current = simNodes;
    linksRef.current = simLinks;

    const gameSimNodes = simNodes.filter((n) => n.type === "game");

    const sim = forceSimulation(simNodes)
      .force("link", forceLink<SimNode, SimLink>(simLinks).id((d) => d.id).distance(15))
      .force("charge", forceManyBody().strength(-12))
      .force("center", forceCenter(0, 0))
      .force("collision", forceCollide<SimNode>().radius((d) => nodeRadius(d) + 5).iterations(2))
      .on("tick", () => {
        // Push game nodes outside all non-game nodes
        let maxNonGame = 0;
        for (const n of simNodes) {
          if (n.type !== "game") {
            const dist = Math.sqrt(n.x * n.x + n.y * n.y);
            if (dist > maxNonGame) maxNonGame = dist;
          }
        }
        const minGameDist = maxNonGame + 20;
        for (const n of gameSimNodes) {
          if (n.fx != null) continue;
          const dist = Math.sqrt(n.x * n.x + n.y * n.y);
          if (dist < minGameDist) {
            const angle = Math.atan2(n.y, n.x);
            n.x = Math.cos(angle) * minGameDist;
            n.y = Math.sin(angle) * minGameDist;
          }
        }
        // Repel game nodes from each other so they spread out
        const minSep = 60;
        for (let i = 0; i < gameSimNodes.length; i++) {
          for (let j = i + 1; j < gameSimNodes.length; j++) {
            const a = gameSimNodes[i]!;
            const b = gameSimNodes[j]!;
            let dx = b.x - a.x;
            let dy = b.y - a.y;
            const dist = Math.sqrt(dx * dx + dy * dy) || 1;
            if (dist < minSep) {
              const push = (minSep - dist) / 2;
              dx /= dist;
              dy /= dist;
              a.x -= dx * push;
              a.y -= dy * push;
              b.x += dx * push;
              b.y += dy * push;
            }
          }
        }
        draw();
      });

    simRef.current = sim;

    // Zoom
    const zoomBehavior = d3Zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.1, 8])
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        draw();
      });

    const d3Canvas = select(canvas);
    d3Canvas.call(zoomBehavior);

    // Center the view
    const initialTransform = zoomIdentity.translate(canvas.width / 2, canvas.height / 2);
    d3Canvas.call(zoomBehavior.transform, initialTransform);

    // Find node under pointer
    function findNode(mx: number, my: number): SimNode | null {
      const t = transformRef.current;
      const x = (mx - t.x) / t.k;
      const y = (my - t.y) / t.k;
      for (let i = simNodes.length - 1; i >= 0; i--) {
        const n = simNodes[i]!;
        const r = nodeRadius(n);
        const dx = x - n.x;
        const dy = y - n.y;
        if (dx * dx + dy * dy < (r + 2) * (r + 2)) return n;
      }
      return null;
    }

    // Mouse events
    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const node = findNode(e.clientX - rect.left, e.clientY - rect.top);
      hoveredRef.current = node;
      canvas.style.cursor = node ? "pointer" : "default";
      draw();
    });

    canvas.addEventListener("click", (e) => {
      if (draggedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const node = findNode(e.clientX - rect.left, e.clientY - rect.top);
      onSelectNode(node ? node.id : null);
    });

    // Drag
    const dragSubject = (event: any) => {
      const rect = canvas.getBoundingClientRect();
      return findNode(event.sourceEvent.clientX - rect.left, event.sourceEvent.clientY - rect.top);
    };

    const dragBehavior = d3Drag<HTMLCanvasElement, unknown>()
      .subject(dragSubject)
      .on("start", (event) => {
        if (!event.active) sim.alphaTarget(0.3).restart();
        const node = event.subject as SimNode;
        draggedRef.current = node;
        node.fx = node.x;
        node.fy = node.y;
      })
      .on("drag", (event) => {
        const node = event.subject as SimNode;
        const t = transformRef.current;
        node.fx = (event.sourceEvent.clientX - canvas.getBoundingClientRect().left - t.x) / t.k;
        node.fy = (event.sourceEvent.clientY - canvas.getBoundingClientRect().top - t.y) / t.k;
      })
      .on("end", (event) => {
        if (!event.active) sim.alphaTarget(0);
        const node = event.subject as SimNode;
        node.fx = null;
        node.fy = null;
        setTimeout(() => {
          draggedRef.current = null;
        }, 50);
      });

    d3Canvas.call(dragBehavior as any);

    return () => {
      sim.stop();
      ro.disconnect();
    };
  }, [filteredData, onSelectNode]);

  // Redraw when selectedNode, highlightedNodes, or hiddenNodes changes (just repaint, no simulation restart)
  useEffect(() => {
    draw();
  }, [selectedNode, highlightedNodes, hiddenNodes]);

  return (
    <div className="relative h-full w-full">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}

function nodeRadius(node: { type: string; connectionCount: number }): number {
  if (node.type === "game") return 12;
  return Math.max(3, Math.min(8, 3 + Math.sqrt(node.connectionCount) * 0.8));
}
