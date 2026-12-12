// Vector ink model + rendering. Coordinates are logical units on a page 1000 wide.
import { getStroke } from 'perfect-freehand';

export const PAGE_W = 1000;
export type Tool = 'pen' | 'text' | 'highlighter' | 'eraser' | 'erase-area' | 'line' | 'arrow' | 'rect' | 'ellipse';
export type Pt = [number, number, number];
export type Stroke = { tool: Exclude<Tool, 'eraser'>; color: string; size: number; points: Pt[]; pen?: boolean; text?: string };
export type InkTable = { top: number; rows: string[][] };
export type InkDoc = { v: 1; height: number; strokes: Stroke[]; background: 'blank' | 'lines' | 'grid'; tables?: InkTable[] };

export const emptyDoc = (): InkDoc => ({ v: 1, height: 1400, strokes: [], background: 'lines' });

// Positions are page units so the grid and the ink stay aligned at every zoom.
const headerHeight = 94, rowHeight = 80, inset = 16;
const tableBottom = (table: InkTable) => table.top + headerHeight + (table.rows.length - 1) * rowHeight;

export function tablePad(previous: InkDoc | undefined, grids: string[][][]): InkDoc | undefined {
  if (!grids.length || previous?.tables?.length) return previous;
  let top = inset;
  const tables = grids.map(rows => {
    const table = { top, rows };
    top = tableBottom(table) + inset;
    return table;
  });
  // A saved blank-pad answer was written below a separate table in older versions.
  const pad = previous ?? { ...emptyDoc(), height: 0, background: 'blank' as const };
  const strokes = pad.strokes.map((s): Stroke => ({ ...s, points: s.points.map(([x,y,p]) => [x,y+top,p]) }));
  return { ...pad, tables, strokes, height: Math.max(380, top + Math.max(120, pad.height)) };
}

export function drawTables(ctx: CanvasRenderingContext2D, tables?: InkTable[]) {
  if (!tables?.length) return;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#a9b6c6';
  ctx.lineWidth = 1.5;
  for (const table of tables) {
    const width = PAGE_W - 2 * inset;
    const cell = width / table.rows[0].length;
    let y = table.top;
    ctx.fillStyle = '#fff';
    ctx.fillRect(inset, y, width, tableBottom(table) - y);
    ctx.fillStyle = '#f1f5fa';
    ctx.fillRect(inset, y, width, headerHeight);
    ctx.fillStyle = '#242d39';
    table.rows.forEach((row,i) => {
      const height = i ? rowHeight : headerHeight;
      ctx.font = `${i ? '400' : '700'} 26px Arial, sans-serif`;
      row.forEach((label,j) => {
        const x = inset + j * cell;
        ctx.strokeRect(x,y,cell,height);
        if (!label) return;
        const maxWidth = cell - 14;
        const lines = [label];
        if (ctx.measureText(label).width > maxWidth) {
          const spaces = [...label.matchAll(/\s+/g)].map(match => match.index!);
          const split = spaces.sort((a,b) => Math.abs(a-label.length/2) - Math.abs(b-label.length/2))[0];
          if (split) lines.splice(0,1,label.slice(0,split),label.slice(split).trim());
        }
        lines.forEach((line,k) => ctx.fillText(line,x+cell/2,y+height/2+(k-(lines.length-1)/2)*32,maxWidth));
      });
      y += height;
    });
  }
  ctx.restore();
}

function freehandPath(s: Stroke, sizeMul = 1) {
  const outline = getStroke(s.points, {
    size: s.size * sizeMul,
    thinning: s.tool === 'highlighter' ? 0 : 0.55,
    smoothing: 0.5,
    streamline: 0.45,
    simulatePressure: !s.pen,
    last: true,
  });
  const p = new Path2D();
  if (!outline.length) return p;
  p.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    p.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  p.closePath();
  return p;
}

export const textFont = (size: number) => `${size}px Arial, sans-serif`;
export const lineHeight = (size: number) => Math.round(size * 1.375);
let measure: CanvasRenderingContext2D | null;

// Use page coordinates for wrapping, hit testing and PNG export at any zoom.
export function textLayout(s: Stroke) {
  const [x, y] = s.points[0];
  const ctx = measure ??= document.createElement('canvas').getContext('2d')!;
  ctx.font = textFont(s.size);
  const width = PAGE_W - x - 8;
  const lines: string[] = [];
  for (const paragraph of (s.text || '').replace(/\t/g, '    ').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(\s+)/)) {
      if (line && word.trim() && ctx.measureText(line + word).width > width) {
        lines.push(line);
        line = '';
      }
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    lines.push(line);
  }
  const step = lineHeight(s.size);
  return { x, y, step, lines, bottom: y + step * lines.length, widths: lines.map(l => ctx.measureText(l).width) };
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke) {
  ctx.save();
  if (s.tool === 'text') {
    const { x, y, step, lines } = textLayout(s);
    ctx.font = textFont(s.size);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = s.color;
    lines.forEach((line, i) => ctx.fillText(line, x, y + (i + .5) * step));
  } else if (s.tool === 'pen' || s.tool === 'highlighter' || s.tool === 'erase-area') {
    if (s.tool === 'highlighter') { ctx.globalAlpha = 0.32; }
    if (s.tool === 'erase-area') ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = s.tool === 'erase-area' ? '#000' : s.color;
    if (s.points.length === 1) {
      const [x, y] = s.points[0];
      ctx.beginPath(); ctx.arc(x, y, s.size / 2, 0, Math.PI * 2); ctx.fill();
    } else ctx.fill(freehandPath(s));
  } else {
    const [x0, y0] = s.points[0];
    const [x1, y1] = s.points[s.points.length - 1];
    ctx.strokeStyle = s.color; ctx.lineWidth = s.size * 0.7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    if (s.tool === 'line' || s.tool === 'arrow') {
      ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
      if (s.tool === 'arrow') {
        const a = Math.atan2(y1 - y0, x1 - x0); const h = 10 + s.size * 2;
        ctx.moveTo(x1, y1); ctx.lineTo(x1 - h * Math.cos(a - 0.45), y1 - h * Math.sin(a - 0.45));
        ctx.moveTo(x1, y1); ctx.lineTo(x1 - h * Math.cos(a + 0.45), y1 - h * Math.sin(a + 0.45));
      }
    } else if (s.tool === 'rect') ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    else if (s.tool === 'ellipse') ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[]) {
  for (const s of strokes) drawStroke(ctx, s);
}

export function drawBackground(ctx: CanvasRenderingContext2D, bg: InkDoc['background'], height: number, color: string) {
  if (bg === 'blank') return;
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = 1;
  ctx.beginPath();
  const step = bg === 'lines' ? 44 : 32;
  for (let y = step; y < height; y += step) { ctx.moveTo(0, y); ctx.lineTo(PAGE_W, y); }
  if (bg === 'grid') for (let x = step; x < PAGE_W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, height); }
  ctx.stroke();
  ctx.restore();
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax; const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Does point (x,y) with radius r touch the stroke? (for the stroke eraser) */
export function hitStroke(s: Stroke, x: number, y: number, r: number) {
  const pts = s.points;
  if (s.tool === 'text') {
    const box = textLayout(s);
    return box.widths.some((width, i) => x >= box.x - r && x <= box.x + width + r &&
      y >= box.y + i * box.step - r && y <= box.y + (i + 1) * box.step + r);
  }
  const pad = r + s.size / 2;
  if (s.tool === 'rect' || s.tool === 'ellipse') {
    const [x0, y0] = pts[0]; const [x1, y1] = pts[pts.length - 1];
    const l = Math.min(x0, x1), rt = Math.max(x0, x1), t = Math.min(y0, y1), b = Math.max(y0, y1);
    if (s.tool === 'rect') return [[l, t, rt, t], [rt, t, rt, b], [rt, b, l, b], [l, b, l, t]].some(([a, c, d, e]) => distToSeg(x, y, a, c, d, e) <= pad);
    const cx = (l + rt) / 2, cy = (t + b) / 2, rx = (rt - l) / 2 || 1, ry = (b - t) / 2 || 1;
    const k = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return Math.abs(k - 1) * Math.min(rx, ry) <= pad;
  }
  if (pts.length === 1) return Math.hypot(x - pts[0][0], y - pts[0][1]) <= pad;
  const segs = s.tool === 'line' || s.tool === 'arrow' ? [[pts[0], pts[pts.length - 1]]] : pts.slice(1).map((p, i) => [pts[i], p]);
  return segs.some(([a, b]) => distToSeg(x, y, a[0], a[1], b[0], b[1]) <= pad);
}

export function contentBottom(doc: InkDoc) {
  let max = 0;
  for (const table of doc.tables ?? []) max = Math.max(max, tableBottom(table));
  for (const s of doc.strokes) {
    if (s.tool === 'text') max = Math.max(max, textLayout(s).bottom);
    else if (s.tool !== 'erase-area') for (const p of s.points) max = Math.max(max, p[1] + s.size);
  }
  return max;
}

/** A printed answer space (empty table, axes, partial diagram) drawn at the top of the page, under the ink. */
export type Template = { img: HTMLImageElement; height: number };

/** Load the LLM's template SVG as an image (SVG in an <img> cannot run scripts or fetch anything). */
export function loadTemplate(svg: string): Promise<Template | null> {
  if (!svg) return Promise.resolve(null);
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  const hAttr = /<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i.exec(svg);
  const height = vb ? (Number(vb[2]) * PAGE_W) / (Number(vb[1]) || PAGE_W) : Number(hAttr?.[1]) || 400;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => { URL.revokeObjectURL(url); resolve({ img, height: Math.min(2400, Math.max(40, height)) }); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

export function drawTemplate(ctx: CanvasRenderingContext2D, t: Template | null | undefined, paper = '#fff') {
  if (!t) return;
  ctx.save();
  ctx.fillStyle = paper; ctx.fillRect(0, 0, PAGE_W, t.height); // hide ruled lines behind the printed area
  ctx.drawImage(t.img, 0, 0, PAGE_W, t.height);
  ctx.restore();
}

/** Export the page (printed template + handwriting) as one or more white-background PNG data URLs (tiles of ~1400 units). */
export function exportPNGs(doc: InkDoc, scale = 1.25, tileH = 1400, template?: Template | null): string[] {
  const bottom = Math.min(doc.height, Math.max(300, contentBottom(doc) + 60, (template?.height || 0) + 40));
  const ink = document.createElement('canvas');
  ink.width = Math.round(PAGE_W * scale); ink.height = Math.round(bottom * scale);
  const ictx = ink.getContext('2d')!;
  ictx.scale(scale, scale);
  const inkOnly = document.createElement('canvas'); // ink on its own layer so the area eraser cannot erase the template
  inkOnly.width = ink.width; inkOnly.height = ink.height;
  const octx = inkOnly.getContext('2d')!; octx.scale(scale, scale);
  renderStrokes(octx, doc.strokes);
  drawTemplate(ictx, template);
  drawTables(ictx, doc.tables);
  ictx.setTransform(1, 0, 0, 1, 0, 0);
  ictx.drawImage(inkOnly, 0, 0);
  const out: string[] = [];
  for (let y = 0; y < bottom; y += tileH) {
    const h = Math.min(tileH, bottom - y);
    const c = document.createElement('canvas');
    c.width = ink.width; c.height = Math.round(h * scale);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(ink, 0, Math.round(y * scale), c.width, c.height, 0, 0, c.width, c.height);
    out.push(c.toDataURL('image/png'));
  }
  return out;
}

export const isEmptyDoc = (doc: InkDoc | null | undefined) => !doc || !doc.strokes.some((s) => s.tool !== 'erase-area');
