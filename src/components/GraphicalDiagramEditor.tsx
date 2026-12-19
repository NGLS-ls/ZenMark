import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlignHorizontalJustifyCenter,
  AlignVerticalJustifyCenter,
  ArrowRight,
  BoxSelect,
  Code2,
  Download,
  LayoutGrid,
  Link2,
  MousePointer2,
  Plus,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ColorMode, DiagramType } from '../types/editor';
import { DIAGRAM_TEMPLATES, generatePieFromSlices } from '../utils/diagramTemplates';
import {
  NODE_COLORS,
  NODE_HEIGHT,
  alignSelectedNodes,
  autoLayoutNodes,
  beautifyCanvasLayout,
  computeCanvasBounds,
  computeEdgePath,
  createDefaultCanvasState,
  getNodeWidth,
  getNodesInSelectionBox,
  getSelectionBounds,
  parseMermaidToCanvas,
  renderCanvasToSvg,
  serializeCanvasToMermaid,
  snapNodeToAlignmentGuides,
  translateSelectedNodes,
  wrapCanvasNodeLabel,
  type CanvasEdge,
  type CanvasNode,
  type EdgeRouting,
  type EdgeStyle,
  type NodeShape,
  type SelectionRect,
} from '../utils/diagramCanvasModel';
import { sanitizeSvgHtml } from '../utils/sanitizeHtml';
import { triggerFileDownload } from '../utils/formatUtils';
import { renderMermaidSvgSafe } from '../utils/mermaidRender';

interface GraphicalDiagramEditorProps {
  open: boolean;
  colorMode: ColorMode;
  initialCode?: string;
  isEditingExisting?: boolean;
  onClose: () => void;
  onSave: (mermaidCode: string) => void;
}

interface SequenceMessageDraft {
  id: string;
  from: string;
  to: string;
  text: string;
  dashed: boolean;
}

let graphPreviewSeq = 0;

export const GraphicalDiagramEditor: React.FC<GraphicalDiagramEditorProps> = ({
  open,
  colorMode,
  initialCode,
  isEditingExisting = false,
  onClose,
  onSave,
}) => {
  const [selectedType, setSelectedType] = useState<DiagramType>('flowchart');
  const [rawFlowchartMode, setRawFlowchartMode] = useState<boolean>(false);
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);
  const isCanvasMode = selectedType === 'flowchart' && !rawFlowchartMode;

  // Interactive Graphical Canvas State (Flowchart / Architecture)
  const [direction, setDirection] = useState<'LR' | 'TD'>('LR');
  const [edgeRouting, setEdgeRouting] = useState<EdgeRouting>('orthogonal');
  const [nodes, setNodes] = useState<CanvasNode[]>(() => createDefaultCanvasState().nodes);
  const [edges, setEdges] = useState<CanvasEdge[]>(() => createDefaultCanvasState().edges);
  const [tool, setTool] = useState<'select' | 'marquee' | 'connect'>('select');
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>(['N1']);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [isDraggingNodes, setIsDraggingNodes] = useState<boolean>(false);
  const [marqueeRect, setMarqueeRect] = useState<SelectionRect | null>(null);
  const [alignmentGuides, setAlignmentGuides] = useState<{
    x: number | null;
    y: number | null;
  }>({ x: null, y: null });

  // Graphical Sequence Builder state
  const [seqActors, setSeqActors] = useState<string[]>(['Windows 桌面端', '云端同步服务', 'Android 移动端']);
  const [seqMessages, setSeqMessages] = useState<SequenceMessageDraft[]>([
    { id: 'm1', from: 'Windows 桌面端', to: '云端同步服务', text: '推送文档更新', dashed: false },
    { id: 'm2', from: '云端同步服务', to: 'Windows 桌面端', text: '返回云端时间戳', dashed: true },
    { id: 'm3', from: '云端同步服务', to: 'Android 移动端', text: '实时同步最新快照', dashed: false },
  ]);

  // Graphical Pie Builder state
  const [pieTitle, setPieTitle] = useState('工作区文档分布');
  const [pieSlices, setPieSlices] = useState([
    { label: '技术设计', value: 42 },
    { label: '产品规划', value: 33 },
    { label: '会议与笔记', value: 25 },
  ]);

  // Generic Mermaid code for Mindmap / Gantt / Class / ER / State or manual override
  const [rawCode, setRawCode] = useState<string>(DIAGRAM_TEMPLATES[2].code);
  const [previewSvg, setPreviewSvg] = useState<string>('');
  const [previewError, setPreviewError] = useState<string>('');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef<CanvasNode[]>(nodes);
  nodesRef.current = nodes;
  const zoomRef = useRef<number>(zoom);
  zoomRef.current = zoom;

  const rawCanvasBounds = useMemo(() => computeCanvasBounds(nodes, 960, 520, 240), [nodes]);
  const [lockedDragBounds, setLockedDragBounds] = useState<{
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } | null>(null);

  useEffect(() => {
    if (!isDraggingNodes) {
      setLockedDragBounds(null);
      return;
    }
    const rawMaxX = rawCanvasBounds.minX + rawCanvasBounds.width;
    const rawMaxY = rawCanvasBounds.minY + rawCanvasBounds.height;
    setLockedDragBounds((prev) => {
      if (!prev) {
        return {
          minX: rawCanvasBounds.minX,
          minY: rawCanvasBounds.minY,
          maxX: rawMaxX,
          maxY: rawMaxY,
        };
      }
      const nextMinX = Math.min(prev.minX, rawCanvasBounds.minX);
      const nextMinY = Math.min(prev.minY, rawCanvasBounds.minY);
      const nextMaxX = Math.max(prev.maxX, rawMaxX);
      const nextMaxY = Math.max(prev.maxY, rawMaxY);
      if (
        nextMinX === prev.minX &&
        nextMinY === prev.minY &&
        nextMaxX === prev.maxX &&
        nextMaxY === prev.maxY
      ) {
        return prev;
      }
      return { minX: nextMinX, minY: nextMinY, maxX: nextMaxX, maxY: nextMaxY };
    });
  }, [rawCanvasBounds, isDraggingNodes]);

  const canvasBounds = useMemo(() => {
    if (!isDraggingNodes || !lockedDragBounds) {
      return rawCanvasBounds;
    }
    const minX = Math.min(lockedDragBounds.minX, rawCanvasBounds.minX);
    const minY = Math.min(lockedDragBounds.minY, rawCanvasBounds.minY);
    const maxX = Math.max(lockedDragBounds.maxX, rawCanvasBounds.minX + rawCanvasBounds.width);
    const maxY = Math.max(lockedDragBounds.maxY, rawCanvasBounds.minY + rawCanvasBounds.height);
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }, [rawCanvasBounds, isDraggingNodes, lockedDragBounds]);
  const canvasBoundsRef = useRef(canvasBounds);
  canvasBoundsRef.current = canvasBounds;
  const prevMinOriginRef = useRef<{ minX: number; minY: number }>({
    minX: canvasBounds.minX,
    minY: canvasBounds.minY,
  });

  // Compensate scroll offset whenever canvas auto-expands left or up so viewport stays rock-steady
  useLayoutEffect(() => {
    const prev = prevMinOriginRef.current;
    const scroller = canvasScrollRef.current;
    if (scroller && (prev.minX !== canvasBounds.minX || prev.minY !== canvasBounds.minY)) {
      const dxPx = (prev.minX - canvasBounds.minX) * zoomRef.current;
      const dyPx = (prev.minY - canvasBounds.minY) * zoomRef.current;
      scroller.scrollLeft += dxPx;
      scroller.scrollTop += dyPx;
    }
    prevMinOriginRef.current = { minX: canvasBounds.minX, minY: canvasBounds.minY };
  }, [canvasBounds.minX, canvasBounds.minY]);

  type ActiveGesture =
    | {
        kind: 'drag-nodes';
        pointerId: number;
        leadNodeId: string;
        startSvgX: number;
        startSvgY: number;
        lastClientX: number;
        lastClientY: number;
        originPositions: Map<string, { x: number; y: number }>;
        selectedSet: Set<string>;
        moved: boolean;
        toggleCandidateId?: string;
        singleClickCollapseId?: string;
      }
    | {
        kind: 'marquee';
        pointerId: number;
        startSvgX: number;
        startSvgY: number;
        additive: boolean;
        baseSelection: string[];
      }
    | {
        kind: 'pan';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startScrollLeft: number;
        startScrollTop: number;
        moved: boolean;
      };

  const gestureRef = useRef<ActiveGesture | null>(null);
  const suppressCanvasClickUntilRef = useRef<number>(0);

  // Hydrate when opening an existing diagram from the live Markdown document
  useEffect(() => {
    if (!open) return;
    setShowCodeDrawer(false);
    setTool('select');
    setConnectSourceId(null);
    setMarqueeRect(null);
    setAlignmentGuides({ x: null, y: null });
    gestureRef.current = null;
    setIsDraggingNodes(false);
    setZoom(typeof window !== 'undefined' && window.innerWidth < 768 ? 0.65 : 1);

    if (initialCode && initialCode.trim()) {
      const trimmed = initialCode.trim();
      const parsedCanvas = parseMermaidToCanvas(trimmed);
      if (parsedCanvas) {
        setSelectedType('flowchart');
        setRawFlowchartMode(false);
        setDirection(parsedCanvas.direction);
        setEdgeRouting(parsedCanvas.edgeRouting || 'orthogonal');
        setNodes(parsedCanvas.nodes);
        setEdges(parsedCanvas.edges);
        setSelectedNodeIds(parsedCanvas.nodes[0]?.id ? [parsedCanvas.nodes[0].id] : []);
        setSelectedEdgeId(null);
        return;
      }

      if (/^(?:%%[^\n]*\n\s*)*(?:flowchart|graph)\s+/i.test(trimmed)) {
        setSelectedType('flowchart');
        setRawFlowchartMode(true);
        setRawCode(trimmed);
        return;
      }

      setRawFlowchartMode(false);

      if (trimmed.startsWith('sequenceDiagram')) {
        setSelectedType('sequence');
        setRawCode(trimmed);
        // Hydrate sequence builder state from existing Mermaid sequenceDiagram
        const aliasMap = new Map<string, string>();
        const parsedActors: string[] = [];
        const parsedMessages: SequenceMessageDraft[] = [];
        const lines = trimmed.split('\n').slice(1);
        lines.forEach((rawLine, idx) => {
          const line = rawLine.trim();
          const pMatch = line.match(/^(?:participant|actor)\s+([^\s]+)(?:\s+as\s+(.+))?$/i);
          if (pMatch) {
            const id = pMatch[1].trim();
            const label = (pMatch[2] || id).trim();
            aliasMap.set(id, label);
            if (!parsedActors.includes(label)) parsedActors.push(label);
            return;
          }
          const mMatch = line.match(/^([^\s-]+?)\s*(-->>|->>|-->|->)\s*([^\s:]+?)\s*:\s*(.*)$/);
          if (mMatch) {
            const fromLabel = aliasMap.get(mMatch[1].trim()) || mMatch[1].trim();
            const toLabel = aliasMap.get(mMatch[3].trim()) || mMatch[3].trim();
            if (!parsedActors.includes(fromLabel)) parsedActors.push(fromLabel);
            if (!parsedActors.includes(toLabel)) parsedActors.push(toLabel);
            parsedMessages.push({
              id: `m-${idx + 1}`,
              from: fromLabel,
              to: toLabel,
              text: mMatch[4].trim() || '消息',
              dashed: mMatch[2].startsWith('--'),
            });
          }
        });
        if (parsedActors.length >= 2) {
          setSeqActors(parsedActors);
          setSeqMessages(parsedMessages.length > 0 ? parsedMessages : []);
        }
      } else if (trimmed.startsWith('mindmap')) {
        setSelectedType('mindmap');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('gantt')) {
        setSelectedType('gantt');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('pie')) {
        setSelectedType('pie');
        setRawCode(trimmed);
        const lines = trimmed.split('\n');
        const titleLine = lines.find((l) => /^\s*title\s+/i.test(l));
        if (titleLine) {
          setPieTitle(titleLine.replace(/^\s*title\s+/i, '').trim());
        }
        const slices: Array<{ label: string; value: number }> = [];
        lines.forEach((l) => {
          const sMatch = l.trim().match(/^"(.+?)"\s*:\s*([0-9.]+)$/);
          if (sMatch) {
            slices.push({ label: sMatch[1], value: Number(sMatch[2]) || 1 });
          }
        });
        if (slices.length > 0) {
          setPieSlices(slices);
        }
      } else if (trimmed.startsWith('classDiagram')) {
        setSelectedType('class');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('erDiagram')) {
        setSelectedType('er');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('stateDiagram')) {
        setSelectedType('state');
        setRawCode(trimmed);
      } else {
        setSelectedType('mindmap');
        setRawCode(trimmed);
      }
    } else {
      const def = createDefaultCanvasState();
      setSelectedType('flowchart');
      setRawFlowchartMode(false);
      setDirection(def.direction);
      setEdgeRouting(def.edgeRouting || 'orthogonal');
      setNodes(def.nodes);
      setEdges(def.edges);
      setSelectedNodeIds(def.nodes[0]?.id ? [def.nodes[0].id] : []);
      setSelectedEdgeId(null);
    }
  }, [open, initialCode]);

  const computeCurrentMermaidCode = useCallback(() => {
    if (isCanvasMode) {
      return serializeCanvasToMermaid({ direction, edgeRouting, nodes, edges });
    }
    if (selectedType === 'flowchart' && rawFlowchartMode) {
      return rawCode;
    }
    if (selectedType === 'sequence') {
      const idMap = new Map<string, string>();
      const lines = ['sequenceDiagram'];
      seqActors.forEach((actor, idx) => {
        const clean = actor.trim() || `角色${idx + 1}`;
        const aid = `P${idx + 1}`;
        idMap.set(clean, aid);
        lines.push(`  participant ${aid} as ${clean}`);
      });
      seqMessages.forEach((msg) => {
        const f = idMap.get(msg.from) || 'P1';
        const t = idMap.get(msg.to) || 'P2';
        const arrow = msg.dashed ? '-->>' : '->>';
        lines.push(`  ${f}${arrow}${t}: ${msg.text.trim() || '消息'}`);
      });
      return lines.join('\n');
    }
    if (selectedType === 'pie') {
      return generatePieFromSlices(pieTitle, pieSlices);
    }
    return rawCode;
  }, [isCanvasMode, rawFlowchartMode, selectedType, direction, edgeRouting, nodes, edges, seqActors, seqMessages, pieTitle, pieSlices, rawCode]);

  // Compute live Mermaid code lazily: skip heavy flowchart serialization during active node dragging when code drawer is closed
  const generatedMermaidCode = useMemo(() => {
    if (isCanvasMode && isDraggingNodes && !showCodeDrawer) {
      return '';
    }
    return computeCurrentMermaidCode();
  }, [isCanvasMode, isDraggingNodes, showCodeDrawer, computeCurrentMermaidCode]);

  const nodeByIdMap = useMemo(() => {
    const map = new Map<string, CanvasNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const renderedEdges = useMemo(() => {
    const list: Array<{
      edge: CanvasEdge;
      activeRouting: EdgeRouting;
      geom: ReturnType<typeof computeEdgePath>;
    }> = [];
    for (const edge of edges) {
      const fromNode = nodeByIdMap.get(edge.from);
      const toNode = nodeByIdMap.get(edge.to);
      if (!fromNode || !toNode) continue;
      const fw = getNodeWidth(fromNode.label, fromNode.shape);
      const tw = getNodeWidth(toNode.label, toNode.shape);
      const activeRouting = edge.routing || edgeRouting;
      const geom = computeEdgePath(
        { x: fromNode.x, y: fromNode.y, width: fw, height: NODE_HEIGHT },
        { x: toNode.x, y: toNode.y, width: tw, height: NODE_HEIGHT },
        activeRouting,
        direction
      );
      list.push({ edge, activeRouting, geom });
    }
    return list;
  }, [edges, nodeByIdMap, edgeRouting, direction]);

  // Render Mermaid SVG for non-canvas modes (Complex Subgraph Flowchart / Sequence / Pie / Mindmap / Gantt / Class / ER / State)
  useEffect(() => {
    if (!open || isCanvasMode) return;
    let cancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        const id = `mojian-graph-preview-${++graphPreviewSeq}`;
        const svg = await renderMermaidSvgSafe({
          id,
          code: generatedMermaidCode,
          isDark: colorMode === 'dark',
          sanitize: false,
        });
        if (!cancelled) {
          setPreviewSvg(svg);
          setPreviewError('');
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewSvg('');
          setPreviewError(err instanceof Error ? err.message : '图表渲染失败');
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, isCanvasMode, generatedMermaidCode, colorMode]);

  const selectedNodeSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedNodes = useMemo(
    () => nodes.filter((n) => selectedNodeSet.has(n.id)),
    [nodes, selectedNodeSet]
  );
  const selectedNode = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) || null;
  const groupSelectionBox = useMemo(
    () => (selectedNodes.length >= 2 ? getSelectionBounds(nodes, selectedNodeSet) : null),
    [nodes, selectedNodeSet, selectedNodes.length]
  );

  // Convert client pointer coordinates into unbounded diagram model coordinates
  const getSvgCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 100, y: 100 };
    const rect = svg.getBoundingClientRect();
    const z = zoomRef.current;
    const b = canvasBoundsRef.current;
    return {
      x: (clientX - rect.left) / z + b.minX,
      y: (clientY - rect.top) / z + b.minY,
    };
  }, []);

  // Apply drag movement for single or batch-selected nodes
  const applyNodeDragAtClient = useCallback(
    (clientX: number, clientY: number) => {
      const g = gestureRef.current;
      if (!g || g.kind !== 'drag-nodes') return;
      const pt = getSvgCoords(clientX, clientY);
      const rawDx = pt.x - g.startSvgX;
      const rawDy = pt.y - g.startSvgY;
      if (!g.moved && Math.hypot(rawDx, rawDy) > 3) {
        g.moved = true;
      }

      const leadOrigin = g.originPositions.get(g.leadNodeId);
      if (!leadOrigin) return;

      const currentNodes = nodesRef.current;
      const leadNode = currentNodes.find((n) => n.id === g.leadNodeId);
      if (!leadNode) return;
      const candidateLeadX = leadOrigin.x + rawDx;
      const candidateLeadY = leadOrigin.y + rawDy;
      const snapped = snapNodeToAlignmentGuides(
        leadNode,
        candidateLeadX,
        candidateLeadY,
        currentNodes,
        8,
        g.selectedSet
      );
      setAlignmentGuides({ x: snapped.guideX, y: snapped.guideY });
      const finalDx = snapped.x - leadOrigin.x;
      const finalDy = snapped.y - leadOrigin.y;
      setNodes((prev) => translateSelectedNodes(prev, g.originPositions, finalDx, finalDy));
    },
    [getSvgCoords]
  );

  // Native non-passive touchmove guard on SVG so Android/iOS WebView NEVER hijacks drags into native scroll
  useEffect(() => {
    if (!open || !isCanvasMode) return;
    const svg = svgRef.current;
    if (!svg) return;
    const preventNativeTouchScroll = (e: TouchEvent) => {
      if (e.touches.length <= 1) {
        e.preventDefault();
      }
    };
    svg.addEventListener('touchmove', preventNativeTouchScroll, { passive: false });
    return () => {
      svg.removeEventListener('touchmove', preventNativeTouchScroll);
    };
  }, [open, isCanvasMode]);

  // Smooth edge auto-scroll loop while dragging nodes close to any canvas viewport border
  useEffect(() => {
    if (!isDraggingNodes) return;
    let rafId = 0;
    const EDGE_ZONE = 46;
    const MAX_STEP = 14;

    const tick = () => {
      const g = gestureRef.current;
      const scroller = canvasScrollRef.current;
      if (g && g.kind === 'drag-nodes' && scroller) {
        const rect = scroller.getBoundingClientRect();
        let scrollDx = 0;
        let scrollDy = 0;

        if (g.lastClientX > rect.right - EDGE_ZONE) {
          const ratio = Math.min(1, (g.lastClientX - (rect.right - EDGE_ZONE)) / EDGE_ZONE);
          scrollDx = Math.ceil(ratio * MAX_STEP);
        } else if (g.lastClientX < rect.left + EDGE_ZONE) {
          const ratio = Math.min(1, (rect.left + EDGE_ZONE - g.lastClientX) / EDGE_ZONE);
          scrollDx = -Math.ceil(ratio * MAX_STEP);
        }

        if (g.lastClientY > rect.bottom - EDGE_ZONE) {
          const ratio = Math.min(1, (g.lastClientY - (rect.bottom - EDGE_ZONE)) / EDGE_ZONE);
          scrollDy = Math.ceil(ratio * MAX_STEP);
        } else if (g.lastClientY < rect.top + EDGE_ZONE) {
          const ratio = Math.min(1, (rect.top + EDGE_ZONE - g.lastClientY) / EDGE_ZONE);
          scrollDy = -Math.ceil(ratio * MAX_STEP);
        }

        if (scrollDx !== 0 || scrollDy !== 0) {
          scroller.scrollLeft += scrollDx;
          scroller.scrollTop += scrollDy;
          applyNodeDragAtClient(g.lastClientX, g.lastClientY);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isDraggingNodes, applyNodeDragAtClient]);

  // Window-level pointermove / pointerup listeners so fast drags & mobile touches NEVER drop
  useEffect(() => {
    if (!open || !isCanvasMode) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g || e.pointerId !== g.pointerId) return;

      if (g.kind === 'drag-nodes') {
        e.preventDefault();
        g.lastClientX = e.clientX;
        g.lastClientY = e.clientY;
        applyNodeDragAtClient(e.clientX, e.clientY);
        return;
      }

      if (g.kind === 'marquee') {
        e.preventDefault();
        const pt = getSvgCoords(e.clientX, e.clientY);
        const nextRect: SelectionRect = {
          x1: g.startSvgX,
          y1: g.startSvgY,
          x2: pt.x,
          y2: pt.y,
        };
        setMarqueeRect(nextRect);
        const insideIds = getNodesInSelectionBox(nodesRef.current, nextRect);
        if (g.additive) {
          setSelectedNodeIds(Array.from(new Set([...g.baseSelection, ...insideIds])));
        } else {
          setSelectedNodeIds(insideIds);
        }
        return;
      }

      if (g.kind === 'pan') {
        const dx = e.clientX - g.startClientX;
        const dy = e.clientY - g.startClientY;
        if (!g.moved && Math.hypot(dx, dy) > 4) {
          g.moved = true;
        }
        const scroller = canvasScrollRef.current;
        if (scroller) {
          scroller.scrollLeft = g.startScrollLeft - dx;
          scroller.scrollTop = g.startScrollTop - dy;
        }
      }
    };

    const finishGesture = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g || e.pointerId !== g.pointerId) return;

      try {
        if (svgRef.current?.hasPointerCapture(g.pointerId)) {
          svgRef.current.releasePointerCapture(g.pointerId);
        }
      } catch {
        // Ignore if already released
      }

      if (g.kind === 'drag-nodes') {
        if (!g.moved && g.toggleCandidateId) {
          // User tapped a node in marquee/multi-select mode without dragging -> toggle selection
          const targetId = g.toggleCandidateId;
          setSelectedNodeIds((prev) =>
            prev.includes(targetId) ? prev.filter((id) => id !== targetId) : [...prev, targetId]
          );
        } else if (!g.moved && g.singleClickCollapseId) {
          // User single-clicked a node inside a multi-selection without dragging -> focus it for editing
          setSelectedNodeIds([g.singleClickCollapseId]);
        }
        // Always suppress the synthetic <svg> click retargeted from pointer capture (even on 0px clicks)
        suppressCanvasClickUntilRef.current = performance.now() + 260;
      } else if (g.kind === 'marquee') {
        suppressCanvasClickUntilRef.current = performance.now() + 260;
        setMarqueeRect(null);
      } else if (g.kind === 'pan') {
        if (g.moved) {
          suppressCanvasClickUntilRef.current = performance.now() + 260;
        } else {
          // Touch tap on empty canvas (e.preventDefault may suppress click on mobile)
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
        }
      }

      gestureRef.current = null;
      setIsDraggingNodes(false);
      setAlignmentGuides({ x: null, y: null });
    };

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', finishGesture);
    window.addEventListener('pointercancel', finishGesture);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', finishGesture);
      window.removeEventListener('pointercancel', finishGesture);
    };
  }, [open, isCanvasMode, applyNodeDragAtClient, getSvgCoords]);

  // Keyboard shortcuts inside flowchart editor (Ctrl/Cmd+A, Delete/Backspace, Escape)
  useEffect(() => {
    if (!open || !isCanvasMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedNodeIds(nodesRef.current.map((n) => n.id));
        setSelectedEdgeId(null);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeIds.length > 0) {
          e.preventDefault();
          const removeSet = new Set(selectedNodeIds);
          setNodes((prev) => prev.filter((n) => !removeSet.has(n.id)));
          setEdges((prev) => prev.filter((ed) => !removeSet.has(ed.from) && !removeSet.has(ed.to)));
          setConnectSourceId((cur) => (cur && removeSet.has(cur) ? null : cur));
          setSelectedNodeIds([]);
        } else if (selectedEdgeId) {
          e.preventDefault();
          setEdges((prev) => prev.filter((ed) => ed.id !== selectedEdgeId));
          setSelectedEdgeId(null);
        }
      } else if (e.key === 'Escape') {
        if (selectedNodeIds.length > 0 || selectedEdgeId || connectSourceId || marqueeRect) {
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
          setConnectSourceId(null);
          setMarqueeRect(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, selectedType, selectedNodeIds, selectedEdgeId]);

  if (!open) return null;

  const handleSelectDiagramType = (type: DiagramType) => {
    setSelectedType(type);
    setRawFlowchartMode(false);
    const tpl = DIAGRAM_TEMPLATES.find((t) => t.type === type);
    if (tpl && type !== 'flowchart' && type !== 'sequence' && type !== 'pie') {
      setRawCode(tpl.code);
    }
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    e.stopPropagation();
    suppressCanvasClickUntilRef.current = performance.now() + 400;

    if (tool === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        setSelectedNodeIds([node.id]);
        setSelectedEdgeId(null);
      } else if (connectSourceId !== node.id) {
        const newEdge: CanvasEdge = {
          id: `E${Date.now().toString(36)}`,
          from: connectSourceId,
          to: node.id,
          label: '',
          style: 'solid',
          routing: edgeRouting,
        };
        setEdges((prev) => [...prev, newEdge]);
        setSelectedEdgeId(newEdge.id);
        setSelectedNodeIds([]);
        setConnectSourceId(null);
      } else {
        setConnectSourceId(null);
      }
      return;
    }

    e.preventDefault();
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }

    const additiveKey = e.shiftKey || e.ctrlKey || e.metaKey;
    const isAlreadySelected = selectedNodeSet.has(node.id);
    let activeSelectionIds: string[];
    let toggleCandidateId: string | undefined;
    let singleClickCollapseId: string | undefined;

    if (additiveKey || tool === 'marquee') {
      if (isAlreadySelected) {
        // Keep current group ready to drag immediately; if user releases without moving, toggle off
        activeSelectionIds = selectedNodeIds;
        toggleCandidateId = node.id;
      } else {
        activeSelectionIds = [...selectedNodeIds, node.id];
        setSelectedNodeIds(activeSelectionIds);
      }
    } else if (isAlreadySelected && selectedNodeIds.length > 1) {
      // Dragging any node inside an active multi-selection drags the entire group together;
      // releasing without moving focuses this single node for immediate property editing.
      activeSelectionIds = selectedNodeIds;
      singleClickCollapseId = node.id;
    } else {
      activeSelectionIds = [node.id];
      setSelectedNodeIds(activeSelectionIds);
    }

    setSelectedEdgeId(null);

    const activeSet = new Set(activeSelectionIds);
    const originPositions = new Map<string, { x: number; y: number }>();
    nodesRef.current.forEach((n) => {
      if (activeSet.has(n.id)) {
        originPositions.set(n.id, { x: n.x, y: n.y });
      }
    });

    const pt = getSvgCoords(e.clientX, e.clientY);
    gestureRef.current = {
      kind: 'drag-nodes',
      pointerId: e.pointerId,
      leadNodeId: node.id,
      startSvgX: pt.x,
      startSvgY: pt.y,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      originPositions,
      selectedSet: activeSet,
      moved: false,
      toggleCandidateId,
      singleClickCollapseId,
    };
    setIsDraggingNodes(true);
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    suppressCanvasClickUntilRef.current = 0;
    if (tool === 'connect') return;
    const scroller = canvasScrollRef.current;

    // Decide between marquee box selection vs smooth canvas panning:
    // - In `marquee` mode: BOTH mouse and touch drag a multi-select box!
    // - In `select` mode: mouse left-drag draws a multi-select box; touch drag smoothly pans the canvas!
    const shouldMarquee =
      tool === 'marquee' || (e.pointerType === 'mouse' && e.button === 0 && !e.altKey);

    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }

    if (shouldMarquee) {
      e.preventDefault();
      const pt = getSvgCoords(e.clientX, e.clientY);
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      setSelectedEdgeId(null);
      if (!additive) {
        setSelectedNodeIds([]);
      }
      setMarqueeRect({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
      gestureRef.current = {
        kind: 'marquee',
        pointerId: e.pointerId,
        startSvgX: pt.x,
        startSvgY: pt.y,
        additive,
        baseSelection: additive ? selectedNodeIds : [],
      };
      return;
    }

    // Touch pan or middle/alt-drag pan on empty canvas
    if (scroller) {
      e.preventDefault();
      gestureRef.current = {
        kind: 'pan',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startScrollLeft: scroller.scrollLeft,
        startScrollTop: scroller.scrollTop,
        moved: false,
      };
    }
  };

  const handleAddNode = (x?: number, y?: number) => {
    const idx = nodes.length + 1;
    const id = `N${Date.now().toString(36).slice(-3)}${idx}`;
    const newNode: CanvasNode = {
      id,
      label: `新节点 ${idx}`,
      x: x ?? 120 + (idx % 4) * 180,
      y: y ?? 90 + Math.floor(idx / 4) * 110,
      shape: 'rect',
      color: NODE_COLORS[idx % NODE_COLORS.length].hex,
    };
    setNodes((prev) => [...prev, newNode]);
    setSelectedNodeIds([id]);
    setSelectedEdgeId(null);
    setTool('select');
  };

  const handleDeleteNodes = (idsToDelete: string[]) => {
    if (idsToDelete.length === 0) return;
    const removeSet = new Set(idsToDelete);
    setNodes((prev) => prev.filter((n) => !removeSet.has(n.id)));
    setEdges((prev) => prev.filter((e) => !removeSet.has(e.from) && !removeSet.has(e.to)));
    setSelectedNodeIds((prev) => prev.filter((id) => !removeSet.has(id)));
  };

  const handleAutoLayout = (nextDir: 'LR' | 'TD') => {
    setDirection(nextDir);
    setNodes((prev) => autoLayoutNodes(nextDir, prev, edges));
  };

  const handleBeautify = () => {
    setNodes((prev) => beautifyCanvasLayout(direction, prev, edges));
    setEdges((prev) => prev.map((ed) => ({ ...ed, routing: edgeRouting })));
    setAlignmentGuides({ x: null, y: null });
  };

  const handleExportSvg = () => {
    let svgContent = previewSvg;
    if (isCanvasMode) {
      svgContent = renderCanvasToSvg(
        { direction, edgeRouting, nodes, edges },
        { isDark: colorMode === 'dark', idPrefix: 'mojian-export' }
      );
    }
    if (!svgContent) return;
    triggerFileDownload(`mojian-${selectedType}.svg`, svgContent, 'image/svg+xml;charset=utf-8');
  };

  return (
    <motion.div
      role="dialog"
      aria-modal="true"
      aria-labelledby="graphical-diagram-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-5 bg-black/55 backdrop-blur-xs"
    >
        <motion.div
          initial={{ y: 28, opacity: 0, scale: 0.98 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={{ y: 24, opacity: 0, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          className="w-full sm:max-w-6xl h-[92vh] sm:h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl"
          style={{
            backgroundColor: 'var(--md-bg)',
            border: '1px solid var(--md-border)',
            color: 'var(--md-text)',
          }}
        >
        {/* Top Bar */}
        <div
          className="flex items-center justify-between gap-2 sm:gap-4 px-4 sm:px-5 py-2.5 sm:py-3 shrink-0"
          style={{ borderBottom: '1px solid var(--md-border)' }}
        >
          <div className="min-w-0">
            <h2 id="graphical-diagram-title" className="text-sm sm:text-base font-semibold truncate">
              图形化图表编辑器
            </h2>
            <p className="hidden sm:block text-xs mt-0.5" style={{ color: 'var(--md-muted)' }}>
              {isCanvasMode
                ? '直接拖拽节点、双击空白新建、点击「连线工具」连接箭头，无需手写 Mermaid 代码'
                : rawFlowchartMode
                  ? '该拓扑图包含子图 (subgraph) 或高级语法，已自动使用无损源码与实时渲染预览模式'
                  : '可视化添加与编辑元素，右侧实时呈现图表并一键嵌入文档'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowCodeDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg cursor-pointer whitespace-nowrap"
              style={{
                backgroundColor: showCodeDrawer ? 'var(--md-surface-alt)' : 'var(--md-surface)',
                border: '1px solid var(--md-border)',
                color: 'var(--md-text)',
              }}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{showCodeDrawer ? '隐藏代码' : '查看源码'}</span>
              <span className="sm:hidden">源码</span>
            </button>
            <button
              type="button"
              onClick={handleExportSvg}
              aria-label="导出 SVG"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs rounded-lg cursor-pointer whitespace-nowrap"
              style={{
                backgroundColor: 'var(--md-surface)',
                border: '1px solid var(--md-border)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">导出 SVG</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭图形化图表编辑器"
              className="p-1.5 sm:p-2 rounded-lg cursor-pointer hover:opacity-75"
              style={{ color: 'var(--md-muted)' }}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Diagram Type Selector & Canvas Tools (stacked cleanly on mobile so 折线/连线 tools are immediately visible) */}
        <div
          className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-1.5 lg:gap-3 px-3 sm:px-5 py-2 shrink-0"
          style={{
            backgroundColor: 'var(--md-surface)',
            borderBottom: '1px solid var(--md-border)',
          }}
        >
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            {DIAGRAM_TEMPLATES.map((tpl) => {
              const active = selectedType === tpl.type;
              return (
                <button
                  key={tpl.type}
                  type="button"
                  onClick={() => handleSelectDiagramType(tpl.type)}
                  className="px-2.5 sm:px-3 py-1 sm:py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--md-bg)' : 'transparent',
                    color: active ? 'var(--md-accent)' : 'var(--md-muted)',
                    border: active ? '1px solid var(--md-border)' : '1px solid transparent',
                  }}
                >
                  {tpl.label}
                </button>
              );
            })}
          </div>

          {/* Direct Canvas Tools for Flowchart */}
          {isCanvasMode && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              <button
                type="button"
                onClick={() => {
                  setTool('select');
                  setConnectSourceId(null);
                }}
                aria-pressed={tool === 'select'}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: tool === 'select' ? 'var(--md-accent)' : 'var(--md-bg)',
                  color: tool === 'select' ? '#FFFFFF' : 'var(--md-text)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                拖拽选择
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool((curr) => (curr === 'marquee' ? 'select' : 'marquee'));
                  setConnectSourceId(null);
                }}
                aria-pressed={tool === 'marquee'}
                title="框选或依次点选多个节点，一起拖动位置"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: tool === 'marquee' ? 'var(--md-accent)' : 'var(--md-bg)',
                  color: tool === 'marquee' ? '#FFFFFF' : 'var(--md-text)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <BoxSelect className="w-3.5 h-3.5" />
                框选多选
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool('connect');
                  setConnectSourceId(null);
                }}
                aria-pressed={tool === 'connect'}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: tool === 'connect' ? 'var(--md-accent)' : 'var(--md-bg)',
                  color: tool === 'connect' ? '#FFFFFF' : 'var(--md-text)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <Link2 className="w-3.5 h-3.5" />
                连线工具
              </button>
              <button
                type="button"
                onClick={() => handleAddNode()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                  color: 'var(--md-accent)',
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                添加节点
              </button>
              <button
                type="button"
                onClick={handleBeautify}
                title="自动分层、中心对齐节点并拉直连接箭头"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-accent)',
                  color: 'var(--md-accent)',
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                一键美化
              </button>
              <button
                type="button"
                onClick={() => handleAutoLayout(direction === 'LR' ? 'TD' : 'LR')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                {direction === 'LR' ? '切换纵向' : '切换横向'}
              </button>
              {/* Global Edge Routing Selector (折线 / 直线 / 曲线) */}
              <div
                className="inline-flex items-center p-0.5 rounded-md shrink-0"
                role="group"
                aria-label="连线路径模式"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  border: '1px solid var(--md-border)',
                }}
              >
                {(
                  [
                    { id: 'orthogonal', label: '折线' },
                    { id: 'straight', label: '直线' },
                    { id: 'curved', label: '曲线' },
                  ] as Array<{ id: EdgeRouting; label: string }>
                ).map((mode) => {
                  const active = edgeRouting === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setEdgeRouting(mode.id);
                        setEdges((prev) => prev.map((ed) => ({ ...ed, routing: mode.id })));
                      }}
                      className="px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer transition-colors whitespace-nowrap"
                      style={{
                        backgroundColor: active ? 'var(--md-accent)' : 'transparent',
                        color: active ? '#FFFFFF' : 'var(--md-muted)',
                      }}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(1))))}
                aria-label="缩小画布"
                className="p-1.5 rounded-md cursor-pointer"
                style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(1))))}
                aria-label="放大画布"
                className="p-1.5 rounded-md cursor-pointer"
                style={{ backgroundColor: 'var(--md-bg)', border: '1px solid var(--md-border)' }}
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Main Workspace Body */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {isCanvasMode ? (
            <>
              {/* Direct Manipulation Interactive SVG Canvas (4-way auto-expanding, smooth mobile drag & marquee multi-select) */}
              <div
                ref={canvasScrollRef}
                className="flex-1 relative overflow-auto select-none overscroll-contain"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  backgroundImage:
                    'radial-gradient(var(--md-border) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                {tool === 'connect' && (
                  <div
                    className="sticky top-3 left-3 z-10 inline-block px-3 py-1.5 rounded-lg text-xs font-medium shadow-sm pointer-events-none"
                    style={{
                      backgroundColor: 'var(--md-accent)',
                      color: '#FFFFFF',
                    }}
                  >
                    {connectSourceId
                      ? '请点击目标节点完成连线（再次点击原节点取消）'
                      : '连线模式：先点击起点节点，再点击终点节点'}
                  </div>
                )}

                {tool === 'marquee' && (
                  <div
                    className="sticky top-3 left-3 z-10 inline-block px-3 py-1.5 rounded-lg text-xs font-medium shadow-sm pointer-events-none"
                    style={{
                      backgroundColor: 'var(--md-accent)',
                      color: '#FFFFFF',
                    }}
                  >
                    {selectedNodeIds.length > 0
                      ? `已选 ${selectedNodeIds.length} 个节点：按住任意已选节点即可一起拖动`
                      : '框选多选：在画布拖出选框，或依次点击多个节点'}
                  </div>
                )}

                <svg
                  ref={svgRef}
                  data-testid="graphical-diagram-canvas"
                  data-canvas-min-x={canvasBounds.minX}
                  data-canvas-min-y={canvasBounds.minY}
                  data-selected-count={selectedNodeIds.length}
                  width={canvasBounds.width * zoom}
                  height={canvasBounds.height * zoom}
                  onPointerDown={handleSvgPointerDown}
                  onClick={(e) => {
                    if (performance.now() < suppressCanvasClickUntilRef.current) {
                      return;
                    }
                    if (e.target !== svgRef.current) {
                      return;
                    }
                    setSelectedNodeIds([]);
                    setSelectedEdgeId(null);
                  }}
                  onDoubleClick={(e) => {
                    if (e.target !== svgRef.current) return;
                    const pt = getSvgCoords(e.clientX, e.clientY);
                    handleAddNode(Math.round(pt.x - 70), Math.round(pt.y - 27));
                  }}
                  className={`block ${tool === 'marquee' ? 'cursor-crosshair' : 'cursor-default'}`}
                  style={{ touchAction: 'none' }}
                >
                  <defs>
                    <marker
                      id="mojian-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor" />
                    </marker>
                  </defs>

                  <g transform={`scale(${zoom}) translate(${-canvasBounds.minX}, ${-canvasBounds.minY})`}>
                    {/* Magnetic center-line alignment guides while dragging */}
                    {alignmentGuides.x !== null && (
                      <line
                        x1={alignmentGuides.x}
                        y1={canvasBounds.minY}
                        x2={alignmentGuides.x}
                        y2={canvasBounds.minY + canvasBounds.height}
                        stroke="var(--md-accent)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                        opacity={0.7}
                        style={{ pointerEvents: 'none' }}
                      />
                    )}
                    {alignmentGuides.y !== null && (
                      <line
                        x1={canvasBounds.minX}
                        y1={alignmentGuides.y}
                        x2={canvasBounds.minX + canvasBounds.width}
                        y2={alignmentGuides.y}
                        stroke="var(--md-accent)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                        opacity={0.7}
                        style={{ pointerEvents: 'none' }}
                      />
                    )}

                    {/* Multi-selection group bounding highlight */}
                    {groupSelectionBox && (
                      <rect
                        data-testid="batch-selection-box"
                        x={groupSelectionBox.x - 10}
                        y={groupSelectionBox.y - 10}
                        width={groupSelectionBox.width + 20}
                        height={groupSelectionBox.height + 20}
                        rx={12}
                        fill="var(--md-accent)"
                        fillOpacity={0.05}
                        stroke="var(--md-accent)"
                        strokeWidth={1.5}
                        strokeDasharray="6 4"
                        style={{ pointerEvents: 'none' }}
                      />
                    )}

                    {/* Render Edges (Orthogonal Polyline / Straight / Curved) */}
                    {renderedEdges.map(({ edge, activeRouting, geom }) => {
                      const isSel = selectedEdgeId === edge.id;

                      return (
                        <g
                          key={edge.id}
                          data-edge-id={edge.id}
                          data-edge-routing={activeRouting}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeIds([]);
                          }}
                          className="cursor-pointer"
                          style={{
                            color: isSel ? 'var(--md-accent)' : 'var(--md-muted)',
                          }}
                        >
                          <path
                            d={geom.d}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={16}
                          />
                          <path
                            d={geom.d}
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={edge.style === 'thick' ? 3 : isSel ? 2.5 : 1.75}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeDasharray={edge.style === 'dashed' ? '6 4' : undefined}
                            markerEnd="url(#mojian-arrow)"
                          />
                        </g>
                      );
                    })}

                    {/* Render Draggable Nodes */}
                    {nodes.map((node) => {
                      const w = getNodeWidth(node.label, node.shape);
                      const h = NODE_HEIGHT;
                      const isSel = selectedNodeSet.has(node.id) || connectSourceId === node.id;

                      return (
                        <g
                          key={node.id}
                          data-node-id={node.id}
                          data-node-x={node.x}
                          data-node-y={node.y}
                          data-selected={isSel ? 'true' : 'false'}
                          transform={`translate(${node.x}, ${node.y})`}
                          onPointerDown={(e) => handleNodePointerDown(e, node)}
                          onClick={(e) => e.stopPropagation()}
                          style={{ touchAction: 'none' }}
                          className={tool === 'connect' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}
                        >
                          {/* Generous invisible touch hit area so fingers grab nodes effortlessly on mobile */}
                          <rect
                            x={-8}
                            y={-8}
                            width={w + 16}
                            height={h + 16}
                            rx={14}
                            fill="transparent"
                          />
                          {isSel && (
                            <rect
                              x={-4}
                              y={-4}
                              width={w + 8}
                              height={h + 8}
                              rx={node.shape === 'pill' ? (h + 8) / 2 : 12}
                              fill="var(--md-accent)"
                              fillOpacity={0.08}
                              stroke="var(--md-accent)"
                              strokeWidth={1.25}
                              strokeDasharray={selectedNodeIds.length > 1 ? '4 3' : undefined}
                              style={{ pointerEvents: 'none' }}
                            />
                          )}
                          {node.shape === 'diamond' ? (
                            <polygon
                              points={`${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}`}
                              fill="var(--md-surface)"
                              stroke={isSel ? 'var(--md-accent)' : node.color}
                              strokeWidth={isSel ? 2.5 : 1.75}
                            />
                          ) : node.shape === 'database' ? (
                            <>
                              <rect
                                x={0}
                                y={7}
                                width={w}
                                height={h - 14}
                                rx={8}
                                fill="var(--md-surface)"
                                stroke={isSel ? 'var(--md-accent)' : node.color}
                                strokeWidth={isSel ? 2.5 : 1.75}
                              />
                              <ellipse
                                cx={w / 2}
                                cy={9}
                                rx={w / 2}
                                ry={7}
                                fill="var(--md-surface)"
                                stroke={isSel ? 'var(--md-accent)' : node.color}
                                strokeWidth={isSel ? 2.5 : 1.75}
                              />
                            </>
                          ) : (
                            <rect
                              x={0}
                              y={0}
                              width={w}
                              height={h}
                              rx={node.shape === 'pill' ? h / 2 : 10}
                              fill="var(--md-surface)"
                              stroke={isSel ? 'var(--md-accent)' : node.color}
                              strokeWidth={isSel ? 2.5 : 1.75}
                            />
                          )}

                          {(() => {
                            const lines = wrapCanvasNodeLabel(
                              node.label,
                              node.shape === 'diamond' ? w * 0.62 : w - 24
                            );
                            if (lines.length === 1) {
                              return (
                                <text
                                  x={w / 2}
                                  y={h / 2}
                                  textAnchor="middle"
                                  dominantBaseline="central"
                                  fontSize={13}
                                  fontWeight={500}
                                  fill="var(--md-text)"
                                  style={{ pointerEvents: 'none' }}
                                >
                                  {lines[0]}
                                </text>
                              );
                            }
                            return (
                              <text
                                x={w / 2}
                                y={h / 2 - 8}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize={12}
                                fontWeight={500}
                                fill="var(--md-text)"
                                style={{ pointerEvents: 'none' }}
                              >
                                <tspan x={w / 2}>{lines[0]}</tspan>
                                <tspan x={w / 2} dy={16}>
                                  {lines[1]}
                                </tspan>
                              </text>
                            );
                          })()}
                        </g>
                      );
                    })}

                    {/* Render Edge Labels on Top Layer so they are never occluded by nodes */}
                    {renderedEdges.map(({ edge, geom }) => {
                      if (!edge.label) return null;
                      const labelW =
                        Math.round(
                          Array.from(edge.label).reduce(
                            (acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 11.5 : 7),
                            0
                          )
                        ) + 16;
                      return (
                        <g
                          key={`lbl-${edge.id}`}
                          transform={`translate(${geom.labelX}, ${geom.labelY})`}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeIds([]);
                          }}
                          className="cursor-pointer"
                        >
                          <rect
                            x={-labelW / 2}
                            y={-11}
                            width={labelW}
                            height={22}
                            rx={6}
                            fill="var(--md-bg)"
                            stroke="var(--md-border)"
                          />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={11}
                            fill="var(--md-text)"
                          >
                            {edge.label}
                          </text>
                        </g>
                      );
                    })}

                    {/* Live Marquee Selection Box */}
                    {marqueeRect && (
                      <rect
                        data-testid="marquee-box"
                        x={Math.min(marqueeRect.x1, marqueeRect.x2)}
                        y={Math.min(marqueeRect.y1, marqueeRect.y2)}
                        width={Math.abs(marqueeRect.x2 - marqueeRect.x1)}
                        height={Math.abs(marqueeRect.y2 - marqueeRect.y1)}
                        rx={4}
                        fill="var(--md-accent)"
                        fillOpacity={0.14}
                        stroke="var(--md-accent)"
                        strokeWidth={1.5}
                        strokeDasharray="5 3"
                        style={{ pointerEvents: 'none' }}
                      />
                    )}
                  </g>
                </svg>
              </div>

              {/* Right Property Inspector Panel */}
              <div
                className="w-full max-h-[34%] lg:max-h-none lg:w-72 p-3 lg:p-4 overflow-y-auto shrink-0 space-y-3 lg:space-y-4"
                style={{
                  backgroundColor: 'var(--md-surface)',
                  borderLeft: '1px solid var(--md-border)',
                  borderTop: '1px solid var(--md-border)',
                }}
              >
                {selectedNodes.length >= 2 ? (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">
                        已选中 {selectedNodes.length} 个节点
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteNodes(selectedNodeIds)}
                        aria-label="批量删除选中节点"
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-red-500 rounded-lg cursor-pointer hover:opacity-80"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        批量删除
                      </button>
                    </div>

                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--md-muted)' }}>
                      直接按住任意已选中节点即可整体拖动位置，画布边缘会自动拓展。
                    </p>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        批量对齐
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setNodes((prev) => alignSelectedNodes(prev, selectedNodeSet, 'centerX'))
                          }
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs rounded-lg cursor-pointer"
                          style={{
                            backgroundColor: 'var(--md-bg)',
                            border: '1px solid var(--md-border)',
                          }}
                        >
                          <AlignHorizontalJustifyCenter className="w-3.5 h-3.5" />
                          垂直居中
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setNodes((prev) => alignSelectedNodes(prev, selectedNodeSet, 'centerY'))
                          }
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs rounded-lg cursor-pointer"
                          style={{
                            backgroundColor: 'var(--md-bg)',
                            border: '1px solid var(--md-border)',
                          }}
                        >
                          <AlignVerticalJustifyCenter className="w-3.5 h-3.5" />
                          水平对齐
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        批量修改图形
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: 'rect', label: '矩形步骤' },
                            { id: 'pill', label: '胶囊起止' },
                            { id: 'diamond', label: '菱形判断' },
                            { id: 'database', label: '数据库' },
                          ] as Array<{ id: NodeShape; label: string }>
                        ).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() =>
                              setNodes((prev) =>
                                prev.map((n) =>
                                  selectedNodeSet.has(n.id) ? { ...n, shape: s.id } : n
                                )
                              )
                            }
                            className="px-2.5 py-1.5 text-xs rounded-lg cursor-pointer"
                            style={{
                              backgroundColor: 'var(--md-bg)',
                              color: 'var(--md-text)',
                              border: '1px solid var(--md-border)',
                            }}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        批量修改边框色
                      </span>
                      <div className="flex items-center gap-2">
                        {NODE_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            aria-label={`批量节点颜色 ${c.label}`}
                            onClick={() =>
                              setNodes((prev) =>
                                prev.map((n) =>
                                  selectedNodeSet.has(n.id) ? { ...n, color: c.hex } : n
                                )
                              )
                            }
                            className="w-6 h-6 rounded-full cursor-pointer"
                            style={{ backgroundColor: c.hex }}
                          />
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedNodeIds([])}
                      className="w-full py-1.5 text-xs rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-muted)',
                      }}
                    >
                      取消多选
                    </button>
                  </div>
                ) : selectedNode ? (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">节点属性 ({selectedNode.id})</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteNodes([selectedNode.id])}
                        aria-label="删除选中节点"
                        className="p-1 text-red-500 rounded cursor-pointer hover:opacity-80"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        节点文字
                      </span>
                      <input
                        type="text"
                        value={selectedNode.label}
                        onChange={(e) =>
                          setNodes((prev) =>
                            prev.map((n) =>
                              n.id === selectedNode.id ? { ...n, label: e.target.value } : n
                            )
                          )
                        }
                        className="w-full px-3 py-1.5 text-xs rounded-lg outline-none"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                          color: 'var(--md-text)',
                        }}
                      />
                    </label>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        节点图形
                      </span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: 'rect', label: '矩形步骤' },
                            { id: 'pill', label: '胶囊起止' },
                            { id: 'diamond', label: '菱形判断' },
                            { id: 'database', label: '数据库' },
                          ] as Array<{ id: NodeShape; label: string }>
                        ).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() =>
                              setNodes((prev) =>
                                prev.map((n) =>
                                  n.id === selectedNode.id ? { ...n, shape: s.id } : n
                                )
                              )
                            }
                            className="px-2.5 py-1.5 text-xs rounded-lg cursor-pointer"
                            style={{
                              backgroundColor:
                                selectedNode.shape === s.id ? 'var(--md-accent)' : 'var(--md-bg)',
                              color: selectedNode.shape === s.id ? '#FFFFFF' : 'var(--md-text)',
                              border: '1px solid var(--md-border)',
                            }}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        边框强调色
                      </span>
                      <div className="flex items-center gap-2">
                        {NODE_COLORS.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            aria-label={`节点颜色 ${c.label}`}
                            onClick={() =>
                              setNodes((prev) =>
                                prev.map((n) =>
                                  n.id === selectedNode.id ? { ...n, color: c.hex } : n
                                )
                              )
                            }
                            className="w-6 h-6 rounded-full cursor-pointer"
                            style={{
                              backgroundColor: c.hex,
                              outline:
                                selectedNode.color === c.hex ? '2px solid var(--md-text)' : 'none',
                              outlineOffset: '2px',
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                ) : selectedEdge ? (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">连线属性</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEdges((prev) => prev.filter((e) => e.id !== selectedEdge.id));
                          setSelectedEdgeId(null);
                        }}
                        aria-label="删除选中连线"
                        className="p-1 text-red-500 rounded cursor-pointer hover:opacity-80"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        连线标注文字
                      </span>
                      <input
                        type="text"
                        value={selectedEdge.label}
                        placeholder="如：是 / 否 / 触发..."
                        onChange={(e) =>
                          setEdges((prev) =>
                            prev.map((edge) =>
                              edge.id === selectedEdge.id
                                ? { ...edge, label: e.target.value }
                                : edge
                            )
                          )
                        }
                        className="w-full px-3 py-1.5 text-xs rounded-lg outline-none"
                        style={{
                          backgroundColor: 'var(--md-bg)',
                          border: '1px solid var(--md-border)',
                          color: 'var(--md-text)',
                        }}
                      />
                    </label>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        线条样式
                      </span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'solid', label: '实线' },
                            { id: 'dashed', label: '虚线' },
                            { id: 'thick', label: '粗箭头' },
                          ] as Array<{ id: EdgeStyle; label: string }>
                        ).map((st) => (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() =>
                              setEdges((prev) =>
                                prev.map((edge) =>
                                  edge.id === selectedEdge.id ? { ...edge, style: st.id } : edge
                                )
                              )
                            }
                            className="py-1.5 text-xs rounded-lg cursor-pointer"
                            style={{
                              backgroundColor:
                                selectedEdge.style === st.id ? 'var(--md-accent)' : 'var(--md-bg)',
                              color: selectedEdge.style === st.id ? '#FFFFFF' : 'var(--md-text)',
                              border: '1px solid var(--md-border)',
                            }}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-[11px]" style={{ color: 'var(--md-muted)' }}>
                        连线路径
                      </span>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'orthogonal', label: '直角折线' },
                            { id: 'straight', label: '直线' },
                            { id: 'curved', label: '平滑曲线' },
                          ] as Array<{ id: EdgeRouting; label: string }>
                        ).map((rt) => {
                          const currentRouting = selectedEdge.routing || edgeRouting;
                          return (
                            <button
                              key={rt.id}
                              type="button"
                              onClick={() =>
                                setEdges((prev) =>
                                  prev.map((edge) =>
                                    edge.id === selectedEdge.id ? { ...edge, routing: rt.id } : edge
                                  )
                                )
                              }
                              className="py-1.5 text-xs rounded-lg cursor-pointer"
                              style={{
                                backgroundColor:
                                  currentRouting === rt.id ? 'var(--md-accent)' : 'var(--md-bg)',
                                color: currentRouting === rt.id ? '#FFFFFF' : 'var(--md-text)',
                                border: '1px solid var(--md-border)',
                              }}
                            >
                              {rt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 text-xs" style={{ color: 'var(--md-muted)' }}>
                    <p className="font-medium" style={{ color: 'var(--md-text)' }}>
                      画布操作提示
                    </p>
                    <p>1. 点击并拖动任意节点可自由排版。</p>
                    <p>2. 双击画布空白处可直接创建新节点。</p>
                    <p>3. 切换到「连线工具」依次点击两个节点即可建立箭头关系。</p>
                    <p>4. 点击任意节点或连线即可在此修改文字、形状与线条样式。</p>
                  </div>
                )}

                {showCodeDrawer && (
                  <div className="pt-3" style={{ borderTop: '1px solid var(--md-border)' }}>
                    <div className="text-[11px] font-medium mb-1.5" style={{ color: 'var(--md-muted)' }}>
                      自动生成的标准 Mermaid 代码
                    </div>
                    <pre
                      className="p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed"
                      style={{
                        backgroundColor: 'var(--md-bg)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      {generatedMermaidCode}
                    </pre>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Graphical Builders + Live SVG Preview for Sequence, Pie, Mindmap, Gantt, Class, ER, State */
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x overflow-y-auto" style={{ borderColor: 'var(--md-border)' }}>
              <div className="p-4 flex flex-col gap-3 overflow-y-auto">
                {selectedType === 'sequence' ? (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">参与角色</span>
                        <button
                          type="button"
                          onClick={() => setSeqActors((prev) => [...prev, `服务 ${prev.length + 1}`])}
                          className="inline-flex items-center gap-1 text-xs cursor-pointer"
                          style={{ color: 'var(--md-accent)' }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          添加角色
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {seqActors.map((actor, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg"
                            style={{
                              backgroundColor: 'var(--md-surface)',
                              border: '1px solid var(--md-border)',
                            }}
                          >
                            <input
                              type="text"
                              value={actor}
                              aria-label={`时序图角色 ${idx + 1}`}
                              onChange={(e) => {
                                const oldName = seqActors[idx];
                                const nextName = e.target.value;
                                setSeqActors((prev) =>
                                  prev.map((a, i) => (i === idx ? nextName : a))
                                );
                                setSeqMessages((prev) =>
                                  prev.map((m) => ({
                                    ...m,
                                    from: m.from === oldName ? nextName : m.from,
                                    to: m.to === oldName ? nextName : m.to,
                                  }))
                                );
                              }}
                              className="w-28 bg-transparent text-xs outline-none"
                            />
                            {seqActors.length > 2 && (
                              <button
                                type="button"
                                aria-label={`删除角色 ${actor}`}
                                onClick={() => {
                                  const removedName = seqActors[idx];
                                  const remaining = seqActors.filter((_, i) => i !== idx);
                                  const fallbackActor = remaining[0] || '';
                                  setSeqActors(remaining);
                                  setSeqMessages((prev) =>
                                    prev
                                      .filter((m) => !(m.from === removedName && m.to === removedName))
                                      .map((m) => ({
                                        ...m,
                                        from: m.from === removedName ? fallbackActor : m.from,
                                        to: m.to === removedName ? fallbackActor : m.to,
                                      }))
                                  );
                                }}
                                className="text-xs cursor-pointer hover:text-red-500"
                                style={{ color: 'var(--md-muted)' }}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--md-border)' }}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">交互消息序列</span>
                        <button
                          type="button"
                          onClick={() =>
                            setSeqMessages((prev) => [
                              ...prev,
                              {
                                id: `m${Date.now()}`,
                                from: seqActors[0] || '角色1',
                                to: seqActors[1] || seqActors[0] || '角色2',
                                text: '新交互步骤',
                                dashed: false,
                              },
                            ])
                          }
                          className="inline-flex items-center gap-1 text-xs cursor-pointer"
                          style={{ color: 'var(--md-accent)' }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          添加消息
                        </button>
                      </div>

                      {seqMessages.map((msg, idx) => (
                        <div
                          key={msg.id}
                          className="grid grid-cols-12 gap-1.5 items-center p-2 rounded-lg"
                          style={{
                            backgroundColor: 'var(--md-surface)',
                            border: '1px solid var(--md-border)',
                          }}
                        >
                          <select
                            aria-label={`消息 ${idx + 1} 发起方`}
                            value={msg.from}
                            onChange={(e) =>
                              setSeqMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id ? { ...m, from: e.target.value } : m
                                )
                              )
                            }
                            className="col-span-3 text-xs bg-transparent outline-none"
                          >
                            {seqActors.map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                          </select>
                          <ArrowRight className="col-span-1 w-3.5 h-3.5 mx-auto" style={{ color: 'var(--md-muted)' }} />
                          <select
                            aria-label={`消息 ${idx + 1} 接收方`}
                            value={msg.to}
                            onChange={(e) =>
                              setSeqMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id ? { ...m, to: e.target.value } : m
                                )
                              )
                            }
                            className="col-span-3 text-xs bg-transparent outline-none"
                          >
                            {seqActors.map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={msg.text}
                            aria-label={`消息 ${idx + 1} 内容`}
                            onChange={(e) =>
                              setSeqMessages((prev) =>
                                prev.map((m) =>
                                  m.id === msg.id ? { ...m, text: e.target.value } : m
                                )
                              )
                            }
                            className="col-span-4 px-2 py-1 text-xs rounded outline-none"
                            style={{
                              backgroundColor: 'var(--md-bg)',
                              border: '1px solid var(--md-border)',
                            }}
                          />
                          <button
                            type="button"
                            aria-label={`删除第 ${idx + 1} 条消息`}
                            onClick={() =>
                              setSeqMessages((prev) => prev.filter((m) => m.id !== msg.id))
                            }
                            className="col-span-1 flex justify-center cursor-pointer hover:text-red-500"
                            style={{ color: 'var(--md-muted)' }}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                ) : selectedType === 'pie' ? (
                  <div className="space-y-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">饼图标题</span>
                      <input
                        type="text"
                        value={pieTitle}
                        onChange={(e) => setPieTitle(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs rounded-lg outline-none"
                        style={{
                          backgroundColor: 'var(--md-surface)',
                          border: '1px solid var(--md-border)',
                        }}
                      />
                    </label>
                    {pieSlices.map((slice, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={slice.label}
                          onChange={(e) =>
                            setPieSlices((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, label: e.target.value } : s))
                            )
                          }
                          className="col-span-7 px-2.5 py-1.5 text-xs rounded-lg outline-none"
                          style={{
                            backgroundColor: 'var(--md-surface)',
                            border: '1px solid var(--md-border)',
                          }}
                        />
                        <input
                          type="number"
                          min={1}
                          value={slice.value}
                          onChange={(e) =>
                            setPieSlices((prev) =>
                              prev.map((s, i) =>
                                i === idx ? { ...s, value: Number(e.target.value) || 1 } : s
                              )
                            )
                          }
                          className="col-span-4 px-2.5 py-1.5 text-xs rounded-lg outline-none tabular-nums"
                          style={{
                            backgroundColor: 'var(--md-surface)',
                            border: '1px solid var(--md-border)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setPieSlices((prev) => prev.filter((_, i) => i !== idx))}
                          className="col-span-1 flex justify-center cursor-pointer hover:text-red-500"
                          style={{ color: 'var(--md-muted)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPieSlices((prev) => [...prev, { label: '新分类', value: 15 }])}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      添加分类
                    </button>
                  </div>
                ) : (
                  <>
                    {selectedType === 'flowchart' && rawFlowchartMode && (
                      <div
                        className="px-3 py-2 rounded-lg text-[11px] leading-relaxed"
                        style={{
                          backgroundColor: 'var(--md-surface)',
                          border: '1px solid var(--md-border)',
                          color: 'var(--md-muted)',
                        }}
                      >
                        检测到包含 <code className="font-mono">subgraph</code> 子图或双向连线等高级架构拓扑语法，已自动采用无损源码与实时渲染预览，防止画布降级破坏分层结构。
                      </div>
                    )}
                    <textarea
                      value={rawCode}
                      onChange={(e) => setRawCode(e.target.value)}
                      aria-label="图表结构定义"
                      spellCheck={false}
                      className="flex-1 w-full min-h-[280px] p-3 text-xs font-mono leading-relaxed rounded-xl outline-none resize-none"
                      style={{
                        backgroundColor: 'var(--md-surface)',
                        border: '1px solid var(--md-border)',
                        color: 'var(--md-text)',
                      }}
                    />
                  </>
                )}

                {showCodeDrawer && (selectedType === 'sequence' || selectedType === 'pie') && (
                  <pre
                    className="p-2.5 rounded-lg text-[11px] font-mono overflow-x-auto"
                    style={{
                      backgroundColor: 'var(--md-surface)',
                      border: '1px solid var(--md-border)',
                    }}
                  >
                    {generatedMermaidCode}
                  </pre>
                )}
              </div>

              {/* Right Live Rendered SVG Preview */}
              <div
                className="p-4 flex flex-col"
                style={{ backgroundColor: 'var(--md-surface)' }}
              >
                <span className="text-xs font-medium mb-2.5" style={{ color: 'var(--md-muted)' }}>
                  实时图形预览
                </span>
                <div
                  data-testid="diagram-builder-preview"
                  className="flex-1 flex items-center justify-center rounded-xl p-4 overflow-auto"
                  style={{
                    backgroundColor: 'var(--md-bg)',
                    border: '1px solid var(--md-border)',
                  }}
                >
                  {previewError ? (
                    <div className="text-xs font-mono text-red-500 whitespace-pre-wrap">{previewError}</div>
                  ) : previewSvg ? (
                    <div
                      className="max-w-full [&>svg]:max-w-full [&>svg]:h-auto"
                      dangerouslySetInnerHTML={{ __html: sanitizeSvgHtml(previewSvg) }}
                    />
                  ) : (
                    <span className="text-xs" style={{ color: 'var(--md-muted)' }}>
                      正在生成图表...
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-3 px-5 py-3 shrink-0"
          style={{ borderTop: '1px solid var(--md-border)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg cursor-pointer"
            style={{
              backgroundColor: 'var(--md-surface)',
              border: '1px solid var(--md-border)',
            }}
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(computeCurrentMermaidCode());
              onClose();
            }}
            disabled={!isCanvasMode && Boolean(previewError)}
            className="px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--md-accent)' }}
          >
            {isEditingExisting ? '更新文档中的图表' : '插入到当前文档'}
          </button>
        </div>
        </motion.div>
      </motion.div>
  );
};
