/**
 * Graph tab of the topics-memory web panel.
 *
 * The graph payload is the T6 `graph` RPC (`viz.buildGraph` nodes/edges plus
 * conclusions). The force calculation and SVG shape are adapted from
 * src/viz.ts: deterministic ring seeding, charge repulsion, edge springs,
 * centering and damping. It runs once for at most 50 iterations; dragging only
 * updates the selected node, so there is no animation frame loop.
 *
 * This module deliberately imports types only. scripts/build-client.mjs
 * splices its compiled body into the classic-script client artifact.
 */

import type { PanelConnection, TabContext, TabLoadState, TabRegistration } from './shared.ts'

export interface GraphNode {
  id: string
  title: string
  status: string
  tags: string[]
  degree: number
}

export interface GraphEdge {
  from: string
  to: string
  via: 'depends' | 'link'
}

export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
  conclusions: Map<string, string>
}

export interface GraphPoint {
  x: number
  y: number
}

export interface GraphLayoutNode extends GraphNode, GraphPoint {}

export interface GraphLayout {
  nodes: GraphLayoutNode[]
}

const GRAPH_WIDTH = 960
const GRAPH_HEIGHT = 560
const MAX_LAYOUT_ITERATIONS = 50

const STATUS_COLORS: Record<string, string> = {
  stable: '#54d68a',
  draft: '#e0a63f',
  deprecated: '#ff6b7a',
}
const EDGE_COLORS: Record<GraphEdge['via'], string> = {
  depends: '#4f8cff',
  link: '#54d68a',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Validate the unknown RPC value once, before it reaches rendering state. */
export function normalizeGraphData(value: unknown): GraphData | undefined {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return undefined
  const nodes: GraphNode[] = []
  const ids = new Set<string>()
  for (const row of value.nodes) {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.title !== 'string' || typeof row.status !== 'string') continue
    if (ids.has(row.id)) continue
    ids.add(row.id)
    nodes.push({
      id: row.id,
      title: row.title,
      status: row.status,
      tags: Array.isArray(row.tags) ? row.tags.filter((tag): tag is string => typeof tag === 'string') : [],
      degree: typeof row.degree === 'number' && Number.isFinite(row.degree) ? row.degree : 0,
    })
  }
  const edges: GraphEdge[] = []
  for (const row of value.edges) {
    if (!isRecord(row) || typeof row.from !== 'string' || typeof row.to !== 'string') continue
    if ((row.via !== 'depends' && row.via !== 'link') || !ids.has(row.from) || !ids.has(row.to)) continue
    edges.push({ from: row.from, to: row.to, via: row.via })
  }
  const conclusions = new Map<string, string>()
  if (isRecord(value.conclusions)) {
    for (const [id, conclusion] of Object.entries(value.conclusions)) {
      if (typeof conclusion === 'string') conclusions.set(id, conclusion)
    }
  }
  return { nodes, edges, conclusions }
}

/** First conclusion paragraph, flattened and bounded for the summary card. */
export function conclusionExcerpt(value: string, limit = 260): string {
  const paragraph = value.split(/\n\s*\n/).find(part => part.trim() !== '') ?? ''
  const text = paragraph.replace(/\s+/g, ' ').trim()
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

/**
 * Port of renderGraphHtml's force tick, bounded to one synchronous layout pass.
 * Coordinates are deterministic for a given node/edge order and never animate.
 */
export function layoutGraph(
  graph: Pick<GraphData, 'nodes' | 'edges'>,
  width = GRAPH_WIDTH,
  height = GRAPH_HEIGHT,
  iterations = MAX_LAYOUT_ITERATIONS,
): GraphLayout {
  const count = Math.min(MAX_LAYOUT_ITERATIONS, Math.max(0, Math.floor(iterations)))
  const radius = Math.min(width, height) * 0.32
  const nodes = graph.nodes.map((node, index) => {
    const angle = index / Math.max(1, graph.nodes.length) * Math.PI * 2
    return {
      ...node,
      x: width / 2 + Math.cos(angle) * radius,
      y: height / 2 + Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
    }
  })
  const byId = new Map(nodes.map(node => [node.id, node]))
  const edges = graph.edges.filter(edge => byId.has(edge.from) && byId.has(edge.to))
  let alpha = 1

  for (let iteration = 0; iteration < count; iteration += 1) {
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i]!
        const b = nodes[j]!
        const dx = a.x - b.x
        const dy = a.y - b.y
        const distanceSquared = dx * dx + dy * dy + 0.01
        const distance = Math.sqrt(distanceSquared)
        const force = 2600 / distanceSquared * alpha
        a.vx += dx / distance * force
        a.vy += dy / distance * force
        b.vx -= dx / distance * force
        b.vy -= dy / distance * force
      }
    }
    for (const edge of edges) {
      const a = byId.get(edge.from)!
      const b = byId.get(edge.to)!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const distance = Math.sqrt(dx * dx + dy * dy) || 1
      const spring = (distance - 130) * 0.012 * alpha
      a.vx += dx / distance * spring * distance * 0.01
      a.vy += dy / distance * spring * distance * 0.01
      b.vx -= dx / distance * spring * distance * 0.01
      b.vy -= dy / distance * spring * distance * 0.01
    }
    for (const node of nodes) {
      node.vx += (width / 2 - node.x) * 0.0015 * alpha
      node.vy += (height / 2 - node.y) * 0.0015 * alpha
      node.vx *= 0.82
      node.vy *= 0.82
      node.x += Math.max(-14, Math.min(14, node.vx))
      node.y += Math.max(-14, Math.min(14, node.vy))
      node.x = Math.max(24, Math.min(width - 24, node.x))
      node.y = Math.max(52, Math.min(height - 30, node.y))
    }
    alpha *= 0.995
  }

  return { nodes: nodes.map(({ x, y, ...node }) => ({ ...node, x, y })) }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function nodeRadius(node: GraphNode): number {
  return 6 + Math.min(10, Math.max(0, node.degree) * 2)
}

function statusColor(status: string): string {
  return Object.hasOwn(STATUS_COLORS, status) ? STATUS_COLORS[status]! : '#4f8cff'
}

function nodeMatches(node: GraphNode, query: string): boolean {
  if (query === '') return true
  const needle = query.toLowerCase()
  return node.title.toLowerCase().includes(needle)
    || node.id.toLowerCase().includes(needle)
    || node.status.toLowerCase().includes(needle)
    || node.tags.some(tag => tag.toLowerCase().includes(needle))
}

/** Static SVG markup, exported so the real-data layout can be verified in Node. */
export function renderGraphSvgMarkup(
  graph: GraphData,
  layout: GraphLayout,
  query = '',
  selectedId: string | null = null,
  hotId: string | null = null,
  positions: ReadonlyMap<string, GraphPoint> = new Map(),
): string {
  const byId = new Map(layout.nodes.map(node => [node.id, node]))
  const matching = new Set(graph.nodes.filter(node => nodeMatches(node, query)).map(node => node.id))
  const focusId = hotId ?? selectedId
  const neighbors = new Set<string>()
  if (focusId !== null) {
    neighbors.add(focusId)
    for (const edge of graph.edges) {
      if (edge.from === focusId) neighbors.add(edge.to)
      if (edge.to === focusId) neighbors.add(edge.from)
    }
  }

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="tmm-graph-svg" viewBox="0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Topics 依赖关系图">`,
    '<defs>',
    `<marker id="tmm-graph-arrow-depends" viewBox="0 0 8 8" refX="14" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="${EDGE_COLORS.depends}"/></marker>`,
    '</defs>',
    '<g class="tmm-graph-edges">',
  ]
  for (const edge of graph.edges) {
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (from === undefined || to === undefined) continue
    const a = positions.get(edge.from) ?? from
    const b = positions.get(edge.to) ?? to
    const dim = query !== '' && !matching.has(edge.from) && !matching.has(edge.to)
    const hot = focusId !== null && (edge.from === focusId || edge.to === focusId)
    const classes = ['tmm-graph-edge', `tmm-graph-edge-${edge.via}`]
    if (dim) classes.push('is-dim')
    if (hot) classes.push('is-hot')
    const marker = edge.via === 'depends' ? ` marker-end="url(#tmm-graph-arrow-depends)"` : ''
    const dash = edge.via === 'link' ? ' stroke-dasharray="5 4"' : ''
    lines.push(`<line class="${classes.join(' ')}" x1="${a.x.toFixed(2)}" y1="${a.y.toFixed(2)}" x2="${b.x.toFixed(2)}" y2="${b.y.toFixed(2)}" stroke="${EDGE_COLORS[edge.via]}"${dash}${marker}/>`)
  }
  lines.push('</g>', '<g class="tmm-graph-nodes">')
  for (const node of layout.nodes) {
    const point = positions.get(node.id) ?? node
    const radius = nodeRadius(node)
    const title = node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title
    const dim = !matching.has(node.id)
    const selected = node.id === selectedId
    const hot = focusId !== null && neighbors.has(node.id)
    const classes = ['tmm-graph-node']
    if (dim) classes.push('is-dim')
    if (selected) classes.push('is-selected')
    if (hot) classes.push('is-hot')
    const fill = statusColor(node.status)
    lines.push(
      `<g class="${classes.join(' ')}" data-node-id="${escapeHtml(node.id)}" transform="translate(${point.x.toFixed(2)},${point.y.toFixed(2)})" role="button" tabindex="0" aria-label="${escapeHtml(`${node.title}，${node.status}`)}">`,
      `<circle r="${radius}" fill="${fill}"/>`,
      `<text y="${radius + 13}" text-anchor="middle">${escapeHtml(title)}</text>`,
      '</g>',
    )
  }
  lines.push('</g>', '</svg>')
  return lines.join('\n')
}

interface GraphRect {
  left: number
  top: number
  width: number
  height: number
}

interface GraphDomElement {
  closest(selector: string): GraphDomElement | null
  querySelector(selector: string): GraphDomElement | null
  querySelectorAll(selector: string): ArrayLike<GraphDomElement>
  getAttribute(name: string): string | null
  textContent: string | null
  click(): void
  getBoundingClientRect(): GraphRect
  setPointerCapture?(pointerId: number): void
  releasePointerCapture?(pointerId: number): void
  addEventListener?(type: 'wheel', listener: (event: GraphWheelEvent) => void, options?: { passive: boolean }): void
  removeEventListener?(type: 'wheel', listener: (event: GraphWheelEvent) => void): void
}

/** The wheel-event slice the zoom handler needs (no DOM lib in tsconfig). */
interface GraphWheelEvent {
  clientX: number
  clientY: number
  deltaY: number
  preventDefault(): void
}

interface GraphPointerEvent {
  target: GraphDomElement
  currentTarget: GraphDomElement
  pointerId: number
  button?: number
  /** Standard PointerEvent field; synthetic events may omit it, so every
   *  check must guard with `typeof === 'number'` before testing bits. */
  buttons?: number
  clientX: number
  clientY: number
  preventDefault(): void
  stopPropagation(): void
}

interface GraphInputEvent {
  currentTarget: { value: string }
}

interface GraphKeyboardEvent {
  key: string
  target: GraphDomElement
  currentTarget: GraphDomElement
  preventDefault(): void
  stopPropagation(): void
}

interface DragState {
  id: string
  pointerId: number
  startX: number
  startY: number
  moved: boolean
}

/** Zoom/pan viewport for the graph canvas, applied as a CSS transform on the SVG wrapper. */
interface GraphView {
  scale: number
  tx: number
  ty: number
}

const GRAPH_VIEW_MIN = 0.35
const GRAPH_VIEW_MAX = 3

/** Background press: drag empty canvas space to pan the view. */
interface PanState {
  pointerId: number
  startX: number
  startY: number
  startTx: number
  startTy: number
  moved: boolean
}

/** Pointer movement below this distance is a click, not a drag. */
export function hasCrossedGraphDragThreshold(
  drag: Pick<DragState, 'startX' | 'startY'>,
  clientX: number,
  clientY: number,
): boolean {
  return Math.hypot(clientX - drag.startX, clientY - drag.startY) >= 3
}

interface HoverState {
  id: string
  left: number
  top: number
  transform: string
}

function closestNode(target: GraphDomElement): GraphDomElement | null {
  return target.closest?.('[data-node-id]') ?? null
}

function clientToGraphPoint(svg: GraphDomElement, clientX: number, clientY: number, view: GraphView = { scale: 1, tx: 0, ty: 0 }): GraphPoint {
  const rect = svg.getBoundingClientRect()
  // The SVG wrapper carries a CSS translate+scale transform, so the measured
  // rect is the transformed one — divide the view out before the fit math.
  const rx = (clientX - rect.left) / view.scale
  const ry = (clientY - rect.top) / view.scale
  const width = rect.width / view.scale
  const height = rect.height / view.scale
  const scale = Math.min(width / GRAPH_WIDTH, height / GRAPH_HEIGHT) || 1
  const offsetX = (width - GRAPH_WIDTH * scale) / 2
  const offsetY = (height - GRAPH_HEIGHT * scale) / 2
  return {
    x: Math.max(24, Math.min(GRAPH_WIDTH - 24, (rx - offsetX) / scale)),
    y: Math.max(52, Math.min(GRAPH_HEIGHT - 30, (ry - offsetY) / scale)),
  }
}

const GRAPH_CSS = `
.tmm-graph-tab{color:var(--tmm-text);font-size:13px}
.tmm-graph-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;color:var(--tmm-text-dim);font-size:12px}
.tmm-graph-toolbar .tmm-spacer{flex:1}
.tmm-graph-tools{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:12px}
.tmm-graph-search{flex:1 1 260px;max-width:360px;background:var(--tmm-bg-elev);border:1px solid var(--tmm-border);color:var(--tmm-text);border-radius:var(--tmm-radius-sm);padding:7px 11px;font:inherit;font-size:13px}
.tmm-graph-search:focus{outline:none;border-color:var(--tmm-accent)}
.tmm-graph-search::placeholder{color:var(--tmm-text-faint)}
.tmm-graph-legend{display:flex;align-items:center;gap:14px;flex-wrap:wrap;color:var(--tmm-text-dim);font-size:12px}
.tmm-graph-legend-item{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.tmm-graph-legend-line{width:18px;height:0;border-top:2px solid #4f8cff}
.tmm-graph-legend-line.is-link{border-top-color:#54d68a;border-top-style:dashed}
.tmm-graph-legend-dot{width:8px;height:8px;border-radius:50%;background:#54d68a}
.tmm-graph-layout{display:flex;align-items:flex-start;flex-wrap:wrap;gap:16px;max-width:1280px}
.tmm-graph-main{flex:1 1 640px;min-width:0}
.tmm-graph-canvas{position:relative;overflow:hidden;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);background:var(--tmm-bg-elev);touch-action:none}
.tmm-graph-svg{display:block;width:100%;height:520px;touch-action:none;user-select:none}
.tmm-graph-edge{stroke-width:1.4;stroke-opacity:.5;transition:stroke-opacity .15s}
.tmm-graph-edge.is-dim{stroke-opacity:.06}
.tmm-graph-edge.is-hot{stroke-width:2;stroke-opacity:.95}
.tmm-graph-node{cursor:grab;outline:none;transition:opacity .15s}
.tmm-graph-node:active{cursor:grabbing}
.tmm-graph-node circle{stroke:var(--tmm-bg-elev);stroke-width:1.5}
.tmm-graph-node text{fill:var(--tmm-text-dim);font-size:11px;text-anchor:middle;pointer-events:none;paint-order:stroke;stroke:var(--tmm-bg-elev);stroke-width:3px;stroke-linejoin:round}
.tmm-graph-reset{appearance:none;border:1px solid var(--tmm-border);background:var(--tmm-bg-elev);color:var(--tmm-text);font:inherit;font-size:12px;padding:5px 12px;border-radius:var(--tmm-radius-sm);cursor:pointer}
.tmm-graph-reset:hover{border-color:var(--tmm-accent);color:var(--tmm-accent)}
.tmm-graph-zoom-hint{color:var(--tmm-text-faint);font-size:12px;white-space:nowrap}
.tmm-graph-node.is-dim{opacity:.12}
.tmm-graph-node.is-hot circle{stroke:#f5a623;stroke-width:2.5}
.tmm-graph-node.is-hot text{fill:#ffd27a}
.tmm-graph-node.is-selected circle{stroke:#fff;stroke-width:3}
.tmm-graph-node:focus-visible circle{stroke:#fff;stroke-width:3}
.tmm-graph-tooltip{position:absolute;z-index:2;max-width:320px;padding:10px 12px;border:1px solid #33404c;border-radius:8px;background:#1c242d;box-shadow:0 6px 24px rgba(0,0,0,.45);pointer-events:none}
.tmm-graph-tooltip-title{color:#8ec7ff;font-weight:600;margin-bottom:3px}
.tmm-graph-tooltip-meta{color:#9aa7b3;font-size:12px}
.tmm-graph-tooltip-text{color:#c4cdd6;font-size:12px;margin-top:5px;white-space:pre-wrap}
.tmm-graph-summary{flex:0 1 300px;min-width:260px;align-self:flex-start;position:sticky;top:0;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);background:var(--tmm-bg-elev);padding:16px;transform:translateX(24px);opacity:.45;transition:transform .2s,opacity .2s,border-color .2s}
.tmm-graph-summary.is-show{transform:none;opacity:1;border-color:#3b4c67}
.tmm-graph-summary-kicker{color:var(--tmm-text-faint);font-size:11px;letter-spacing:1px;margin-bottom:8px}
.tmm-graph-summary-title{font-size:14px;font-weight:600;margin-bottom:8px;overflow-wrap:anywhere}
.tmm-graph-summary-tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.tmm-graph-summary-tag{color:#8ec7ff;background:var(--tmm-accent-soft);border-radius:4px;padding:1px 6px;font-size:11px}
.tmm-graph-summary-status{display:inline-flex;align-items:center;gap:6px;color:var(--tmm-text-dim);font-size:12px;margin-bottom:10px}
.tmm-graph-summary-text{color:var(--tmm-text-dim);font-size:12px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.tmm-graph-summary-slug{color:var(--tmm-text-faint);font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere;margin:10px 0}
.tmm-graph-jump{appearance:none;width:100%;display:flex;align-items:center;justify-content:center;gap:7px;margin-top:14px;border:1px solid var(--tmm-accent);border-radius:var(--tmm-radius-sm);background:var(--tmm-accent-soft);color:var(--tmm-accent);font:inherit;font-size:13px;padding:8px;cursor:pointer}
.tmm-graph-jump:hover{background:var(--tmm-accent);color:#fff}
.tmm-graph-empty{padding:40px 20px;border:1px dashed var(--tmm-border);border-radius:var(--tmm-radius);text-align:center;color:var(--tmm-text-faint)}
`

/** Body of the Graph tab: enter-tab RPC load, static SVG, search, drag and summary. */
function createGraphTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const [query, setQuery] = React.useState('')
  const [positions, setPositions] = React.useState<ReadonlyMap<string, GraphPoint>>(new Map())
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [hover, setHover] = React.useState<HoverState | null>(null)
  const [view, setView] = React.useState<GraphView>({ scale: 1, tx: 0, ty: 0 })
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)
  const positionsRef = React.useRef<ReadonlyMap<string, GraphPoint>>(new Map())
  const dragRef = React.useRef<DragState | null>(null)
  const panRef = React.useRef<PanState | null>(null)
  const viewRef = React.useRef<GraphView>({ scale: 1, tx: 0, ty: 0 })
  const canvasRef = React.useRef<GraphDomElement | null>(null)
  const suppressClickRef = React.useRef<string | null>(null)
  const layoutCache = React.useRef<{ graph: GraphData; layout: GraphLayout } | null>(null)

  async function refresh(): Promise<void> {
    const seq = ++requestSeq.current
    setState({ status: 'loading' })
    setSelectedId(null)
    setHover(null)
    dragRef.current = null
    positionsRef.current = new Map()
    setPositions(new Map())
    try {
      const value = await ctx.fetchPanelData(props.connection, tab.endpoint)
      const data = normalizeGraphData(value)
      if (data === undefined) throw new Error('graph RPC 返回了无效数据')
      if (mounted.current && seq === requestSeq.current) setState({ status: 'ready', data })
    } catch (error) {
      if (mounted.current && seq === requestSeq.current) {
        setState({ status: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  React.useEffect(() => {
    mounted.current = true
    void refresh()
    return () => {
      mounted.current = false
      requestSeq.current += 1
      dragRef.current = null
      panRef.current = null
    }
  }, [])

  // Wheel zoom, anchored at the cursor. A native non-passive listener is
  // required: React registers wheel handlers as passive, so preventDefault
  // (keeping the host page from scrolling under the canvas) would be ignored.
  React.useEffect(() => {
    const el = canvasRef.current
    if (el === null || typeof el.addEventListener !== 'function') return
    const onWheel = (event: GraphWheelEvent): void => {
      event.preventDefault()
      const current = viewRef.current
      const rect = el.getBoundingClientRect()
      const cx = event.clientX - rect.left
      const cy = event.clientY - rect.top
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
      const scale = Math.min(GRAPH_VIEW_MAX, Math.max(GRAPH_VIEW_MIN, current.scale * factor))
      const tx = cx - ((cx - current.tx) / current.scale) * scale
      const ty = cy - ((cy - current.ty) / current.scale) * scale
      const next = { scale, tx, ty }
      viewRef.current = next
      setView(next)
    }
    const addListener = el.addEventListener
    const removeListener = el.removeEventListener
    if (typeof addListener !== 'function' || typeof removeListener !== 'function') return
    addListener('wheel', onWheel, { passive: false })
    return () => { removeListener('wheel', onWheel) }
  }, [state.status])

  const graph = state.status === 'ready' ? state.data as GraphData : undefined
  if (graph !== undefined && layoutCache.current?.graph !== graph) {
    layoutCache.current = { graph, layout: layoutGraph(graph) }
  }
  const cachedLayout = layoutCache.current
  const layout = cachedLayout !== null && cachedLayout.graph === graph ? cachedLayout.layout : undefined

  function endDrag(event: GraphPointerEvent): void {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    suppressClickRef.current = drag.id
    if (!drag.moved) setSelectedId(drag.id)
    try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* capture may already be released */ }
    dragRef.current = null
  }

  /**
   * Abandon the current press without selecting: release capture, keep the
   * one-shot click suppress and drop the drag state. Used for pointercancel
   * and for the off-canvas button-release recovery below.
   */
  function cancelDrag(event: GraphPointerEvent): void {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    suppressClickRef.current = drag.id
    try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* capture may already be released */ }
    dragRef.current = null
  }

  function onPointerDown(event: GraphPointerEvent): void {
    // Synthetic events (assistive tech, tests) may omit button — let them pass;
    // only a real non-primary button press is rejected.
    if (event.button !== undefined && event.button !== 0) return
    const element = closestNode(event.target)
    const id = element?.getAttribute('data-node-id')
    const svg = event.currentTarget.querySelector('svg')
    if (id == null || svg === null || layout === undefined) {
      // Background press: drag empty canvas space to pan the view.
      if (event.currentTarget === canvasRef.current || canvasRef.current === null) {
        panRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startTx: viewRef.current.tx,
          startTy: viewRef.current.ty,
          moved: false,
        }
      }
      return
    }
    panRef.current = null
    dragRef.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false }
    suppressClickRef.current = null
  }

  function onPointerMove(event: GraphPointerEvent): void {
    const pan = panRef.current
    if (pan !== null && pan.pointerId === event.pointerId) {
      if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
        panRef.current = null
        return
      }
      if (!pan.moved && Math.hypot(event.clientX - pan.startX, event.clientY - pan.startY) < 3) return
      pan.moved = true
      const next = {
        scale: viewRef.current.scale,
        tx: pan.startTx + (event.clientX - pan.startX),
        ty: pan.startTy + (event.clientY - pan.startY),
      }
      viewRef.current = next
      setView(next)
      return
    }
    const drag = dragRef.current
    if (drag !== null && drag.pointerId === event.pointerId) {
      // Before capture arms, a pointerup outside the canvas never reaches us;
      // a buttonless cursor moving back in must not resume a sticky drag.
      if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
        cancelDrag(event)
        return
      }
      if (!drag.moved && !hasCrossedGraphDragThreshold(drag, event.clientX, event.clientY)) return
      const svg = event.currentTarget.querySelector('svg')
      if (svg === null) return
      event.preventDefault()
      if (!drag.moved) {
        drag.moved = true
        setHover(null)
        try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* delegated dragging still works without capture */ }
      }
      const point = clientToGraphPoint(svg, event.clientX, event.clientY, viewRef.current)
      const next = new Map(positionsRef.current).set(drag.id, point)
      positionsRef.current = next
      setPositions(next)
      return
    }
    const element = closestNode(event.target)
    const id = element?.getAttribute('data-node-id') ?? null
    if (id === null) {
      if (hover !== null) setHover(null)
      return
    }
    if (hover?.id === id) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const placeLeft = x > rect.width - 340
    const placeAbove = y > 150
    setHover({
      id,
      left: placeLeft ? x - 12 : x + 14,
      top: placeAbove ? y - 12 : y + 14,
      transform: `${placeLeft ? 'translateX(-100%)' : ''}${placeAbove ? ' translateY(-100%)' : ''}`.trim(),
    })
  }

  function onPointerUp(event: GraphPointerEvent): void {
    panRef.current = null
    endDrag(event)
  }

  function onPointerCancel(event: GraphPointerEvent): void {
    // A cancelled gesture (touch takeover, system gesture, blur) must never
    // select — only release capture and drop the press.
    panRef.current = null
    cancelDrag(event)
  }

  function onPointerLeave(): void {
    panRef.current = null
    const drag = dragRef.current
    if (drag !== null) {
      // Left the canvas before capture armed: no pointerup will arrive here,
      // so the press is abandoned — drop it and the stale tooltip.
      if (!drag.moved) {
        dragRef.current = null
        setHover(null)
      }
      return
    }
    setHover(null)
  }

  /** Double-click on empty canvas resets the zoom/pan view. */
  function onDoubleClick(event: { target: GraphDomElement }): void {
    if (closestNode(event.target) !== null) return
    const next = { scale: 1, tx: 0, ty: 0 }
    viewRef.current = next
    setView(next)
  }

  function onClick(event: { target: GraphDomElement }): void {
    // One-shot consumption: clear first so a trailing drag click that lands
    // on the canvas (not a node) cannot poison the next real click.
    const suppressed = suppressClickRef.current
    suppressClickRef.current = null
    const id = closestNode(event.target)?.getAttribute('data-node-id') ?? null
    if (id === null) return
    if (suppressed === id) return
    setSelectedId(id)
  }

  function onKeyDown(event: GraphKeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const id = closestNode(event.target)?.getAttribute('data-node-id')
    if (id == null) return
    event.preventDefault()
    event.stopPropagation()
    setSelectedId(id)
  }

  const statusText = state.status === 'loading' ? '加载中…' : state.status === 'ready' ? '数据已加载' : '刷新失败'
  const selected = graph?.nodes.find(node => node.id === selectedId)
  const hovered = graph?.nodes.find(node => node.id === hover?.id)
  const visibleCount = graph?.nodes.filter(node => nodeMatches(node, query)).length ?? 0

  function renderReady(readyGraph: GraphData, readyLayout: GraphLayout): unknown {
    return h('div', { className: 'tmm-graph-ready' },
      h('div', { className: 'tmm-graph-tools' },
        h('input', {
          className: 'tmm-graph-search', type: 'search', value: query,
          placeholder: '搜索标题 / slug / 标签…', 'aria-label': '搜索关系图节点',
          onChange: (event: GraphInputEvent) => setQuery(event.currentTarget.value),
        }),
          h('div', { className: 'tmm-graph-legend', 'aria-label': '关系图图例' },
          h('span', { className: 'tmm-graph-legend-item' }, h('i', { className: 'tmm-graph-legend-line' }), 'depends 边'),
          h('span', { className: 'tmm-graph-legend-item' }, h('i', { className: 'tmm-graph-legend-line is-link' }), 'link 边'),
          h('span', { className: 'tmm-graph-legend-item' }, h('i', { className: 'tmm-graph-legend-dot', style: { background: STATUS_COLORS.stable } }), 'stable'),
          h('span', { className: 'tmm-graph-legend-item' }, h('i', { className: 'tmm-graph-legend-dot', style: { background: STATUS_COLORS.draft } }), 'draft'),
          h('span', { className: 'tmm-graph-legend-item' }, h('i', { className: 'tmm-graph-legend-dot', style: { background: STATUS_COLORS.deprecated } }), 'deprecated'),
        ),
          h('span', { className: 'tmm-graph-zoom-hint' }, `滚轮缩放 · 拖空白平移 · 双击空白复位 · ${Math.round(view.scale * 100)}%`),
          h('button', {
            className: 'tmm-graph-reset',
            onClick: () => {
              const next = { scale: 1, tx: 0, ty: 0 }
              viewRef.current = next
              setView(next)
            },
          }, '重置视图'),
        ),
      readyGraph.nodes.length === 0
        ? h('div', { className: 'tmm-graph-empty' }, 'Bundle 里还没有 Topic，无从画起。')
        : h('div', { className: 'tmm-graph-layout' },
          h('div', { className: 'tmm-graph-main' },
            h('div', {
              className: 'tmm-graph-canvas',
              ref: canvasRef,
              onPointerDown, onPointerMove, onPointerUp, onPointerCancel,
              onPointerLeave, onClick, onKeyDown, onDoubleClick,
            },
            h('div', {
              style: {
                transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
                transformOrigin: '0 0',
                willChange: 'transform',
              },
              dangerouslySetInnerHTML: {
                __html: renderGraphSvgMarkup(readyGraph, readyLayout, query, selectedId, hover?.id ?? null, positions),
              },
            }),
            hovered !== undefined && hover !== null
              ? h('div', {
                className: 'tmm-graph-tooltip', role: 'tooltip',
                style: { left: hover.left, top: hover.top, transform: hover.transform },
              },
              h('div', { className: 'tmm-graph-tooltip-title' }, hovered.title),
              h('div', { className: 'tmm-graph-tooltip-meta' }, `${hovered.id} · ${hovered.status}`),
              conclusionExcerpt(readyGraph.conclusions.get(hovered.id) ?? '') !== ''
                ? h('div', { className: 'tmm-graph-tooltip-text' }, conclusionExcerpt(readyGraph.conclusions.get(hovered.id) ?? ''))
                : null,
              )
              : null,
            ),
          ),
          h('aside', { className: `tmm-graph-summary${selected === undefined ? '' : ' is-show'}`, 'aria-live': 'polite' },
            h('div', { className: 'tmm-graph-summary-kicker' }, '节点摘要'),
            selected === undefined
              ? h('div', { className: 'tmm-graph-summary-title' }, '未选中')
              : h('div', { className: 'tmm-graph-summary-title' }, selected.title),
            selected === undefined
              ? h('div', { className: 'tmm-graph-summary-text' }, '点击图中任一节点查看结论与状态。')
              : h('div', null,
                h('div', { className: 'tmm-graph-summary-tags' },
                  ...selected.tags.map((tag, index) => h('span', { key: `${tag}-${index}`, className: 'tmm-graph-summary-tag' }, `#${tag}`)),
                ),
                h('div', { className: 'tmm-graph-summary-status' },
                  h('i', { className: 'tmm-graph-legend-dot', style: { background: statusColor(selected.status) } }),
                  `状态：${selected.status}`,
                ),
                h('div', { className: 'tmm-graph-summary-text' }, conclusionExcerpt(readyGraph.conclusions.get(selected.id) ?? '') || '该 Topic 暂无结论。'),
                h('div', { className: 'tmm-graph-summary-slug' }, selected.id),
                h('button', {
                  type: 'button', className: 'tmm-graph-jump',
                  onClick: () => ctx.activateTab('topics', { topicId: selected.id }),
                },
                ctx.strokeIcon(ctx.iconSize({ size: 14 }), [['path', { d: 'M7 17L17 7M17 7H9M17 7v8' }]]),
                '跳转 Topics',
                ),
              ),
          ),
        ),
    )
  }

  let content: unknown = null
  if (state.status === 'loading') {
    content = h('div', { className: 'tmm-placeholder' }, h('p', { className: 'tmm-placeholder-note' }, '加载中…'))
  } else if (state.status === 'error') {
    content = h('div', { className: 'tmm-placeholder' }, h('p', { className: 'tmm-placeholder-note' }, state.error ?? '未知错误'))
  } else if (graph !== undefined && layout !== undefined) {
    content = renderReady(graph, layout)
  }

  return h('div', { className: 'tmm-graph-tab' },
    h('style', null, GRAPH_CSS),
    h('div', { className: 'tmm-graph-toolbar' },
      h('span', { className: `tmm-load-state tmm-load-state-${state.status}` }, statusText),
      state.status === 'ready' && graph !== undefined
        ? h('span', null, `${visibleCount} / ${graph.nodes.length} 节点 · ${graph.edges.length} 条边`)
        : null,
      h('span', { className: 'tmm-spacer' }),
      h('button', {
        type: 'button', className: 'tmm-refresh', disabled: state.status === 'loading',
        onClick: () => { void refresh() },
      }, '刷新'),
    ),
    content,
  )
}

/** Registry entry of the Graph tab (label / icon / endpoint = the approved prototype). */
export function createGraphTab(ctx: TabContext): TabRegistration {
  return {
    id: 'graph',
    label: 'Graph',
    icon: props => ctx.strokeIcon(ctx.iconSize(props), [
      ['circle', { cx: 5, cy: 6, r: 2.5 }],
      ['circle', { cx: 19, cy: 6, r: 2.5 }],
      ['circle', { cx: 12, cy: 18, r: 2.5 }],
      ['path', { d: 'M7 7.5l3.5 8M17 7.5l-3.5 8M7.5 6h9' }],
    ]),
    title: '依赖图',
    note: '展示主题依赖与链接关系，支持搜索、拖动节点和查看主题摘要。',
    endpoint: 'graph',
    render: props => createGraphTabBody(ctx, props),
  }
}
