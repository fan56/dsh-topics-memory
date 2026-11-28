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

/** Viewport transform mapping world layout coordinates into the 960x560 SVG viewBox. */
export interface GraphView {
  scale: number
  tx: number
  ty: number
}

export type GraphLodTier = 'overview' | 'standard' | 'detail'

export interface GraphLod {
  tier: GraphLodTier
  label: string
  radiusScale: number
  fontSize: number
  maxTitleChars: number
  showSublabel: boolean
  showPill: boolean
}

const GRAPH_WIDTH = 960
const GRAPH_HEIGHT = 560
const MAX_LAYOUT_ITERATIONS = 50
const GRAPH_VIEW_MIN = 0.35
const GRAPH_VIEW_MAX = 6
const DEFAULT_GRAPH_VIEW: GraphView = { scale: 1, tx: 0, ty: 0 }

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
 * Dense graphs (>12 nodes) seed via golden-angle phyllotaxis across an expanded
 * world box and finish with a short overlap-resolution pass.
 */
export function layoutGraph(
  graph: Pick<GraphData, 'nodes' | 'edges'>,
  width = GRAPH_WIDTH,
  height = GRAPH_HEIGHT,
  iterations = MAX_LAYOUT_ITERATIONS,
): GraphLayout {
  const count = Math.min(MAX_LAYOUT_ITERATIONS, Math.max(0, Math.floor(iterations)))
  const dense = count > 0 && graph.nodes.length > 12
  const spanScale = dense
    ? (graph.nodes.length <= 22 ? 1 : Math.min(2.4, Math.sqrt(graph.nodes.length / 22)))
    : 1
  const worldW = width * spanScale
  const worldH = height * spanScale
  const minX = width / 2 - worldW / 2 + 24
  const maxX = width / 2 + worldW / 2 - 24
  const minY = height / 2 - worldH / 2 + 52
  const maxY = height / 2 + worldH / 2 - 30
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

  if (dense) {
    const goldenAngle = Math.PI * (3 - Math.sqrt(5))
    const maxR = Math.min(worldW, worldH) * 0.42
    const ranked = nodes.map((node, index) => ({ node, index }))
      .sort((a, b) => b.node.degree - a.node.degree || a.index - b.index)
    for (let rank = 0; rank < ranked.length; rank += 1) {
      const target = ranked[rank]!.node
      const r = ranked.length <= 1 ? 0 : Math.sqrt((rank + 0.5) / ranked.length) * maxR
      const theta = rank * goldenAngle
      target.x = Math.max(minX, Math.min(maxX, width / 2 + Math.cos(theta) * r))
      target.y = Math.max(minY, Math.min(maxY, height / 2 + Math.sin(theta) * r))
    }
  }

  const byId = new Map(nodes.map(node => [node.id, node]))
  const edges = graph.edges.filter(edge => byId.has(edge.from) && byId.has(edge.to))
  const repulsion = 2600 * spanScale
  const desiredLen = 130 * (dense ? 0.9 + spanScale * 0.2 : 1)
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
        const force = repulsion / distanceSquared * alpha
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
      const spring = (distance - desiredLen) * 0.012 * alpha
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
      node.x = Math.max(minX, Math.min(maxX, node.x))
      node.y = Math.max(minY, Math.min(maxY, node.y))
    }
    alpha *= 0.995
  }

  if (dense) {
    for (let pass = 0; pass < 4; pass += 1) {
      for (let i = 0; i < nodes.length; i += 1) {
        for (let j = i + 1; j < nodes.length; j += 1) {
          const a = nodes[i]!
          const b = nodes[j]!
          const dx = b.x - a.x
          const dy = b.y - a.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 0.01
          const minDist = nodeRadius(a) + nodeRadius(b) + 18
          if (dist < minDist) {
            const push = (minDist - dist) * 0.5
            const ux = dx / dist
            const uy = dy / dist
            a.x = Math.max(minX, Math.min(maxX, a.x - ux * push))
            a.y = Math.max(minY, Math.min(maxY, a.y - uy * push))
            b.x = Math.max(minX, Math.min(maxX, b.x + ux * push))
            b.y = Math.max(minY, Math.min(maxY, b.y + uy * push))
          }
        }
      }
    }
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

interface GraphLabelBox {
  left: number
  top: number
  right: number
  bottom: number
}

interface GraphLabelSpec {
  title: string
  sublabel?: string
  boxW: number
  pillY: number
  pillH: number
}

export interface GraphSvgRenderResult {
  svg: string
  lod: GraphLod
  visibleLabels: number
  totalVisibleNodes: number
}

/** Compute semantic LOD styling and label budget for a given zoom scale. */
export function computeGraphLod(scale: number): GraphLod {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1
  const radiusScale = s === 1
    ? 1
    : s < 1
      ? Math.max(0.62, Math.pow(s, 0.42))
      : Math.min(1.55, 1 + Math.log2(s) * 0.24)
  if (s < 0.65) {
    return { tier: 'overview', label: '概览', radiusScale, fontSize: 10.5, maxTitleChars: 14, showSublabel: false, showPill: false }
  }
  if (s < 1.5) {
    return { tier: 'standard', label: '标准', radiusScale, fontSize: 11, maxTitleChars: 18, showSublabel: false, showPill: false }
  }
  return {
    tier: 'detail',
    label: '细节',
    radiusScale,
    fontSize: s >= 2.4 ? 12 : 11.5,
    maxTitleChars: s >= 2.4 ? 36 : 26,
    showSublabel: s >= 2.2,
    showPill: true,
  }
}

/** Zoom around an SVG-space anchor point so the world coordinate underneath stays fixed. */
export function zoomGraphViewAt(view: GraphView, anchorX: number, anchorY: number, nextScale: number): GraphView {
  const clamped = Math.min(GRAPH_VIEW_MAX, Math.max(GRAPH_VIEW_MIN, Number.isFinite(nextScale) ? nextScale : view.scale))
  const safeScale = view.scale > 0 ? view.scale : 1
  const worldX = (anchorX - view.tx) / safeScale
  const worldY = (anchorY - view.ty) / safeScale
  return {
    scale: clamped,
    tx: anchorX - worldX * clamped,
    ty: anchorY - worldY * clamped,
  }
}

/** Fit a set of world coordinates comfortably inside the 960x560 SVG viewBox. */
export function computeGraphFitView(points: readonly GraphPoint[], padding = 52): GraphView {
  if (points.length === 0) return DEFAULT_GRAPH_VIEW
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const spanX = Math.max(120, maxX - minX)
  const spanY = Math.max(80, maxY - minY)
  const availW = Math.max(100, GRAPH_WIDTH - padding * 2)
  const availH = Math.max(80, GRAPH_HEIGHT - padding * 2)
  const scale = Math.min(2.2, Math.max(GRAPH_VIEW_MIN, Math.min(availW / spanX, availH / spanY)))
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  return {
    scale,
    tx: GRAPH_WIDTH / 2 - cx * scale,
    ty: GRAPH_HEIGHT / 2 - cy * scale,
  }
}

function computeInitialView(layout: GraphLayout): GraphView {
  if (layout.nodes.length === 0) return DEFAULT_GRAPH_VIEW
  const fitsDefault = layout.nodes.every(
    node => node.x >= 20 && node.x <= GRAPH_WIDTH - 20 && node.y >= 24 && node.y <= GRAPH_HEIGHT - 24,
  )
  return fitsDefault ? DEFAULT_GRAPH_VIEW : computeGraphFitView(layout.nodes)
}

function formatSvgNumber(value: number): string {
  return String(Number(value.toFixed(2)))
}

function truncateLabel(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0
  for (let i = 0; i < text.length; i += 1) {
    width += text.charCodeAt(i) > 0x2e7f ? fontSize : fontSize * 0.58
  }
  return width
}

function boxesOverlap(a: GraphLabelBox, b: GraphLabelBox): boolean {
  return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)
}

function computeGraphSvg(
  graph: GraphData,
  layout: GraphLayout,
  query = '',
  selectedId: string | null = null,
  hotId: string | null = null,
  positions: ReadonlyMap<string, GraphPoint> = new Map(),
  view: GraphView = DEFAULT_GRAPH_VIEW,
): GraphSvgRenderResult {
  const lod = computeGraphLod(view.scale)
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

  interface ProjectedNode {
    node: GraphLayoutNode
    index: number
    sx: number
    sy: number
    r: number
    dim: boolean
    selected: boolean
    isFocus: boolean
    isNeighbor: boolean
    isMatch: boolean
    inViewport: boolean
  }

  const projected: ProjectedNode[] = []
  const byId = new Map<string, ProjectedNode>()
  for (let index = 0; index < layout.nodes.length; index += 1) {
    const node = layout.nodes[index]!
    const point = positions.get(node.id) ?? node
    const sx = point.x * view.scale + view.tx
    const sy = point.y * view.scale + view.ty
    const r = nodeRadius(node) * lod.radiusScale
    const selected = node.id === selectedId
    const isFocus = selected || node.id === hotId
    const isNeighbor = focusId !== null && neighbors.has(node.id)
    const isMatch = query !== '' && matching.has(node.id)
    const dim = !matching.has(node.id) && !isFocus
    const inViewport = sx >= -80 && sx <= GRAPH_WIDTH + 80 && sy >= -50 && sy <= GRAPH_HEIGHT + 50
    const entry: ProjectedNode = {
      node, index, sx, sy, r, dim, selected, isFocus, isNeighbor, isMatch, inViewport,
    }
    projected.push(entry)
    byId.set(node.id, entry)
  }

  let totalVisibleNodes = 0
  for (const p of projected) {
    if (p.inViewport && !p.dim) {
      totalVisibleNodes += 1
    }
  }

  const labelCandidates = projected
    .filter(p => p.isFocus || (
      p.inViewport && !p.dim && (
        lod.tier !== 'overview'
        || p.isNeighbor
        || p.isMatch
        || (view.scale >= 0.5 && p.node.degree >= 2)
      )
    ))
    .sort((a, b) => {
      const score = (p: ProjectedNode): number => {
        if (p.selected) return 1_000_000
        if (p.isFocus) return 900_000
        if (p.isNeighbor) return 500_000 + p.node.degree * 10
        if (p.isMatch) return 300_000 + p.node.degree * 10
        return p.node.degree * 100
      }
      return score(b) - score(a) || a.index - b.index
    })

  const placedBoxes: GraphLabelBox[] = []
  const labelSpecs = new Map<string, GraphLabelSpec>()
  const collides = (box: GraphLabelBox): boolean => {
    for (const placed of placedBoxes) {
      if (boxesOverlap(box, placed)) return true
    }
    return false
  }

  for (const p of labelCandidates) {
    const title = truncateLabel(p.node.title, lod.maxTitleChars)
    const baselineY = p.sy + p.r + 13
    const titleW = Math.max(20, estimateTextWidth(title, lod.fontSize))
    const padX = lod.showPill ? 7 : 5
    const top = baselineY - lod.fontSize * 0.9 - 1
    const titleBottom = baselineY + lod.fontSize * 0.35 + 1
    const titleBox: GraphLabelBox = {
      left: p.sx - titleW / 2 - padX,
      top,
      right: p.sx + titleW / 2 + padX,
      bottom: titleBottom,
    }

    if (lod.showSublabel) {
      const sublabel = `${p.node.status} · ${truncateLabel(p.node.id, 20)}`
      const subFontSize = 9.5
      const subW = estimateTextWidth(sublabel, subFontSize)
      const fullW = Math.max(titleW, subW)
      const fullBottom = baselineY + subFontSize + 5
      const fullBox: GraphLabelBox = {
        left: p.sx - fullW / 2 - padX,
        top,
        right: p.sx + fullW / 2 + padX,
        bottom: fullBottom,
      }
      if (p.isFocus || !collides(fullBox)) {
        placedBoxes.push(fullBox)
        labelSpecs.set(p.node.id, { title, sublabel, boxW: fullW, pillY: top, pillH: fullBottom - top })
        continue
      }
    }

    if (p.isFocus || !collides(titleBox)) {
      placedBoxes.push(titleBox)
      labelSpecs.set(p.node.id, { title, boxW: titleW, pillY: top, pillH: titleBottom - top })
    }
  }

  let gridStep = 32 * (Number.isFinite(view.scale) && view.scale > 0 ? view.scale : 1)
  while (gridStep < 18) gridStep *= 2
  while (gridStep > 44) gridStep /= 2
  const gridOx = ((view.tx % gridStep) + gridStep) % gridStep
  const gridOy = ((view.ty % gridStep) + gridStep) % gridStep

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" class="tmm-graph-svg" data-lod="${lod.tier}" viewBox="0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Topics 依赖关系图">`,
    '<defs>',
    `<pattern id="tmm-graph-grid" width="${formatSvgNumber(gridStep)}" height="${formatSvgNumber(gridStep)}" x="${formatSvgNumber(gridOx)}" y="${formatSvgNumber(gridOy)}" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="rgba(140,160,190,0.18)"/></pattern>`,
    `<marker id="tmm-graph-arrow-depends" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="${EDGE_COLORS.depends}"/></marker>`,
    `<marker id="tmm-graph-arrow-depends-hot" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="#f5a623"/></marker>`,
    '</defs>',
    `<rect class="tmm-graph-bg" width="${GRAPH_WIDTH}" height="${GRAPH_HEIGHT}" fill="url(#tmm-graph-grid)"/>`,
    '<g class="tmm-graph-edges">',
  ]

  for (const edge of graph.edges) {
    const a = byId.get(edge.from)
    const b = byId.get(edge.to)
    if (a === undefined || b === undefined) continue
    const dim = query !== '' && !matching.has(edge.from) && !matching.has(edge.to)
    const hot = focusId !== null && (edge.from === focusId || edge.to === focusId)
    const classes = ['tmm-graph-edge', `tmm-graph-edge-${edge.via}`]
    if (dim) classes.push('is-dim')
    if (hot) classes.push('is-hot')
    const dx = b.sx - a.sx
    const dy = b.sy - a.sy
    const dist = Math.hypot(dx, dy)
    let x1 = a.sx
    let y1 = a.sy
    let x2 = b.sx
    let y2 = b.sy
    let marker = ''
    if (dist > a.r + b.r + 5) {
      const ux = dx / dist
      const uy = dy / dist
      const trimStart = a.r + 1.5
      const trimEnd = b.r + (edge.via === 'depends' ? 3.5 : 1.5)
      x1 = a.sx + ux * trimStart
      y1 = a.sy + uy * trimStart
      x2 = b.sx - ux * trimEnd
      y2 = b.sy - uy * trimEnd
      if (edge.via === 'depends') {
        marker = hot ? ' marker-end="url(#tmm-graph-arrow-depends-hot)"' : ' marker-end="url(#tmm-graph-arrow-depends)"'
      }
    }
    const dash = edge.via === 'link' ? ' stroke-dasharray="5 4"' : ''
    const stroke = hot ? '#f5a623' : EDGE_COLORS[edge.via]
    lines.push(`<line class="${classes.join(' ')}" x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}" stroke="${stroke}"${dash}${marker}/>`)
  }

  const paintOrder = projected.slice().sort((a, b) => {
    const rank = (p: ProjectedNode): number => {
      if (p.selected) return 5
      if (p.node.id === hotId) return 4
      if (p.isNeighbor) return 3
      if (p.dim) return 0
      return labelSpecs.has(p.node.id) ? 2 : 1
    }
    return rank(a) - rank(b) || a.index - b.index
  })

  lines.push('</g>', '<g class="tmm-graph-nodes">')
  for (const p of paintOrder) {
    const { node, sx, sy, r } = p
    const classes = ['tmm-graph-node']
    if (p.dim) classes.push('is-dim')
    if (p.selected) classes.push('is-selected')
    if (p.isNeighbor) classes.push('is-hot')
    const fill = statusColor(node.status)
    const spec = labelSpecs.get(node.id)
    lines.push(
      `<g class="${classes.join(' ')}" data-node-id="${escapeHtml(node.id)}" transform="translate(${sx.toFixed(2)},${sy.toFixed(2)})" role="button" tabindex="0" aria-label="${escapeHtml(`${node.title}，${node.status}`)}">`,
    )
    if (p.selected || node.id === hotId) {
      lines.push(`<circle class="tmm-graph-halo" r="${formatSvgNumber(r + 4.5)}" fill="none" stroke="${fill}"/>`)
    }
    lines.push(`<circle r="${formatSvgNumber(r)}" fill="${fill}"/>`)
    if (spec !== undefined) {
      const localBaseline = r + 13
      if (lod.showPill) {
        const pillX = -(spec.boxW / 2 + 5)
        const pillY = spec.pillY - sy
        const pillW = spec.boxW + 10
        lines.push(`<rect class="tmm-graph-label-bg" x="${formatSvgNumber(pillX)}" y="${formatSvgNumber(pillY)}" width="${formatSvgNumber(pillW)}" height="${formatSvgNumber(spec.pillH)}" rx="4"/>`)
      }
      lines.push(`<text class="tmm-graph-label" y="${formatSvgNumber(localBaseline)}" font-size="${formatSvgNumber(lod.fontSize)}" text-anchor="middle">${escapeHtml(spec.title)}</text>`)
      if (spec.sublabel !== undefined) {
        lines.push(`<text class="tmm-graph-sublabel" y="${formatSvgNumber(localBaseline + lod.fontSize + 2)}" text-anchor="middle">${escapeHtml(spec.sublabel)}</text>`)
      }
    }
    lines.push('</g>')
  }
  lines.push('</g>', '</svg>')
  return { svg: lines.join('\n'), lod, visibleLabels: labelSpecs.size, totalVisibleNodes }
}

/** Static SVG markup, exported so the real-data layout can be verified in Node. */
export function renderGraphSvgMarkup(
  graph: GraphData,
  layout: GraphLayout,
  query = '',
  selectedId: string | null = null,
  hotId: string | null = null,
  positions: ReadonlyMap<string, GraphPoint> = new Map(),
  view: GraphView = DEFAULT_GRAPH_VIEW,
): string {
  return computeGraphSvg(graph, layout, query, selectedId, hotId, positions, view).svg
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
  deltaMode?: number
  preventDefault(): void
}

interface GraphFrameHost {
  requestAnimationFrame?: (callback: (now: number) => void) => number
  cancelAnimationFrame?: (id: number) => void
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

/** Background press: drag empty canvas space to pan the view. */
interface PanState {
  pointerId: number
  startX: number
  startY: number
  startTx: number
  startTy: number
  fitScale: number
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

function closestHud(target: GraphDomElement): GraphDomElement | null {
  const hud = target.closest?.('[data-graph-hud]') ?? null
  return hud !== null && hud.getAttribute('data-graph-hud') === 'true' ? hud : null
}

function clientToSvgPoint(el: GraphDomElement, clientX: number, clientY: number): { vx: number; vy: number; fitScale: number } {
  const rect = el.getBoundingClientRect()
  const width = rect.width > 0 ? rect.width : GRAPH_WIDTH
  const height = rect.height > 0 ? rect.height : GRAPH_HEIGHT
  const fitScale = Math.min(width / GRAPH_WIDTH, height / GRAPH_HEIGHT) || 1
  const offsetX = (width - GRAPH_WIDTH * fitScale) / 2
  const offsetY = (height - GRAPH_HEIGHT * fitScale) / 2
  return {
    vx: (clientX - rect.left - offsetX) / fitScale,
    vy: (clientY - rect.top - offsetY) / fitScale,
    fitScale,
  }
}

function clientToGraphPoint(svg: GraphDomElement, clientX: number, clientY: number, view: GraphView = DEFAULT_GRAPH_VIEW): GraphPoint {
  const { vx, vy } = clientToSvgPoint(svg, clientX, clientY)
  const safeScale = view.scale > 0 ? view.scale : 1
  const wx = (vx - view.tx) / safeScale
  const wy = (vy - view.ty) / safeScale
  return {
    x: Math.max(-2400, Math.min(GRAPH_WIDTH + 2400, wx)),
    y: Math.max(-1600, Math.min(GRAPH_HEIGHT + 1600, wy)),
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
.tmm-graph-canvas{position:relative;overflow:hidden;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);background:var(--tmm-bg-elev);touch-action:none;cursor:grab}
.tmm-graph-canvas.is-panning{cursor:grabbing}
.tmm-graph-stage{width:100%;height:520px}
.tmm-graph-svg{display:block;width:100%;height:520px;touch-action:none;user-select:none}
.tmm-graph-bg{pointer-events:none}
.tmm-graph-edge{stroke-width:1.4;stroke-opacity:.5;transition:stroke-opacity .15s}
.tmm-graph-svg[data-lod="overview"] .tmm-graph-edge{stroke-width:1.1;stroke-opacity:.35}
.tmm-graph-edge.is-dim{stroke-opacity:.06}
.tmm-graph-edge.is-hot{stroke-width:2;stroke-opacity:.95}
.tmm-graph-node{cursor:grab;outline:none;transition:opacity .15s}
.tmm-graph-node:active{cursor:grabbing}
.tmm-graph-node circle{stroke:var(--tmm-bg-elev);stroke-width:1.5}
.tmm-graph-halo{stroke-width:1.6;stroke-opacity:.55;pointer-events:none}
.tmm-graph-label-bg{fill:var(--tmm-bg-elev);fill-opacity:.88;stroke:var(--tmm-border);stroke-width:1;pointer-events:none}
.tmm-graph-node text{fill:var(--tmm-text-dim);font-size:11px;text-anchor:middle;pointer-events:none;paint-order:stroke;stroke:var(--tmm-bg-elev);stroke-width:3px;stroke-linejoin:round}
.tmm-graph-node .tmm-graph-sublabel{fill:var(--tmm-text-faint);font-size:9.5px;stroke-width:2.5px}
.tmm-graph-reset{appearance:none;border:1px solid var(--tmm-border);background:var(--tmm-bg-elev);color:var(--tmm-text);font:inherit;font-size:12px;padding:5px 12px;border-radius:var(--tmm-radius-sm);cursor:pointer}
.tmm-graph-reset:hover{border-color:var(--tmm-accent);color:var(--tmm-accent)}
.tmm-graph-zoom-hint{color:var(--tmm-text-faint);font-size:12px;white-space:nowrap}
.tmm-graph-lod-badge{position:absolute;top:10px;left:12px;z-index:2;pointer-events:none;padding:3px 9px;border:1px solid var(--tmm-border);border-radius:999px;background:var(--tmm-bg-elev);opacity:.9;color:var(--tmm-text-dim);font-size:11px;font-variant-numeric:tabular-nums}
.tmm-graph-hud{position:absolute;right:12px;bottom:12px;z-index:2;display:inline-flex;align-items:center;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius-sm);background:var(--tmm-bg-elev);box-shadow:0 4px 14px rgba(0,0,0,.22);overflow:hidden}
.tmm-graph-hud-btn,.tmm-graph-hud-pct{appearance:none;border:none;background:transparent;color:var(--tmm-text);font:inherit;font-size:12px;line-height:1;padding:7px 10px;cursor:pointer}
.tmm-graph-hud-btn+.tmm-graph-hud-pct,.tmm-graph-hud-pct+.tmm-graph-hud-btn,.tmm-graph-hud-btn+.tmm-graph-hud-btn{border-left:1px solid var(--tmm-border)}
.tmm-graph-hud-pct{min-width:50px;color:var(--tmm-text-dim);font-variant-numeric:tabular-nums}
.tmm-graph-hud-btn:hover:not(:disabled),.tmm-graph-hud-pct:hover:not(:disabled){background:var(--tmm-bg-hover);color:var(--tmm-accent)}
.tmm-graph-hud-btn:disabled{opacity:.4;cursor:not-allowed}
.tmm-graph-node.is-dim{opacity:.12}
.tmm-graph-node.is-hot circle{stroke:#f5a623;stroke-width:2.5}
.tmm-graph-node.is-hot .tmm-graph-label{fill:#f5a623}
.tmm-graph-node.is-selected circle{stroke:var(--tmm-text);stroke-width:2.5}
.tmm-graph-node:focus-visible circle{stroke:var(--tmm-text);stroke-width:2.5}
.tmm-graph-tooltip{position:absolute;z-index:3;max-width:320px;padding:10px 12px;border:1px solid var(--tmm-border);border-radius:8px;background:var(--tmm-bg-elev);box-shadow:0 6px 24px rgba(0,0,0,.3);pointer-events:none}
.tmm-graph-tooltip-title{color:var(--tmm-accent);font-weight:600;margin-bottom:3px}
.tmm-graph-tooltip-meta{color:var(--tmm-text-dim);font-size:12px}
.tmm-graph-tooltip-text{color:var(--tmm-text);font-size:12px;margin-top:5px;white-space:pre-wrap}
.tmm-graph-summary{flex:0 1 300px;min-width:260px;align-self:flex-start;position:sticky;top:0;border:1px solid var(--tmm-border);border-radius:var(--tmm-radius);background:var(--tmm-bg-elev);padding:16px;transform:translateX(24px);opacity:.45;transition:transform .2s,opacity .2s,border-color .2s}
.tmm-graph-summary.is-show{transform:none;opacity:1;border-color:var(--tmm-accent)}
.tmm-graph-summary-kicker{color:var(--tmm-text-faint);font-size:11px;letter-spacing:1px;margin-bottom:8px}
.tmm-graph-summary-title{font-size:14px;font-weight:600;margin-bottom:8px;overflow-wrap:anywhere}
.tmm-graph-summary-tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}
.tmm-graph-summary-tag{color:var(--tmm-accent);background:var(--tmm-accent-soft);border-radius:4px;padding:1px 6px;font-size:11px}
.tmm-graph-summary-status{display:inline-flex;align-items:center;gap:6px;color:var(--tmm-text-dim);font-size:12px;margin-bottom:10px}
.tmm-graph-summary-text{color:var(--tmm-text-dim);font-size:12px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.tmm-graph-summary-slug{color:var(--tmm-text-faint);font:11px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere;margin:10px 0}
.tmm-graph-jump{appearance:none;width:100%;display:flex;align-items:center;justify-content:center;gap:7px;margin-top:14px;border:1px solid var(--tmm-accent);border-radius:var(--tmm-radius-sm);background:var(--tmm-accent-soft);color:var(--tmm-accent);font:inherit;font-size:13px;padding:8px;cursor:pointer}
.tmm-graph-jump:hover{background:var(--tmm-accent);color:#fff}
.tmm-graph-empty{padding:40px 20px;border:1px dashed var(--tmm-border);border-radius:var(--tmm-radius);text-align:center;color:var(--tmm-text-faint)}
`

/** Body of the Graph tab: enter-tab RPC load, semantic-zoom SVG, search, drag and summary. */
function createGraphTabBody(ctx: TabContext, props: { tab: TabRegistration; connection: PanelConnection }) {
  const h = ctx.h
  const React = ctx.React
  const tab = props.tab
  const [state, setState] = React.useState<TabLoadState>({ status: 'loading' })
  const [query, setQuery] = React.useState('')
  const [positions, setPositions] = React.useState<ReadonlyMap<string, GraphPoint>>(new Map())
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [hover, setHover] = React.useState<HoverState | null>(null)
  const [view, setView] = React.useState<GraphView>(DEFAULT_GRAPH_VIEW)
  const [isPanning, setIsPanning] = React.useState(false)
  const mounted = React.useRef(true)
  const requestSeq = React.useRef(0)
  const positionsRef = React.useRef<ReadonlyMap<string, GraphPoint>>(new Map())
  const dragRef = React.useRef<DragState | null>(null)
  const panRef = React.useRef<PanState | null>(null)
  const viewRef = React.useRef<GraphView>(DEFAULT_GRAPH_VIEW)
  const animRef = React.useRef<number | null>(null)
  const canvasRef = React.useRef<GraphDomElement | null>(null)
  const suppressClickRef = React.useRef<string | null>(null)
  const layoutCache = React.useRef<{ graph: GraphData; layout: GraphLayout } | null>(null)

  function stopAnimation(): void {
    const id = animRef.current
    if (id === null) return
    animRef.current = null
    const host = globalThis as GraphFrameHost
    if (typeof host.cancelAnimationFrame === 'function') {
      host.cancelAnimationFrame(id)
    }
  }

  function commitView(next: GraphView): void {
    viewRef.current = next
    setView(next)
  }

  function animateViewTo(target: GraphView): void {
    stopAnimation()
    const host = globalThis as GraphFrameHost
    const start = viewRef.current
    if (
      typeof host.requestAnimationFrame !== 'function'
      || (Math.abs(target.scale - start.scale) < 0.001
        && Math.abs(target.tx - start.tx) < 0.5
        && Math.abs(target.ty - start.ty) < 0.5)
    ) {
      commitView(target)
      return
    }
    let startTime: number | null = null
    const durationMs = 180
    const tick = (now: number): void => {
      if (!mounted.current) {
        animRef.current = null
        return
      }
      if (startTime === null) startTime = now
      const rawT = Math.min(1, Math.max(0, (now - startTime) / durationMs))
      const ease = 1 - Math.pow(1 - rawT, 3)
      const next = rawT >= 1
        ? target
        : {
          scale: start.scale + (target.scale - start.scale) * ease,
          tx: start.tx + (target.tx - start.tx) * ease,
          ty: start.ty + (target.ty - start.ty) * ease,
        }
      commitView(next)
      if (rawT < 1 && typeof host.requestAnimationFrame === 'function') {
        animRef.current = host.requestAnimationFrame(tick)
      } else {
        animRef.current = null
      }
    }
    animRef.current = host.requestAnimationFrame(tick)
  }

  async function refresh(): Promise<void> {
    const seq = ++requestSeq.current
    stopAnimation()
    setState({ status: 'loading' })
    setSelectedId(null)
    setHover(null)
    dragRef.current = null
    panRef.current = null
    setIsPanning(false)
    positionsRef.current = new Map()
    setPositions(new Map())
    commitView(DEFAULT_GRAPH_VIEW)
    try {
      const value = await ctx.fetchPanelData(props.connection, tab.endpoint)
      const data = normalizeGraphData(value)
      if (data === undefined) throw new Error('graph RPC 返回了无效数据')
      if (mounted.current && seq === requestSeq.current) {
        const nextLayout = layoutGraph(data)
        layoutCache.current = { graph: data, layout: nextLayout }
        commitView(computeInitialView(nextLayout))
        setState({ status: 'ready', data })
      }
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
      stopAnimation()
      dragRef.current = null
      panRef.current = null
    }
  }, [])

  const graph = state.status === 'ready' ? state.data as GraphData : undefined
  if (graph !== undefined && layoutCache.current?.graph !== graph) {
    layoutCache.current = { graph, layout: layoutGraph(graph) }
  }
  const cachedLayout = layoutCache.current
  const layout = cachedLayout !== null && cachedLayout.graph === graph ? cachedLayout.layout : undefined

  // Wheel zoom, anchored at the cursor inside SVG viewBox space. A native
  // non-passive listener bound directly on `el` (preserving `this`) is required
  // so preventDefault stops the host page from scrolling under the canvas.
  React.useEffect(() => {
    const el = canvasRef.current
    if (el === null || typeof el.addEventListener !== 'function') return
    const onWheel = (event: GraphWheelEvent): void => {
      event.preventDefault()
      stopAnimation()
      const modeScale = event.deltaMode === 1 ? 20 : event.deltaMode === 2 ? 200 : 1
      const delta = Math.max(-180, Math.min(180, event.deltaY * modeScale))
      const factor = Math.exp(-delta * 0.0018)
      const svg = el.querySelector('svg') ?? el
      const { vx, vy } = clientToSvgPoint(svg, event.clientX, event.clientY)
      const current = viewRef.current
      commitView(zoomGraphViewAt(current, vx, vy, current.scale * factor))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener?.('wheel', onWheel)
    }
  }, [state.status, graph?.nodes.length ?? 0])

  function stopPan(event?: GraphPointerEvent): void {
    const pan = panRef.current
    panRef.current = null
    if (pan?.moved) {
      setIsPanning(false)
      if (event !== undefined) {
        try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* capture may already be released */ }
      }
    }
  }

  function endDrag(event: GraphPointerEvent): void {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    suppressClickRef.current = drag.id
    if (!drag.moved) setSelectedId(drag.id)
    try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* capture may already be released */ }
    dragRef.current = null
  }

  /**
   * Abandon the current press without selecting: release capture, drop the
   * drag state, and (by default) suppress the trailing click. The off-canvas
   * button-release recovery passes false — the browser sends no click for a
   * press released outside the element, so suppressing would only eat an
   * unrelated later click (e.g. an assistive-tech activate).
   */
  function cancelDrag(event: GraphPointerEvent, suppressClick = true): void {
    const drag = dragRef.current
    if (drag === null || drag.pointerId !== event.pointerId) return
    if (suppressClick) suppressClickRef.current = drag.id
    else if (suppressClickRef.current === drag.id) suppressClickRef.current = null
    try { event.currentTarget.releasePointerCapture?.(event.pointerId) } catch { /* capture may already be released */ }
    dragRef.current = null
  }

  function onPointerDown(event: GraphPointerEvent): void {
    // Synthetic events (assistive tech, tests) may omit button — let them pass;
    // only a real non-primary button press is rejected.
    if (event.button !== undefined && event.button !== 0) return
    if (closestHud(event.target) !== null) return
    const element = closestNode(event.target)
    const id = element?.getAttribute('data-node-id')
    const svg = event.currentTarget.querySelector('svg')
    if (id == null || svg === null || layout === undefined) {
      // Background press: drag empty canvas space to pan the view.
      if (event.currentTarget === canvasRef.current || canvasRef.current === null) {
        const { fitScale } = clientToSvgPoint(svg ?? event.currentTarget, event.clientX, event.clientY)
        panRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startTx: viewRef.current.tx,
          startTy: viewRef.current.ty,
          fitScale,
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
        stopPan(event)
        return
      }
      if (!pan.moved && Math.hypot(event.clientX - pan.startX, event.clientY - pan.startY) < 3) return
      if (!pan.moved) {
        pan.moved = true
        stopAnimation()
        setHover(null)
        setIsPanning(true)
        try { event.currentTarget.setPointerCapture?.(event.pointerId) } catch { /* panning still works without capture */ }
      }
      event.preventDefault()
      commitView({
        scale: viewRef.current.scale,
        tx: pan.startTx + (event.clientX - pan.startX) / pan.fitScale,
        ty: pan.startTy + (event.clientY - pan.startY) / pan.fitScale,
      })
      return
    }
    const drag = dragRef.current
    if (drag !== null && drag.pointerId === event.pointerId) {
      // Before capture arms, a pointerup outside the canvas never reaches us;
      // a buttonless cursor moving back in must not resume a sticky drag.
      if (typeof event.buttons === 'number' && (event.buttons & 1) === 0) {
        // The browser sends no click for a press released elsewhere, so leave
        // the one-shot suppress untouched — cancelling with suppress here
        // would eat an unrelated later activate.
        cancelDrag(event, false)
        return
      }
      if (!drag.moved && !hasCrossedGraphDragThreshold(drag, event.clientX, event.clientY)) return
      const svg = event.currentTarget.querySelector('svg')
      if (svg === null) return
      event.preventDefault()
      if (!drag.moved) {
        drag.moved = true
        stopAnimation()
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
    stopPan(event)
    endDrag(event)
  }

  function onPointerCancel(event: GraphPointerEvent): void {
    // A cancelled gesture (touch takeover, system gesture, blur) must never
    // select — only release capture and drop the press.
    stopPan(event)
    cancelDrag(event)
  }

  function onPointerLeave(): void {
    const pan = panRef.current
    if (pan !== null && !pan.moved) {
      panRef.current = null
    }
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
    if (closestNode(event.target) !== null || closestHud(event.target) !== null) return
    animateViewTo(layout !== undefined ? computeInitialView(layout) : DEFAULT_GRAPH_VIEW)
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

  function zoomBy(factor: number): void {
    const current = viewRef.current
    animateViewTo(zoomGraphViewAt(current, GRAPH_WIDTH / 2, GRAPH_HEIGHT / 2, current.scale * factor))
  }

  function fitToGraph(readyGraph: GraphData, readyLayout: GraphLayout): void {
    const matched = query === ''
      ? readyLayout.nodes
      : readyLayout.nodes.filter(node => nodeMatches(node, query))
    const source = matched.length > 0 ? matched : readyLayout.nodes
    const pts = source.map(node => positionsRef.current.get(node.id) ?? node)
    if (pts.length === 0 && readyGraph.nodes.length === 0) return
    animateViewTo(computeGraphFitView(pts))
  }

  const statusText = state.status === 'loading' ? '加载中…' : state.status === 'ready' ? '数据已加载' : '刷新失败'
  const selected = graph?.nodes.find(node => node.id === selectedId)
  const hovered = graph?.nodes.find(node => node.id === hover?.id)
  const visibleCount = graph?.nodes.filter(node => nodeMatches(node, query)).length ?? 0

  function renderReady(readyGraph: GraphData, readyLayout: GraphLayout): unknown {
    const svgRender = computeGraphSvg(readyGraph, readyLayout, query, selectedId, hover?.id ?? null, positions, view)
    const pct = Math.round(view.scale * 100)
    const badgeText = svgRender.visibleLabels < svgRender.totalVisibleNodes
      ? `${svgRender.lod.label} · ${pct}% · ${svgRender.visibleLabels}/${svgRender.totalVisibleNodes} 标签`
      : `${svgRender.lod.label} · ${pct}%`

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
        h('span', { className: 'tmm-graph-zoom-hint' }, `滚轮缩放 · 拖空白平移 · 双击空白复位 · ${pct}%`),
        h('button', {
          type: 'button',
          className: 'tmm-graph-reset',
          onClick: () => animateViewTo(computeInitialView(readyLayout)),
        }, '重置视图'),
      ),
      readyGraph.nodes.length === 0
        ? h('div', { className: 'tmm-graph-empty' }, 'Bundle 里还没有 Topic，无从画起。')
        : h('div', { className: 'tmm-graph-layout' },
          h('div', { className: 'tmm-graph-main' },
            h('div', {
              className: `tmm-graph-canvas${isPanning ? ' is-panning' : ''}`,
              ref: canvasRef,
              onPointerDown, onPointerMove, onPointerUp, onPointerCancel,
              onPointerLeave, onClick, onKeyDown, onDoubleClick,
            },
            h('div', {
              className: 'tmm-graph-stage',
              dangerouslySetInnerHTML: {
                __html: svgRender.svg,
              },
            }),
            h('div', { className: 'tmm-graph-lod-badge', 'aria-hidden': 'true' }, badgeText),
            h('div', {
              className: 'tmm-graph-hud',
              role: 'group',
              'aria-label': '缩放控制',
              'data-graph-hud': 'true',
              onPointerDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
              onDoubleClick: (event: { stopPropagation(): void }) => event.stopPropagation(),
            },
              h('button', {
                type: 'button', className: 'tmm-graph-hud-btn', 'aria-label': '缩小视图',
                disabled: view.scale <= GRAPH_VIEW_MIN + 0.001,
                onClick: () => zoomBy(1 / 1.35),
              }, '−'),
              h('button', {
                type: 'button', className: 'tmm-graph-hud-pct', 'aria-label': '缩放到 100%',
                onClick: () => animateViewTo(zoomGraphViewAt(viewRef.current, GRAPH_WIDTH / 2, GRAPH_HEIGHT / 2, 1)),
              }, `${pct}%`),
              h('button', {
                type: 'button', className: 'tmm-graph-hud-btn', 'aria-label': '放大视图',
                disabled: view.scale >= GRAPH_VIEW_MAX - 0.001,
                onClick: () => zoomBy(1.35),
              }, '+'),
              h('button', {
                type: 'button', className: 'tmm-graph-hud-btn', 'aria-label': '适配画布',
                onClick: () => fitToGraph(readyGraph, readyLayout),
              }, '适配'),
            ),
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
