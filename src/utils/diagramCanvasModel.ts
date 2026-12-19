export type NodeShape = 'rect' | 'diamond' | 'pill' | 'database';
export type EdgeStyle = 'solid' | 'dashed' | 'thick';
export type EdgeRouting = 'orthogonal' | 'straight' | 'curved';

export interface CanvasNode {
  id: string;
  label: string;
  x: number;
  y: number;
  shape: NodeShape;
  color: string;
}

export interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  style: EdgeStyle;
  routing?: EdgeRouting;
}

export interface DiagramCanvasState {
  direction: 'LR' | 'TD';
  edgeRouting?: EdgeRouting;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComputedEdgeGeometry {
  d: string;
  labelX: number;
  labelY: number;
  waypoints: Array<{ x: number; y: number }>;
}

export const NODE_HEIGHT = 54;

export function getNodeWidth(label: string, shape: NodeShape): number {
  const visualWidth = Array.from(label || '').reduce(
    (acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 13.5 : 8),
    0
  );
  const base = Math.max(114, Math.min(220, Math.round(visualWidth + 40)));
  return shape === 'diamond' ? Math.max(134, base + 18) : base;
}

function charVisualWidth(ch: string): number {
  return ch.charCodeAt(0) > 255 ? 13.2 : 7.6;
}

/**
 * Wrap a canvas node label into 1–2 lines that fit cleanly within `maxWidthPx`
 * so long technical labels never bleed outside node boxes onto neighbors.
 */
export function wrapCanvasNodeLabel(label: string, maxWidthPx: number): string[] {
  const text = String(label || '').trim();
  if (!text) return [''];
  const budget = Math.max(72, maxWidthPx);

  const measure = (s: string) => Array.from(s).reduce((sum, ch) => sum + charVisualWidth(ch), 0);
  if (measure(text) <= budget) return [text];

  const chars = Array.from(text);
  let splitIdx = 0;
  let acc = 0;
  let lastBreakIdx = -1;
  for (let i = 0; i < chars.length; i++) {
    acc += charVisualWidth(chars[i]);
    if (/[\s/\-:,|]/.test(chars[i]) && i > 0) {
      lastBreakIdx = i + 1;
    }
    if (acc > budget) {
      splitIdx = lastBreakIdx > Math.floor(i * 0.45) ? lastBreakIdx : Math.max(1, i);
      break;
    }
  }
  if (splitIdx <= 0) return [text];

  const line1 = chars.slice(0, splitIdx).join('').trim();
  const restChars = chars.slice(splitIdx);
  const restStr = restChars.join('').trim();
  if (!restStr) return [line1];
  if (measure(restStr) <= budget) return [line1, restStr];

  // Truncate second line cleanly with ellipsis
  let line2 = '';
  let w2 = 0;
  const ellipsisBudget = budget - 11;
  for (const ch of Array.from(restStr)) {
    const cw = charVisualWidth(ch);
    if (w2 + cw > ellipsisBudget) break;
    line2 += ch;
    w2 += cw;
  }
  return [line1, `${line2.trimEnd()}…`];
}

/**
 * Detect Mermaid flowchart constructs (subgraphs, bidirectional arrows, class/click directives)
 * that cannot be losslessly flattened into the 2D single-layer drag canvas.
 */
export function hasAdvancedFlowchartSyntax(code: string): boolean {
  const lines = code.trim().split('\n');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('%%')) continue;
    if (/^subgraph\b/i.test(line)) return true;
    if (/^end\s*$/i.test(line)) return true;
    if (/^direction\s+(?:LR|RL|TB|TD|BT)\b/i.test(line)) return true;
    if (/^(?:class|linkStyle|click)\s+/i.test(line)) return true;
    if (/(?:<-->|<-+->|<-\.->|<==>|o--o|x--x|:::)/.test(line)) return true;
  }
  return false;
}

export const NODE_COLORS = [
  { id: 'slate', label: '默认中性', hex: '#3B82F6' },
  { id: 'emerald', label: '青翠绿', hex: '#10B981' },
  { id: 'amber', label: '琥珀金', hex: '#D97706' },
  { id: 'rose', label: '朱砂红', hex: '#E11D48' },
  { id: 'violet', label: '靛紫', hex: '#7C3AED' },
];

export function createDefaultCanvasState(): DiagramCanvasState {
  return {
    direction: 'LR',
    edgeRouting: 'orthogonal',
    nodes: [
      { id: 'N1', label: '撰写 Markdown', x: 28, y: 165, shape: 'pill', color: '#3B82F6' },
      { id: 'N2', label: '实时样式渲染', x: 260, y: 165, shape: 'rect', color: '#10B981' },
      { id: 'N3', label: '开启云同步?', x: 470, y: 165, shape: 'diamond', color: '#D97706' },
      { id: 'N4', label: 'Firestore 云端', x: 670, y: 50, shape: 'database', color: '#7C3AED' },
      { id: 'N5', label: '离线本地保存', x: 683, y: 280, shape: 'rect', color: '#3B82F6' },
    ],
    edges: [
      { id: 'E1', from: 'N1', to: 'N2', label: '即时解析', style: 'solid', routing: 'orthogonal' },
      { id: 'E2', from: 'N2', to: 'N3', label: '保存触发', style: 'solid', routing: 'orthogonal' },
      { id: 'E3', from: 'N3', to: 'N4', label: '是', style: 'thick', routing: 'orthogonal' },
      { id: 'E4', from: 'N3', to: 'N5', label: '否', style: 'dashed', routing: 'orthogonal' },
    ],
  };
}

/**
 * Build a rounded-corner SVG path string through an ordered list of waypoints.
 */
function buildRoundedPolylinePath(points: Array<{ x: number; y: number }>, cornerRadius = 8): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  // Deduplicate consecutive identical points
  const pts: Array<{ x: number; y: number }> = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) > 0.5) {
      pts.push(points[i]);
    }
  }
  if (pts.length < 2) return `M ${pts[0].x} ${pts[0].y}`;

  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const len1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const len2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);

    if (r < 1) {
      d += ` L ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
      continue;
    }

    const beforeX = p1.x - ((p1.x - p0.x) / len1) * r;
    const beforeY = p1.y - ((p1.y - p0.y) / len1) * r;
    const afterX = p1.x + ((p2.x - p1.x) / len2) * r;
    const afterY = p1.y + ((p2.y - p1.y) / len2) * r;

    d += ` L ${beforeX.toFixed(1)} ${beforeY.toFixed(1)} Q ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${afterX.toFixed(1)} ${afterY.toFixed(1)}`;
  }

  const last = pts[pts.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

/**
 * Exact ray-to-box perimeter anchor intersection for straight connectors.
 */
function rayBoxPerimeterPoint(box: NodeBox, targetX: number, targetY: number, pad = 2): { x: number; y: number } {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = targetX - cx;
  const dy = targetY - cy;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: cx, y: cy };
  }
  const hw = box.width / 2 + pad;
  const hh = box.height / 2 + pad;
  const tx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const ty = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * Compute clean orthogonal (right-angle polyline), straight, or curved SVG edge geometry
 * anchored precisely to node border ports.
 */
export function computeEdgePath(
  from: NodeBox,
  to: NodeBox,
  routing: EdgeRouting = 'orthogonal',
  direction: 'LR' | 'TD' = 'TD'
): ComputedEdgeGeometry {
  const fcx = from.x + from.width / 2;
  const fcy = from.y + from.height / 2;
  const tcx = to.x + to.width / 2;
  const tcy = to.y + to.height / 2;
  const dx = tcx - fcx;
  const dy = tcy - fcy;

  const endPad = 4;

  if (routing === 'straight') {
    const start = rayBoxPerimeterPoint(from, tcx, tcy, 1);
    const end = rayBoxPerimeterPoint(to, fcx, fcy, endPad);
    return {
      d: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} L ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
      labelX: (start.x + end.x) / 2,
      labelY: (start.y + end.y) / 2,
      waypoints: [start, end],
    };
  }

  // Determine natural port anchors for orthogonal & curved routing
  const horizontalSeparation = Math.abs(dx) - (from.width + to.width) / 2;
  const verticalSeparation = Math.abs(dy) - (from.height + to.height) / 2;

  if (routing === 'curved') {
    const useHorizontal =
      horizontalSeparation > 12 || (direction === 'LR' && Math.abs(dx) > Math.abs(dy) * 0.7);
    let sx: number;
    let sy: number;
    let ex: number;
    let ey: number;
    let c1x: number;
    let c1y: number;
    let c2x: number;
    let c2y: number;

    if (useHorizontal) {
      const goRight = dx >= 0;
      sx = goRight ? from.x + from.width : from.x;
      sy = fcy;
      ex = goRight ? to.x - endPad : to.x + to.width + endPad;
      ey = tcy;
      const offset = Math.max(40, Math.abs(ex - sx) * 0.45);
      c1x = sx + (goRight ? offset : -offset);
      c1y = sy;
      c2x = ex + (goRight ? -offset : offset);
      c2y = ey;
    } else {
      const goDown = dy >= 0;
      sx = fcx;
      sy = goDown ? from.y + from.height : from.y;
      ex = tcx;
      ey = goDown ? to.y - endPad : to.y + to.height + endPad;
      const offset = Math.max(36, Math.abs(ey - sy) * 0.45);
      c1x = sx;
      c1y = sy + (goDown ? offset : -offset);
      c2x = ex;
      c2y = ey + (goDown ? -offset : offset);
    }

    const labelX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex;
    const labelY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey;
    return {
      d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
      labelX,
      labelY,
      waypoints: [
        { x: sx, y: sy },
        { x: ex, y: ey },
      ],
    };
  }

  // Orthogonal (right-angle polyline / 折线) routing
  let waypoints: Array<{ x: number; y: number }>;

  // Case 1: Classic 1-bend L-elbow (exits side port horizontally, turns 90° vertically into top/bottom port)
  // Ideal when target is clearly diagonally offset horizontally AND vertically (like a side branch)
  const canUseSideToTopBottomElbow =
    Math.abs(dx) > from.width / 2 + 28 && Math.abs(dy) > from.height / 2 + 24;

  const STRAIGHT_SNAP_PX = 12;

  if (canUseSideToTopBottomElbow) {
    const goRight = dx >= 0;
    const goDown = dy >= 0;
    const sx = goRight ? from.x + from.width : from.x;
    const sy = fcy;
    const ex = tcx;
    const ey = goDown ? to.y - endPad : to.y + to.height + endPad;

    // Ensure the elbow corner sits outside the source node
    if ((goRight && ex > sx + 14) || (!goRight && ex < sx - 14)) {
      waypoints = [
        { x: sx, y: sy },
        { x: ex, y: sy },
        { x: ex, y: ey },
      ];
    } else {
      const midY = (sy + ey) / 2;
      waypoints = [
        { x: fcx, y: goDown ? from.y + from.height : from.y },
        { x: fcx, y: midY },
        { x: ex, y: midY },
        { x: ex, y: ey },
      ];
    }
  } else if (verticalSeparation >= horizontalSeparation && verticalSeparation > 6) {
    // Case 2: Vertical Z-step (top/bottom ports)
    const goDown = dy >= 0;
    const sx = fcx;
    const sy = goDown ? from.y + from.height : from.y;
    const ex = tcx;
    const ey = goDown ? to.y - endPad : to.y + to.height + endPad;

    if (Math.abs(ex - sx) <= STRAIGHT_SNAP_PX) {
      const alignedX = Math.round((sx + ex) / 2);
      waypoints = [
        { x: alignedX, y: sy },
        { x: alignedX, y: ey },
      ];
    } else {
      const midY = (sy + ey) / 2;
      waypoints = [
        { x: sx, y: sy },
        { x: sx, y: midY },
        { x: ex, y: midY },
        { x: ex, y: ey },
      ];
    }
  } else {
    // Case 3: Horizontal Z-step (left/right ports)
    const goRight = dx >= 0;
    const sx = goRight ? from.x + from.width : from.x;
    const sy = fcy;
    const ex = goRight ? to.x - endPad : to.x + to.width + endPad;
    const ey = tcy;

    if (Math.abs(ey - sy) <= STRAIGHT_SNAP_PX) {
      const alignedY = Math.round((sy + ey) / 2);
      waypoints = [
        { x: sx, y: alignedY },
        { x: ex, y: alignedY },
      ];
    } else {
      const midX = (sx + ex) / 2;
      waypoints = [
        { x: sx, y: sy },
        { x: midX, y: sy },
        { x: midX, y: ey },
        { x: ex, y: ey },
      ];
    }
  }

  // Place edge label cleanly: for 1-bend L-elbows, place on the vertical branch so sibling branches never overlap
  let labelX = (waypoints[0].x + waypoints[waypoints.length - 1].x) / 2;
  let labelY = (waypoints[0].y + waypoints[waypoints.length - 1].y) / 2;

  if (waypoints.length === 3 && Math.abs(waypoints[2].y - waypoints[1].y) >= 32) {
    labelX = waypoints[1].x;
    labelY = (waypoints[1].y + waypoints[2].y) / 2;
  } else {
    let bestLen = -1;
    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      if (segLen > bestLen) {
        bestLen = segLen;
        labelX = (a.x + b.x) / 2;
        labelY = (a.y + b.y) / 2;
      }
    }
  }

  return {
    d: buildRoundedPolylinePath(waypoints, 10),
    labelX,
    labelY,
    waypoints,
  };
}

/**
 * Snap a dragged node's center X/Y magnetically to nearby nodes' centers for crisp straight arrows.
 * Does NOT clamp to positive boundaries so the canvas can auto-expand freely in all 4 directions.
 */
export function snapNodeToAlignmentGuides(
  dragged: CanvasNode,
  candidateX: number,
  candidateY: number,
  otherNodes: CanvasNode[],
  threshold = 8,
  excludeIds?: ReadonlySet<string>
): { x: number; y: number; guideX: number | null; guideY: number | null } {
  const dw = getNodeWidth(dragged.label, dragged.shape);
  const dh = NODE_HEIGHT;
  const candCenterX = candidateX + dw / 2;
  const candCenterY = candidateY + dh / 2;

  let snappedX = Math.round(candidateX);
  let snappedY = Math.round(candidateY);
  let guideX: number | null = null;
  let guideY: number | null = null;
  let bestDx = threshold + 1;
  let bestDy = threshold + 1;

  for (const other of otherNodes) {
    if (other.id === dragged.id || excludeIds?.has(other.id)) continue;
    const ow = getNodeWidth(other.label, other.shape);
    const otherCenterX = other.x + ow / 2;
    const otherCenterY = other.y + dh / 2;

    const dx = Math.abs(candCenterX - otherCenterX);
    if (dx <= threshold && dx < bestDx) {
      bestDx = dx;
      snappedX = Math.round(otherCenterX - dw / 2);
      guideX = Math.round(otherCenterX);
    }

    const dy = Math.abs(candCenterY - otherCenterY);
    if (dy <= threshold && dy < bestDy) {
      bestDy = dy;
      snappedY = Math.round(otherCenterY - dh / 2);
      guideY = Math.round(otherCenterY);
    }
  }

  return { x: snappedX, y: snappedY, guideX, guideY };
}

export interface CanvasBounds {
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export interface SelectionRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Compute dynamically expanding 4-way SVG canvas bounds around all nodes so nodes are
 * never blocked at top, left, right, or bottom borders.
 */
export function computeCanvasBounds(
  nodes: CanvasNode[],
  minWidth = 960,
  minHeight = 520,
  padding = 240
): CanvasBounds {
  if (nodes.length === 0) {
    return { minX: 0, minY: 0, width: minWidth, height: minHeight };
  }

  let rawMinX = Number.POSITIVE_INFINITY;
  let rawMinY = Number.POSITIVE_INFINITY;
  let rawMaxX = Number.NEGATIVE_INFINITY;
  let rawMaxY = Number.NEGATIVE_INFINITY;

  for (const node of nodes) {
    const w = getNodeWidth(node.label, node.shape);
    rawMinX = Math.min(rawMinX, node.x);
    rawMinY = Math.min(rawMinY, node.y);
    rawMaxX = Math.max(rawMaxX, node.x + w);
    rawMaxY = Math.max(rawMaxY, node.y + NODE_HEIGHT);
  }

  // Smoothly expand origin left/up only when nodes approach within 48px of or cross (0, 0) (zero jump cliff)
  const leadMargin = Math.min(padding, 48);
  const minX = rawMinX < leadMargin ? Math.floor((rawMinX - leadMargin) / 20) * 20 : 0;
  const minY = rawMinY < leadMargin ? Math.floor((rawMinY - leadMargin) / 20) * 20 : 0;
  const maxX = Math.max(minX + minWidth, Math.ceil((rawMaxX + padding) / 20) * 20);
  const maxY = Math.max(minY + minHeight, Math.ceil((rawMaxY + padding) / 20) * 20);

  return {
    minX,
    minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Return IDs of all nodes whose bounding box intersects the marquee selection rectangle.
 */
export function getNodesInSelectionBox(nodes: CanvasNode[], rect: SelectionRect): string[] {
  const left = Math.min(rect.x1, rect.x2);
  const right = Math.max(rect.x1, rect.x2);
  const top = Math.min(rect.y1, rect.y2);
  const bottom = Math.max(rect.y1, rect.y2);

  return nodes
    .filter((node) => {
      const w = getNodeWidth(node.label, node.shape);
      const nodeRight = node.x + w;
      const nodeBottom = node.y + NODE_HEIGHT;
      return node.x <= right && nodeRight >= left && node.y <= bottom && nodeBottom >= top;
    })
    .map((n) => n.id);
}

/**
 * Compute bounding box enclosing a group of selected nodes (for group highlight frame).
 */
export function getSelectionBounds(nodes: CanvasNode[], selectedIds: ReadonlySet<string>): NodeBox | null {
  const selected = nodes.filter((n) => selectedIds.has(n.id));
  if (selected.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const n of selected) {
    const w = getNodeWidth(n.label, n.shape);
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + w);
    maxY = Math.max(maxY, n.y + NODE_HEIGHT);
  }
  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Batch-translate all selected nodes from their drag-start origin positions by (dx, dy).
 */
export function translateSelectedNodes(
  nodes: CanvasNode[],
  originPositions: ReadonlyMap<string, { x: number; y: number }>,
  dx: number,
  dy: number
): CanvasNode[] {
  const rdx = Math.round(dx);
  const rdy = Math.round(dy);
  return nodes.map((node) => {
    const origin = originPositions.get(node.id);
    if (!origin) return node;
    return {
      ...node,
      x: origin.x + rdx,
      y: origin.y + rdy,
    };
  });
}

/**
 * Align a batch of selected nodes along their shared horizontal or vertical center axis.
 */
export function alignSelectedNodes(
  nodes: CanvasNode[],
  selectedIds: ReadonlySet<string>,
  axis: 'centerX' | 'centerY'
): CanvasNode[] {
  const selected = nodes.filter((n) => selectedIds.has(n.id));
  if (selected.length < 2) return nodes;

  if (axis === 'centerX') {
    const avgCenterX =
      selected.reduce((sum, n) => sum + n.x + getNodeWidth(n.label, n.shape) / 2, 0) /
      selected.length;
    return nodes.map((n) => {
      if (!selectedIds.has(n.id)) return n;
      const w = getNodeWidth(n.label, n.shape);
      return { ...n, x: Math.round(avgCenterX - w / 2) };
    });
  }

  const avgCenterY =
    selected.reduce((sum, n) => sum + n.y + NODE_HEIGHT / 2, 0) / selected.length;
  return nodes.map((n) => {
    if (!selectedIds.has(n.id)) return n;
    return { ...n, y: Math.round(avgCenterY - NODE_HEIGHT / 2) };
  });
}

/**
 * Beautify and center-align all nodes using topological layering, barycenter crossing
 * minimization, and actual per-node widths so connecting arrows align dead-straight.
 */
export function beautifyCanvasLayout(
  direction: 'LR' | 'TD',
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): CanvasNode[] {
  if (nodes.length === 0) return [];

  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  nodes.forEach((n) => {
    inDegree.set(n.id, 0);
    adj.set(n.id, []);
    parents.set(n.id, []);
  });

  edges.forEach((e) => {
    if (e.from !== e.to && adj.has(e.from) && inDegree.has(e.to)) {
      adj.get(e.from)!.push(e.to);
      parents.get(e.to)!.push(e.from);
      inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
    }
  });

  // Cycle-safe longest-path layering
  const level = new Map<string, number>();
  const queue: string[] = [];
  nodes.forEach((n) => {
    if ((inDegree.get(n.id) || 0) === 0) {
      level.set(n.id, 0);
      queue.push(n.id);
    }
  });
  if (queue.length === 0) {
    level.set(nodes[0].id, 0);
    queue.push(nodes[0].id);
  }

  let head = 0;
  const maxSteps = Math.max(nodes.length * 6, 32);
  while (head < queue.length && head < maxSteps) {
    const curr = queue[head++];
    const currLv = level.get(curr) || 0;
    for (const next of adj.get(curr) || []) {
      const nextLv = currLv + 1;
      const existing = level.get(next);
      if (existing === undefined || (nextLv > existing && nextLv < nodes.length)) {
        level.set(next, nextLv);
        queue.push(next);
      }
    }
  }

  // Assign any remaining cycle/disconnected nodes
  for (const n of nodes) {
    if (!level.has(n.id)) {
      level.set(n.id, 0);
    }
  }

  const maxLevel = Math.max(0, ...Array.from(level.values()));
  const layers: CanvasNode[][] = Array.from({ length: maxLevel + 1 }, () => []);
  nodes.forEach((n) => {
    layers[level.get(n.id) ?? 0].push(n);
  });

  // Barycenter crossing minimization (2 forward + backward sweeps)
  const orderIndex = new Map<string, number>();
  const refreshOrder = () => {
    layers.forEach((layer) => {
      layer.forEach((n, idx) => orderIndex.set(n.id, idx));
    });
  };
  refreshOrder();

  for (let pass = 0; pass < 2; pass++) {
    for (let lv = 1; lv < layers.length; lv++) {
      layers[lv].sort((a, b) => {
        const ap = parents.get(a.id) || [];
        const bp = parents.get(b.id) || [];
        const aAvg =
          ap.length > 0
            ? ap.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / ap.length
            : orderIndex.get(a.id) ?? 0;
        const bAvg =
          bp.length > 0
            ? bp.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / bp.length
            : orderIndex.get(b.id) ?? 0;
        return aAvg - bAvg;
      });
      refreshOrder();
    }
    for (let lv = layers.length - 2; lv >= 0; lv--) {
      layers[lv].sort((a, b) => {
        const ac = adj.get(a.id) || [];
        const bc = adj.get(b.id) || [];
        const aAvg =
          ac.length > 0
            ? ac.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / ac.length
            : orderIndex.get(a.id) ?? 0;
        const bAvg =
          bc.length > 0
            ? bc.reduce((sum, id) => sum + (orderIndex.get(id) ?? 0), 0) / bc.length
            : orderIndex.get(b.id) ?? 0;
        return aAvg - bAvg;
      });
      refreshOrder();
    }
  }

  const positioned = new Map<string, { x: number; y: number }>();

  if (direction === 'LR') {
    const colGap = 86;
    const rowGap = 116;
    const marginX = 56;
    const marginY = 64;
    const maxLayerCount = Math.max(1, ...layers.map((g) => g.length));
    const totalCenterY = marginY + ((maxLayerCount - 1) * rowGap) / 2 + NODE_HEIGHT / 2;

    let cursorX = marginX;
    for (const group of layers) {
      if (group.length === 0) continue;
      const colMaxW = Math.max(...group.map((n) => getNodeWidth(n.label, n.shape)));
      const colCenterX = cursorX + colMaxW / 2;
      const groupSpanY = (group.length - 1) * rowGap;
      const startCenterY = totalCenterY - groupSpanY / 2;

      group.forEach((n, idx) => {
        const w = getNodeWidth(n.label, n.shape);
        const cy = startCenterY + idx * rowGap;
        positioned.set(n.id, {
          x: Math.round(colCenterX - w / 2),
          y: Math.round(cy - NODE_HEIGHT / 2),
        });
      });

      cursorX += colMaxW + colGap;
    }
  } else {
    const colGap = 60;
    const rowGap = 128;
    const marginX = 64;
    const marginY = 56;

    const rowWidths = layers.map((group) => {
      if (group.length === 0) return 0;
      const sumW = group.reduce((sum, n) => sum + getNodeWidth(n.label, n.shape), 0);
      return sumW + (group.length - 1) * colGap;
    });
    const maxRowW = Math.max(240, ...rowWidths);
    const canvasCenterX = marginX + maxRowW / 2;

    layers.forEach((group, lv) => {
      if (group.length === 0) return;
      const rowW = rowWidths[lv];
      let cursorX = canvasCenterX - rowW / 2;
      const y = marginY + lv * rowGap;

      group.forEach((n) => {
        const w = getNodeWidth(n.label, n.shape);
        positioned.set(n.id, {
          x: Math.round(cursorX),
          y: Math.round(y),
        });
        cursorX += w + colGap;
      });
    });
  }

  return nodes.map((n) => {
    const pos = positioned.get(n.id);
    return pos ? { ...n, x: pos.x, y: pos.y } : n;
  });
}

export function autoLayoutNodes(
  direction: 'LR' | 'TD',
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): CanvasNode[] {
  return beautifyCanvasLayout(direction, nodes, edges);
}

function formatNodeSyntax(node: CanvasNode): string {
  const safe = node.label.replace(/\r?\n/g, ' ').trim().replace(/"/g, "'") || node.id;
  switch (node.shape) {
    case 'diamond':
      return `${node.id}{"${safe}"}`;
    case 'pill':
      return `${node.id}(["${safe}"])`;
    case 'database':
      return `${node.id}[("${safe}")]`;
    default:
      return `${node.id}["${safe}"]`;
  }
}

interface PersistedCanvasMeta {
  v: 1;
  r?: EdgeRouting;
  n: Record<string, [number, number, string?]>;
  e?: Record<string, EdgeRouting>;
}

const CANVAS_META_PREFIX = '%% mojian-canvas:';

export function serializeCanvasToMermaid(state: DiagramCanvasState): string {
  const lines: string[] = [];
  const routing = state.edgeRouting || 'orthogonal';
  if (routing === 'orthogonal') {
    lines.push(`%%{init: {'flowchart': {'curve': 'stepAfter'}}}%%`);
  } else if (routing === 'straight') {
    lines.push(`%%{init: {'flowchart': {'curve': 'linear'}}}%%`);
  } else {
    lines.push(`%%{init: {'flowchart': {'curve': 'basis'}}}%%`);
  }
  lines.push(`flowchart ${state.direction}`);

  const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));

  for (const node of state.nodes) {
    lines.push(`  ${formatNodeSyntax(node)}`);
  }

  for (const edge of state.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) continue;
    const arrow =
      edge.style === 'dashed' ? '-.->' : edge.style === 'thick' ? '==>' : '-->';
    const label = edge.label
      .replace(/\r?\n/g, ' ')
      .replace(/\|/g, '／')
      .trim()
      .replace(/"/g, "'");
    if (label) {
      lines.push(`  ${edge.from} ${arrow}|${label}| ${edge.to}`);
    } else {
      lines.push(`  ${edge.from} ${arrow} ${edge.to}`);
    }
  }

  // Emit standard Mermaid node stroke styles so custom node colors render directly in document preview
  for (const node of state.nodes) {
    if (/^#[0-9A-Fa-f]{6}$/.test(node.color)) {
      lines.push(`  style ${node.id} stroke:${node.color},stroke-width:2px`);
    }
  }

  // Persist exact node positions, colors, and per-edge routing inside a standard Mermaid comment
  const meta: PersistedCanvasMeta = {
    v: 1,
    r: routing,
    n: {},
    e: {},
  };
  for (const node of state.nodes) {
    meta.n[node.id] = [Math.round(node.x), Math.round(node.y), node.color];
  }
  state.edges.forEach((edge, idx) => {
    if (edge.routing && edge.routing !== routing) {
      meta.e![`${idx}:${edge.from}->${edge.to}`] = edge.routing;
    }
  });
  if (meta.e && Object.keys(meta.e).length === 0) {
    delete meta.e;
  }
  lines.push(`  ${CANVAS_META_PREFIX} ${JSON.stringify(meta)}`);

  return lines.join('\n');
}

function parseNodeToken(raw: string): { id: string; label?: string; shape?: NodeShape } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const dbMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\[\("?(.+?)"?\)\]$/);
  if (dbMatch) return { id: dbMatch[1], label: dbMatch[2], shape: 'database' };

  const pillMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\(\["?(.+?)"?\]\)$/);
  if (pillMatch) return { id: pillMatch[1], label: pillMatch[2], shape: 'pill' };

  const diamondMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\{"?(.+?)"?\}$/);
  if (diamondMatch) return { id: diamondMatch[1], label: diamondMatch[2], shape: 'diamond' };

  const rectMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\["?(.+?)"?\]$/);
  if (rectMatch) return { id: rectMatch[1], label: rectMatch[2], shape: 'rect' };

  const roundMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\("?(.+?)"?\)$/);
  if (roundMatch) return { id: roundMatch[1], label: roundMatch[2], shape: 'pill' };

  const idOnly = trimmed.match(/^([a-zA-Z0-9_-]+)$/);
  if (idOnly) return { id: idOnly[1] };

  return null;
}

/**
 * Parse standard Mermaid flowchart/graph code back into an interactive Graphical Canvas model,
 * restoring persisted node coordinates, colors, and per-edge routing when available.
 */
export function parseMermaidToCanvas(code: string): DiagramCanvasState | null {
  const rawLines = code.trim().split('\n');
  let edgeRouting: EdgeRouting = 'orthogonal';
  let headerIdx = -1;
  let direction: 'LR' | 'TD' = 'TD';

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    if (line.startsWith('%%{init:')) {
      if (line.includes('linear')) edgeRouting = 'straight';
      else if (line.includes('basis') || line.includes('monotone')) edgeRouting = 'curved';
      else edgeRouting = 'orthogonal';
      continue;
    }
    if (line.startsWith('%%')) {
      continue;
    }
    const header = line.match(/^(?:flowchart|graph)\s+(LR|TD|TB|RL)/i);
    if (header) {
      direction = header[1].toUpperCase() === 'LR' || header[1].toUpperCase() === 'RL' ? 'LR' : 'TD';
      headerIdx = i;
      break;
    }
    return null;
  }

  if (headerIdx === -1) return null;

  // Preserve complex hierarchical flowcharts (subgraph / bidirectional arrows / class styling)
  // in lossless Mermaid mode instead of destructively flattening them onto the 2D canvas.
  if (!hasPersistedCanvasLayout(code) && hasAdvancedFlowchartSyntax(code)) {
    return null;
  }

  const nodeMap = new Map<string, CanvasNode>();
  const styleColors = new Map<string, string>();
  const edges: CanvasEdge[] = [];
  const palette = NODE_COLORS.map((c) => c.hex);
  let persistedMeta: PersistedCanvasMeta | null = null;

  const ensureNode = (raw: string): string | null => {
    const parsed = parseNodeToken(raw);
    if (!parsed) return null;
    const existing = nodeMap.get(parsed.id);
    if (existing) {
      if (parsed.label) existing.label = parsed.label;
      if (parsed.shape) existing.shape = parsed.shape;
      return existing.id;
    }
    const color = palette[nodeMap.size % palette.length];
    nodeMap.set(parsed.id, {
      id: parsed.id,
      label: parsed.label || parsed.id,
      x: 80,
      y: 80,
      shape: parsed.shape || 'rect',
      color,
    });
    return parsed.id;
  };

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;

    if (line.startsWith(CANVAS_META_PREFIX)) {
      try {
        const parsed = JSON.parse(line.slice(CANVAS_META_PREFIX.length).trim()) as PersistedCanvasMeta;
        if (parsed && parsed.v === 1 && parsed.n && typeof parsed.n === 'object') {
          persistedMeta = parsed;
          if (parsed.r === 'orthogonal' || parsed.r === 'straight' || parsed.r === 'curved') {
            edgeRouting = parsed.r;
          }
        }
      } catch {
        // Ignore malformed layout comment
      }
      continue;
    }

    if (line.startsWith('style ')) {
      const styleMatch = line.match(/^style\s+([a-zA-Z0-9_]+)\s+.*stroke:(#[0-9A-Fa-f]{6})/i);
      if (styleMatch) {
        styleColors.set(styleMatch[1], styleMatch[2]);
      }
      continue;
    }

    if (
      line.startsWith('%%') ||
      line.startsWith('classDef ') ||
      /^subgraph\b/i.test(line) ||
      /^end\s*$/i.test(line) ||
      /^direction\s+/i.test(line) ||
      /^(?:class|linkStyle|click)\s+/i.test(line)
    ) {
      continue;
    }

    const edgeMatch = line.match(
      /^(.+?)\s+(-->|-\.->|==>)(?:\|([^|]*)\|)?\s+(.+)$/
    );
    if (edgeMatch) {
      const fromId = ensureNode(edgeMatch[1]);
      const arrow = edgeMatch[2];
      const label = (edgeMatch[3] || '').trim();
      const toId = ensureNode(edgeMatch[4]);
      if (fromId && toId) {
        edges.push({
          id: `E${edges.length + 1}`,
          from: fromId,
          to: toId,
          label,
          style: arrow === '-.->' ? 'dashed' : arrow === '==>' ? 'thick' : 'solid',
          routing: edgeRouting,
        });
      }
      continue;
    }

    ensureNode(line);
  }

  const rawNodes = Array.from(nodeMap.values());
  if (rawNodes.length === 0) return null;

  // Always compute baseline auto-layout first for any nodes missing persisted coordinates
  const laidOutNodes = autoLayoutNodes(direction, rawNodes, edges);

  const restoredNodes = laidOutNodes.map((node) => {
    const saved =
      persistedMeta?.n && Object.prototype.hasOwnProperty.call(persistedMeta.n, node.id)
        ? persistedMeta.n[node.id]
        : undefined;
    const styleColor = styleColors.get(node.id);
    if (
      Array.isArray(saved) &&
      typeof saved[0] === 'number' &&
      Number.isFinite(saved[0]) &&
      typeof saved[1] === 'number' &&
      Number.isFinite(saved[1])
    ) {
      return {
        ...node,
        x: saved[0],
        y: saved[1],
        color: typeof saved[2] === 'string' && saved[2] ? saved[2] : styleColor || node.color,
      };
    }
    return styleColor ? { ...node, color: styleColor } : node;
  });

  const restoredEdges = edges.map((edge, idx) => {
    const key = `${idx}:${edge.from}->${edge.to}`;
    const customRouting =
      persistedMeta?.e && Object.prototype.hasOwnProperty.call(persistedMeta.e, key)
        ? persistedMeta.e[key]
        : undefined;
    return {
      ...edge,
      routing: customRouting || edgeRouting,
    };
  });

  return { direction, edgeRouting, nodes: restoredNodes, edges: restoredEdges };
}

/**
 * Check whether a Mermaid code block carries persisted graphical canvas layout metadata
 * (`%% mojian-canvas: ...`) saved by the Graphical Diagram Editor.
 */
export function hasPersistedCanvasLayout(code: string): boolean {
  if (!code) return false;
  return code
    .split('\n')
    .some((line) => line.trim().startsWith(CANVAS_META_PREFIX));
}

function escapeSvgXml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeSvgColor(color: string, fallback: string): string {
  return /^#[0-9A-Fa-f]{3,8}$/.test(color) ? color : fallback;
}

export interface RenderCanvasSvgOptions {
  isDark?: boolean;
  idPrefix?: string;
  padding?: number;
}

/**
 * Deterministically render a DiagramCanvasState into a crisp, theme-aware, standalone SVG
 * matching the exact node positions, shapes, colors, edge styles, edge routing, arrowheads,
 * and top-layer edge labels from the Graphical Diagram Editor.
 */
export function renderCanvasToSvg(
  state: DiagramCanvasState,
  options: RenderCanvasSvgOptions = {}
): string {
  const isDark = Boolean(options.isDark);
  const pad = options.padding ?? 28;
  const safePrefix = (options.idPrefix || 'mojian-canvas').replace(/[^a-zA-Z0-9_-]/g, '');
  const markerId = `${safePrefix}-arrow`;

  const surfaceColor = `var(--md-surface, ${isDark ? '#18181B' : '#FFFFFF'})`;
  const bgColor = `var(--md-bg, ${isDark ? '#111113' : '#FAF9F6'})`;
  const textColor = `var(--md-text, ${isDark ? '#F4F4F5' : '#18181B'})`;
  const edgeColor = `var(--md-muted, ${isDark ? '#94A3B8' : '#64748B'})`;
  const borderColor = `var(--md-border, ${isDark ? '#27272A' : '#E4E4E7'})`;

  const nodeMap = new Map<string, CanvasNode>();
  const nodeWidths = new Map<string, number>();

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const node of state.nodes) {
    const w = getNodeWidth(node.label, node.shape);
    nodeMap.set(node.id, node);
    nodeWidths.set(node.id, w);
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + w);
    maxY = Math.max(maxY, node.y + NODE_HEIGHT);
  }

  const defaultRouting: EdgeRouting = state.edgeRouting || 'orthogonal';
  const renderedEdges: Array<{
    edge: CanvasEdge;
    routing: EdgeRouting;
    geom: ComputedEdgeGeometry;
    labelW: number;
  }> = [];

  for (const edge of state.edges) {
    const fromNode = nodeMap.get(edge.from);
    const toNode = nodeMap.get(edge.to);
    if (!fromNode || !toNode) continue;

    const fw = nodeWidths.get(fromNode.id) || getNodeWidth(fromNode.label, fromNode.shape);
    const tw = nodeWidths.get(toNode.id) || getNodeWidth(toNode.label, toNode.shape);
    const routing = edge.routing || defaultRouting;
    const geom = computeEdgePath(
      { x: fromNode.x, y: fromNode.y, width: fw, height: NODE_HEIGHT },
      { x: toNode.x, y: toNode.y, width: tw, height: NODE_HEIGHT },
      routing,
      state.direction
    );

    for (const wp of geom.waypoints) {
      minX = Math.min(minX, wp.x);
      minY = Math.min(minY, wp.y);
      maxX = Math.max(maxX, wp.x);
      maxY = Math.max(maxY, wp.y);
    }

    const labelW = edge.label
      ? Math.round(
          Array.from(edge.label).reduce(
            (acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 11.5 : 7),
            0
          )
        ) + 16
      : 0;

    if (edge.label) {
      minX = Math.min(minX, geom.labelX - labelW / 2);
      minY = Math.min(minY, geom.labelY - 12);
      maxX = Math.max(maxX, geom.labelX + labelW / 2);
      maxY = Math.max(maxY, geom.labelY + 12);
    }

    renderedEdges.push({ edge, routing, geom, labelW });
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    minX = 0;
    minY = 0;
    maxX = 240;
    maxY = 120;
  }

  const viewMinX = Math.floor(minX - pad);
  const viewMinY = Math.floor(minY - pad);
  const width = Math.max(180, Math.ceil(maxX - minX + pad * 2));
  const height = Math.max(80, Math.ceil(maxY - minY + pad * 2));

  const edgeSvgParts = renderedEdges.map(({ edge, routing, geom }) => {
    const strokeWidth = edge.style === 'thick' ? 3 : 1.75;
    const dashAttr = edge.style === 'dashed' ? ' stroke-dasharray="6 4"' : '';
    return `<g data-edge-id="${escapeSvgXml(edge.id)}" data-edge-from="${escapeSvgXml(edge.from)}" data-edge-to="${escapeSvgXml(edge.to)}" data-edge-routing="${escapeSvgXml(routing)}"><path d="${geom.d}" fill="none" stroke="${edgeColor}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} marker-end="url(#${markerId})" /></g>`;
  });

  const nodeSvgParts = state.nodes.map((node) => {
    const w = nodeWidths.get(node.id) || getNodeWidth(node.label, node.shape);
    const h = NODE_HEIGHT;
    const stroke = sanitizeSvgColor(node.color, '#3B82F6');
    let shapeSvg: string;
    if (node.shape === 'diamond') {
      shapeSvg = `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}" fill="${surfaceColor}" stroke="${stroke}" stroke-width="1.75" />`;
    } else if (node.shape === 'database') {
      shapeSvg = `<rect x="0" y="7" width="${w}" height="${h - 14}" rx="8" fill="${surfaceColor}" stroke="${stroke}" stroke-width="1.75" /><ellipse cx="${w / 2}" cy="9" rx="${w / 2}" ry="7" fill="${surfaceColor}" stroke="${stroke}" stroke-width="1.75" />`;
    } else {
      const rx = node.shape === 'pill' ? h / 2 : 10;
      shapeSvg = `<rect x="0" y="0" width="${w}" height="${h}" rx="${rx}" fill="${surfaceColor}" stroke="${stroke}" stroke-width="1.75" />`;
    }

    const labelLines = wrapCanvasNodeLabel(
      node.label,
      node.shape === 'diamond' ? w * 0.62 : w - 24
    );
    const labelSvg =
      labelLines.length === 1
        ? `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" dominant-baseline="central" font-size="13" font-weight="500" font-family="'Plus Jakarta Sans', 'Noto Sans SC', sans-serif" fill="${textColor}">${escapeSvgXml(labelLines[0])}</text>`
        : `<text x="${w / 2}" y="${h / 2 - 8}" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="500" font-family="'Plus Jakarta Sans', 'Noto Sans SC', sans-serif" fill="${textColor}"><tspan x="${w / 2}">${escapeSvgXml(labelLines[0])}</tspan><tspan x="${w / 2}" dy="16">${escapeSvgXml(labelLines[1])}</tspan></text>`;

    return `<g data-node-id="${escapeSvgXml(node.id)}" data-node-x="${Math.round(node.x)}" data-node-y="${Math.round(node.y)}" transform="translate(${Math.round(node.x)}, ${Math.round(node.y)})">${shapeSvg}${labelSvg}</g>`;
  });

  const labelSvgParts = renderedEdges
    .filter(({ edge }) => Boolean(edge.label))
    .map(({ edge, geom, labelW }) => {
      return `<g transform="translate(${geom.labelX.toFixed(1)}, ${geom.labelY.toFixed(1)})"><rect x="${(-labelW / 2).toFixed(1)}" y="-11" width="${labelW}" height="22" rx="6" fill="${bgColor}" stroke="${borderColor}" /><text text-anchor="middle" dominant-baseline="central" font-size="11" font-family="'Plus Jakarta Sans', 'Noto Sans SC', sans-serif" fill="${textColor}">${escapeSvgXml(edge.label)}</text></g>`;
    });

  return `<svg xmlns="http://www.w3.org/2000/svg" data-mojian-canvas-svg="true" viewBox="${viewMinX} ${viewMinY} ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="流程图" style="max-width:100%;height:auto;display:block;margin:0 auto;"><defs><marker id="${markerId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${edgeColor}" /></marker></defs>${edgeSvgParts.join('')}${nodeSvgParts.join('')}${labelSvgParts.join('')}</svg>`;
}

