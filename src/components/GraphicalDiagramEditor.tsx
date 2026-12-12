import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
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
  autoLayoutNodes,
  beautifyCanvasLayout,
  computeEdgePath,
  createDefaultCanvasState,
  getNodeWidth,
  parseMermaidToCanvas,
  serializeCanvasToMermaid,
  snapNodeToAlignmentGuides,
  type CanvasEdge,
  type CanvasNode,
  type EdgeRouting,
  type EdgeStyle,
  type NodeShape,
} from '../utils/diagramCanvasModel';

let diagramMermaidPromise: Promise<typeof import('mermaid')> | null = null;
function loadMermaid() {
  if (!diagramMermaidPromise) {
    diagramMermaidPromise = import('mermaid');
  }
  return diagramMermaidPromise;
}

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
  const [showCodeDrawer, setShowCodeDrawer] = useState(false);

  // Interactive Graphical Canvas State (Flowchart / Architecture)
  const [direction, setDirection] = useState<'LR' | 'TD'>('LR');
  const [edgeRouting, setEdgeRouting] = useState<EdgeRouting>('orthogonal');
  const [nodes, setNodes] = useState<CanvasNode[]>(() => createDefaultCanvasState().nodes);
  const [edges, setEdges] = useState<CanvasEdge[]>(() => createDefaultCanvasState().edges);
  const [tool, setTool] = useState<'select' | 'connect'>('select');
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>('N1');
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [dragState, setDragState] = useState<{
    nodeId: string;
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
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

  // Hydrate when opening an existing diagram from the live Markdown document
  useEffect(() => {
    if (!open) return;
    setShowCodeDrawer(false);
    setTool('select');
    setConnectSourceId(null);
    setZoom(typeof window !== 'undefined' && window.innerWidth < 768 ? 0.65 : 1);

    if (initialCode && initialCode.trim()) {
      const trimmed = initialCode.trim();
      const parsedCanvas = parseMermaidToCanvas(trimmed);
      if (parsedCanvas) {
        setSelectedType('flowchart');
        setDirection(parsedCanvas.direction);
        setEdgeRouting(parsedCanvas.edgeRouting || 'orthogonal');
        setNodes(parsedCanvas.nodes);
        setEdges(parsedCanvas.edges);
        setSelectedNodeId(parsedCanvas.nodes[0]?.id || null);
        setSelectedEdgeId(null);
        return;
      }

      if (trimmed.startsWith('sequenceDiagram')) {
        setSelectedType('sequence');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('mindmap')) {
        setSelectedType('mindmap');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('gantt')) {
        setSelectedType('gantt');
        setRawCode(trimmed);
      } else if (trimmed.startsWith('pie')) {
        setSelectedType('pie');
        setRawCode(trimmed);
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
      setDirection(def.direction);
      setEdgeRouting(def.edgeRouting || 'orthogonal');
      setNodes(def.nodes);
      setEdges(def.edges);
      setSelectedNodeId(def.nodes[0]?.id || null);
      setSelectedEdgeId(null);
    }
  }, [open, initialCode]);

  // Compute live Mermaid code from the active graphical model
  const generatedMermaidCode = useMemo(() => {
    if (selectedType === 'flowchart') {
      return serializeCanvasToMermaid({ direction, edgeRouting, nodes, edges });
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
  }, [selectedType, direction, edgeRouting, nodes, edges, seqActors, seqMessages, pieTitle, pieSlices, rawCode]);

  // Render Mermaid SVG for non-canvas modes (Sequence / Pie / Mindmap / Gantt / Class / ER / State)
  useEffect(() => {
    if (!open || selectedType === 'flowchart') return;
    let cancelled = false;

    const timer = window.setTimeout(async () => {
      try {
        const { default: mermaid } = await loadMermaid();
        if (cancelled) return;
        mermaid.initialize({
          startOnLoad: false,
          theme: colorMode === 'dark' ? 'dark' : 'neutral',
          securityLevel: 'strict',
          fontFamily: "'Plus Jakarta Sans', 'Noto Sans SC', sans-serif",
        });
        const id = `mojian-graph-preview-${++graphPreviewSeq}`;
        const { svg } = await mermaid.render(id, generatedMermaidCode.trim());
        if (!cancelled) {
          setPreviewSvg(svg);
          setPreviewError('');
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : '图表渲染失败');
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, selectedType, generatedMermaidCode, colorMode]);

  if (!open) return null;

  const selectedNode = nodes.find((n) => n.id === selectedNodeId) || null;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) || null;

  const handleSelectDiagramType = (type: DiagramType) => {
    setSelectedType(type);
    const tpl = DIAGRAM_TEMPLATES.find((t) => t.type === type);
    if (tpl && type !== 'flowchart' && type !== 'sequence' && type !== 'pie') {
      setRawCode(tpl.code);
    }
  };

  // Interactive SVG Canvas handlers
  const getSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 100, y: 100 };
    const rect = svg.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top) / zoom,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent, node: CanvasNode) => {
    e.stopPropagation();

    if (tool === 'connect') {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
        setSelectedNodeId(node.id);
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
        setSelectedNodeId(null);
        setConnectSourceId(null);
      } else {
        setConnectSourceId(null);
      }
      return;
    }

    // Prevent mobile touch scroll hijack and lock pointer to SVG canvas for smooth drag
    e.preventDefault();
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }

    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    const pt = getSvgCoords(e.clientX, e.clientY);
    setDragState({
      nodeId: node.id,
      pointerId: e.pointerId,
      offsetX: pt.x - node.x,
      offsetY: pt.y - node.y,
    });
  };

  const handleCanvasPointerMove = (e: React.PointerEvent) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    const pt = getSvgCoords(e.clientX, e.clientY);
    const candidateX = Math.max(20, pt.x - dragState.offsetX);
    const candidateY = Math.max(20, pt.y - dragState.offsetY);

    setNodes((prev) => {
      const dragged = prev.find((n) => n.id === dragState.nodeId);
      if (!dragged) return prev;
      const snapped = snapNodeToAlignmentGuides(dragged, candidateX, candidateY, prev, 10);
      setAlignmentGuides({ x: snapped.guideX, y: snapped.guideY });
      return prev.map((n) =>
        n.id === dragState.nodeId ? { ...n, x: snapped.x, y: snapped.y } : n
      );
    });
  };

  const handleCanvasPointerUp = (e?: React.PointerEvent) => {
    if (e && dragState && e.pointerId !== dragState.pointerId) return;
    if (dragState) {
      try {
        if (svgRef.current?.hasPointerCapture(dragState.pointerId)) {
          svgRef.current.releasePointerCapture(dragState.pointerId);
        }
      } catch {
        // Ignore if already released
      }
    }
    setDragState(null);
    setAlignmentGuides({ x: null, y: null });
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
    setSelectedNodeId(id);
    setSelectedEdgeId(null);
    setTool('select');
  };

  const handleDeleteNode = (nodeId: string) => {
    setNodes((prev) => prev.filter((n) => n.id !== nodeId));
    setEdges((prev) => prev.filter((e) => e.from !== nodeId && e.to !== nodeId));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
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
    if (selectedType === 'flowchart' && svgRef.current) {
      const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgContent = clone.outerHTML;
    }
    if (!svgContent) return;
    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mojian-${selectedType}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AnimatePresence>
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
              {selectedType === 'flowchart'
                ? '直接拖拽节点、双击空白新建、点击「连线工具」连接箭头，无需手写 Mermaid 代码'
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
          {selectedType === 'flowchart' && (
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
          {selectedType === 'flowchart' ? (
            <>
              {/* Direct Manipulation Interactive SVG Canvas */}
              <div
                className="flex-1 relative overflow-auto select-none"
                style={{
                  backgroundColor: 'var(--md-bg)',
                  backgroundImage:
                    'radial-gradient(var(--md-border) 1px, transparent 1px)',
                  backgroundSize: '20px 20px',
                }}
              >
                {tool === 'connect' && (
                  <div
                    className="absolute top-3 left-3 z-10 px-3 py-1.5 rounded-lg text-xs font-medium shadow-sm"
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

                <svg
                  ref={svgRef}
                  data-testid="graphical-diagram-canvas"
                  width={Math.max(960, ...nodes.map((n) => n.x + 260)) * zoom}
                  height={Math.max(520, ...nodes.map((n) => n.y + 160)) * zoom}
                  onPointerMove={handleCanvasPointerMove}
                  onPointerUp={handleCanvasPointerUp}
                  onPointerCancel={handleCanvasPointerUp}
                  onPointerLeave={(e) => {
                    if (e.pointerType === 'mouse' && !svgRef.current?.hasPointerCapture(e.pointerId)) {
                      handleCanvasPointerUp(e);
                    }
                  }}
                  onClick={() => {
                    setSelectedNodeId(null);
                    setSelectedEdgeId(null);
                  }}
                  onDoubleClick={(e) => {
                    const pt = getSvgCoords(e.clientX, e.clientY);
                    handleAddNode(Math.round(pt.x - 70), Math.round(pt.y - 27));
                  }}
                  className="block cursor-default"
                  style={{ touchAction: dragState ? 'none' : 'pan-x pan-y' }}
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

                  <g transform={`scale(${zoom})`}>
                    {/* Magnetic center-line alignment guides while dragging */}
                    {alignmentGuides.x !== null && (
                      <line
                        x1={alignmentGuides.x}
                        y1={0}
                        x2={alignmentGuides.x}
                        y2={Math.max(520, ...nodes.map((n) => n.y + 160))}
                        stroke="var(--md-accent)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                        opacity={0.7}
                        style={{ pointerEvents: 'none' }}
                      />
                    )}
                    {alignmentGuides.y !== null && (
                      <line
                        x1={0}
                        y1={alignmentGuides.y}
                        x2={Math.max(960, ...nodes.map((n) => n.x + 260))}
                        y2={alignmentGuides.y}
                        stroke="var(--md-accent)"
                        strokeWidth={1}
                        strokeDasharray="4 4"
                        opacity={0.7}
                        style={{ pointerEvents: 'none' }}
                      />
                    )}

                    {/* Render Edges (Orthogonal Polyline / Straight / Curved) */}
                    {edges.map((edge) => {
                      const fromNode = nodes.find((n) => n.id === edge.from);
                      const toNode = nodes.find((n) => n.id === edge.to);
                      if (!fromNode || !toNode) return null;

                      const fw = getNodeWidth(fromNode.label, fromNode.shape);
                      const tw = getNodeWidth(toNode.label, toNode.shape);
                      const activeRouting = edge.routing || edgeRouting;
                      const geom = computeEdgePath(
                        { x: fromNode.x, y: fromNode.y, width: fw, height: NODE_HEIGHT },
                        { x: toNode.x, y: toNode.y, width: tw, height: NODE_HEIGHT },
                        activeRouting,
                        direction
                      );
                      const isSel = selectedEdgeId === edge.id;

                      return (
                        <g
                          key={edge.id}
                          data-edge-id={edge.id}
                          data-edge-routing={activeRouting}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeId(null);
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
                      const isSel = selectedNodeId === node.id || connectSourceId === node.id;

                      return (
                        <g
                          key={node.id}
                          data-node-id={node.id}
                          transform={`translate(${node.x}, ${node.y})`}
                          onPointerDown={(e) => handleNodePointerDown(e, node)}
                          onClick={(e) => e.stopPropagation()}
                          style={{ touchAction: 'none' }}
                          className={tool === 'connect' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'}
                        >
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
                            {node.label}
                          </text>
                        </g>
                      );
                    })}

                    {/* Render Edge Labels on Top Layer so they are never occluded by nodes */}
                    {edges.map((edge) => {
                      if (!edge.label) return null;
                      const fromNode = nodes.find((n) => n.id === edge.from);
                      const toNode = nodes.find((n) => n.id === edge.to);
                      if (!fromNode || !toNode) return null;
                      const fw = getNodeWidth(fromNode.label, fromNode.shape);
                      const tw = getNodeWidth(toNode.label, toNode.shape);
                      const activeRouting = edge.routing || edgeRouting;
                      const geom = computeEdgePath(
                        { x: fromNode.x, y: fromNode.y, width: fw, height: NODE_HEIGHT },
                        { x: toNode.x, y: toNode.y, width: tw, height: NODE_HEIGHT },
                        activeRouting,
                        direction
                      );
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
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedEdgeId(edge.id);
                            setSelectedNodeId(null);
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
                {selectedNode ? (
                  <div className="space-y-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">节点属性 ({selectedNode.id})</span>
                      <button
                        type="button"
                        onClick={() => handleDeleteNode(selectedNode.id)}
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
                                onClick={() =>
                                  setSeqActors((prev) => prev.filter((_, i) => i !== idx))
                                }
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
                      dangerouslySetInnerHTML={{ __html: previewSvg }}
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
              onSave(generatedMermaidCode);
              onClose();
            }}
            disabled={selectedType !== 'flowchart' && Boolean(previewError)}
            className="px-4 py-2 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--md-accent)' }}
          >
            {isEditingExisting ? '更新文档中的图表' : '插入到当前文档'}
          </button>
        </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
