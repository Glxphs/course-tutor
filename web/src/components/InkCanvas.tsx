import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { InkDoc, PAGE_W, Pt, Stroke, Template, Tool, drawBackground, drawStroke, drawTemplate, emptyDoc, exportPNGs, hitStroke, loadTemplate, renderStrokes } from '../lib/ink';
import { Icon } from './Icon';
import { ChevronDown, Type } from 'lucide-react';
import { drawTables, lineHeight, textFont, textLayout } from '../lib/ink';

export type InkHandle = { getDoc: () => InkDoc; exportPNGs: (scale?: number, tileH?: number) => string[] };

const COLORS = ['#1b1b1f', '#1f4fd1', '#c62828', '#1b7f4b'];
const SIZES: Record<string, number[]> = { pen: [2.5, 4, 7], text: [24, 32, 44], highlighter: [16, 24, 34], 'erase-area': [16, 30, 56], eraser: [10, 20, 36], shape: [2.5, 4, 7] };
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'pen', label: 'Pen (P)', key: 'p' },
  { id: 'text', label: 'Text (T)', key: 't' },
  { id: 'highlighter', label: 'Highlighter (H)', key: 'h' },
  { id: 'eraser', label: 'Stroke eraser (E)', key: 'e' },
  { id: 'erase-area', label: 'Area eraser (A)', key: 'a' },
  { id: 'line', label: 'Line (L)', key: 'l' },
  { id: 'arrow', label: 'Arrow', key: '' },
  { id: 'rect', label: 'Rectangle (R)', key: 'r' },
  { id: 'ellipse', label: 'Ellipse (O)', key: 'o' },
];

const SHAPES: Tool[] = ['line', 'arrow', 'rect', 'ellipse'];

/** A toolbar button that opens a short list of related tools, so the bar keeps only what is used most. */
function ToolMenu({ label, active, icon, children }: { label: string; active: boolean; icon: React.ReactNode; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: PointerEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  return <details className='tb-menu' ref={ref} onKeyDown={e => { if (e.key === 'Escape' && ref.current?.open) { ref.current.open = false; ref.current.querySelector('summary')?.focus(); } }}>
    <summary className={`tb-btn ${active ? 'on' : ''}`} title={label} aria-label={label}>{icon}<ChevronDown size={12} aria-hidden /></summary>
    <div className='tb-pop' onClick={e => { if ((e.target as HTMLElement).closest('button') && ref.current) ref.current.open = false; }}>{children}</div>
  </details>;
}

type Props = { initial?: InkDoc | null; onChange?: (d: InkDoc) => void; disabled?: boolean; template?: string; templateNote?: string; compact?: boolean };

export const InkCanvas = forwardRef<InkHandle, Props>(function InkCanvas({ initial, onChange, disabled, template, templateNote, compact }, ref) {
  const [initialDoc] = useState<InkDoc>(() => initial ? structuredClone(initial) : compact ? { ...emptyDoc(), height: 380, background: 'blank' } : emptyDoc());
  const doc = useRef(initialDoc);
  const host = useRef<HTMLDivElement>(null);
  const undo = useRef<Stroke[][]>([]);
  const redo = useRef<Stroke[][]>([]);
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);

  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [sizeIdx, setSizeIdx] = useState(1);
  const [scale, setScale] = useState(0.6);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const current = useRef<Stroke | null>(null);
  const erasing = useRef(false);
  const penSeen = useRef(false);
  const touchScroll = useRef<{ id: number; y: number } | null>(null);
  const activePointer = useRef<number | null>(null);
  const editing = useRef<{ index: number; stroke: Stroke; original: Stroke[] } | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  const tpl = useRef<Template | null>(null);
  const [showTpl, setShowTpl] = useState(true);
  const visibleTpl = () => (showTpl ? tpl.current : null);

  useImperativeHandle(ref, () => ({ getDoc: () => doc.current, exportPNGs: (s = 1.25, h = 1400) => exportPNGs(doc.current, s, h, visibleTpl()) }), [showTpl]); // eslint-disable-line react-hooks/exhaustive-deps

  const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2.5) : 1;

  const setupCtx = (c: HTMLCanvasElement | null) => {
    if (!c) return null;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, 0, 0);
    return ctx;
  };

  const redrawAll = useCallback(() => {
    const d = doc.current;
    for (const c of [bgRef.current, baseRef.current, liveRef.current]) {
      if (!c) continue;
      c.width = Math.round(PAGE_W * scale * dpr);
      c.height = Math.round(d.height * scale * dpr);
      c.style.width = `${PAGE_W * scale}px`;
      c.style.height = `${d.height * scale}px`;
    }
    const bg = setupCtx(bgRef.current);
    if (bg) {
      drawBackground(bg, d.background, d.height, '#d9dee6');
      drawTemplate(bg, visibleTpl());
      drawTables(bg, d.tables);
    }
    const base = setupCtx(baseRef.current);
    if (base) renderStrokes(base, d.strokes.filter(s => s !== editing.current?.stroke));
  }, [scale, dpr, showTpl]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const style = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setScale(Math.max(0.2, (inner - 2) / PAGE_W));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { redrawAll(); }, [redrawAll]);

  // Printed answer space from the tutor: load it, make sure the page is tall enough, redraw.
  useEffect(() => {
    let live = true;
    loadTemplate(template || '').then((t) => {
      if (!live) return;
      tpl.current = t;
      if (t && doc.current.height < t.height + 700) doc.current.height = Math.ceil(t.height + 700);
      redrawAll();
    });
    return () => { live = false; };
  }, [template]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = () => { rerender(); onChange?.(doc.current); };
  const snapshot = (strokes = doc.current.strokes) => { undo.current.push(strokes.slice()); if (undo.current.length > 300) undo.current.shift(); redo.current = []; };

  const beginText = (p: Pt) => {
    const original = doc.current.strokes;
    let index = original.length - 1;
    while (index >= 0 && (original[index].tool !== 'text' || !hitStroke(original[index], p[0], p[1], 4))) index--;
    const stroke: Stroke = original[index] ?? {
      tool: 'text', color, size: size(), text: '',
      points: [[Math.max(6, Math.min(p[0], PAGE_W - 120)), Math.max(4, p[1] - lineHeight(size()) / 2), 0.5]],
    };
    editing.current = { original, index: index < 0 ? original.length : index, stroke };
    redrawAll();
    rerender();
  };

  const typeText = (text: string) => {
    const edit = editing.current;
    if (!edit) return;
    edit.stroke = { ...edit.stroke, text };
    const strokes = edit.original.slice();
    if (text.trim()) strokes[edit.index] = edit.stroke;
    else strokes.splice(edit.index, 1);
    doc.current.strokes = strokes;
    const bottom = textLayout(edit.stroke).bottom;
    if (bottom > doc.current.height - 100) { doc.current.height = bottom + 600; redrawAll(); }
    changed();
  };

  const finishText = (cancel = false) => {
    const edit = editing.current;
    if (!edit) return;
    editing.current = null;
    const before = edit.original[edit.index]?.text || '';
    const after = edit.stroke.text?.trim() ? edit.stroke.text : '';
    if (cancel || before === after) doc.current.strokes = edit.original;
    else snapshot(edit.original);
    redrawAll();
    if (before !== after) changed(); else rerender();
  };

  useLayoutEffect(() => {
    const el = editor.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  });

  const doUndo = () => { const prev = undo.current.pop(); if (!prev) return; redo.current.push(doc.current.strokes); doc.current.strokes = prev; redrawAll(); changed(); };
  const doRedo = () => { const nxt = redo.current.pop(); if (!nxt) return; undo.current.push(doc.current.strokes); doc.current.strokes = nxt; redrawAll(); changed(); };
  const clearAll = () => { if (!doc.current.strokes.length) return; if (!confirm('Clear the whole page?')) return; snapshot(); doc.current.strokes = []; redrawAll(); changed(); };
  const addSpace = () => { doc.current.height += compact ? 340 : 700; redrawAll(); changed(); if (!compact) setTimeout(() => scrollRef.current?.scrollBy({ top: 500, behavior: 'smooth' }), 30); };
  const setBg = (b: InkDoc['background']) => { doc.current.background = b; redrawAll(); changed(); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disabled || !scrollRef.current?.clientWidth) return;
      if (compact && !host.current?.contains(document.activeElement)) return;
      // Another page has focus (a part-by-part answer box): its keys are its own.
      if (!compact && document.activeElement?.closest('.ink') && !host.current?.contains(document.activeElement)) return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tl = TOOLS.find((x) => x.key && x.key === e.key.toLowerCase());
      if (tl) setTool(tl.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const toLogical = (e: PointerEvent | React.PointerEvent): Pt => {
    const r = liveRef.current!.getBoundingClientRect();
    const pressure = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.5;
    return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale, pressure];
  };

  const effectiveTool = (e: React.PointerEvent): Tool => ((e.buttons & 32) || e.button === 5 ? 'eraser' : tool);
  const size = () => SIZES[['line', 'arrow', 'rect', 'ellipse'].includes(tool) ? 'shape' : tool][sizeIdx];

  const eraseAt = (p: Pt) => {
    const r = SIZES.eraser[sizeIdx] / 2;
    const before = doc.current.strokes.length;
    doc.current.strokes = doc.current.strokes.filter((s) => !hitStroke(s, p[0], p[1], r));
    if (doc.current.strokes.length !== before) redrawAll();
  };

  const drawLive = () => {
    const live = setupCtx(liveRef.current);
    if (!live || !liveRef.current) return;
    live.clearRect(0, 0, PAGE_W, doc.current.height);
    const s = current.current;
    if (!s) return;
    if (s.tool === 'erase-area') drawStroke(live, { ...s, tool: 'highlighter', color: '#8a8f98' });
    else drawStroke(live, s);
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    if (e.pointerType === 'pen') penSeen.current = true;
    if (e.pointerType === 'touch' && penSeen.current) { touchScroll.current = { id: e.pointerId, y: e.clientY }; return; } // palm rejection: touch scrolls
    if (activePointer.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (compact) host.current?.focus({preventScroll: true});
    editor.current?.blur();
    const p = toLogical(e);
    const t = effectiveTool(e);
    if (t === 'text') { beginText(p); return; }
    activePointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    snapshot();
    if (t === 'eraser') { erasing.current = true; eraseAt(p); return; }
    current.current = { tool: t as Stroke['tool'], color, size: size(), points: [p], pen: e.pointerType === 'pen' };
    drawLive();
  };

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (touchScroll.current && e.pointerId === touchScroll.current.id) {
      const pane = compact ? host.current?.closest('.pane-left') : scrollRef.current;
      pane?.scrollBy(0, touchScroll.current.y - e.clientY);
      touchScroll.current.y = e.clientY;
      return;
    }
    if (e.pointerId !== activePointer.current) return;
    const evs = (e.nativeEvent.getCoalescedEvents?.() || [e.nativeEvent]) as PointerEvent[];
    if (erasing.current) { for (const ev of evs) eraseAt(toLogical(ev)); return; }
    const s = current.current;
    if (!s) return;
    if (['line', 'arrow', 'rect', 'ellipse'].includes(s.tool)) s.points = [s.points[0], toLogical(e)];
    else for (const ev of evs) s.points.push(toLogical(ev));
    drawLive();
  };

  const onUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (touchScroll.current && e.pointerId === touchScroll.current.id) { touchScroll.current = null; return; }
    if (e.pointerId !== activePointer.current) return;
    activePointer.current = null;
    if (erasing.current) {
      erasing.current = false;
      const last = undo.current[undo.current.length - 1];
      if (last && last.length === doc.current.strokes.length) undo.current.pop(); // nothing erased
      changed();
      return;
    }
    const s = current.current;
    current.current = null;
    if (s) {
      doc.current.strokes = [...doc.current.strokes, s];
      const base = setupCtx(baseRef.current);
      if (base) drawStroke(base, s);
      // grow page automatically when writing near the bottom
      const maxY = Math.max(...s.points.map((p) => p[1]));
      if (maxY > doc.current.height - (compact ? 30 : 150)) { doc.current.height += compact ? 340 : 600; redrawAll(); }
    }
    drawLive();
    changed();
  };

  const shapeTool = ['line', 'arrow', 'rect', 'ellipse'].includes(tool);
  const sizes = SIZES[shapeTool ? 'shape' : tool];
  const entry = editing.current?.stroke;

  return (
    <div className={compact ? 'ink compact-ink' : 'ink'} ref={host} tabIndex={compact ? -1 : undefined}>
      <div className="ink-toolbar" role="toolbar" aria-label="Drawing tools" inert={disabled}>
        <div className="tb-group">
          {TOOLS.filter(t => !SHAPES.includes(t.id)).map((t) => (
            <button key={t.id} className={`tb-btn ${tool === t.id ? 'on' : ''}`} title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
              {t.id === 'text' ? <Type size={18} /> : <Icon name={t.id} />}
            </button>
          ))}
          <ToolMenu label='Shapes' active={shapeTool} icon={<Icon name={shapeTool ? tool : 'rect'} />}>
            {TOOLS.filter(t => SHAPES.includes(t.id)).map((t) => (
              <button key={t.id} className={`tb-btn ${tool === t.id ? 'on' : ''}`} title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}><Icon name={t.id} /></button>
            ))}
          </ToolMenu>
        </div>
        <div className="tb-group">
          {COLORS.map((c) => (
            <button key={c} className={`tb-swatch ${color === c ? 'on' : ''}`} style={{ background: c }} title="Colour" aria-label={`Colour ${c}`} onClick={() => { setColor(c); if (tool.startsWith('erase')) setTool('pen'); }} />
          ))}
        </div>
        <div className="tb-group">
          {sizes.map((s, i) => (
            <button key={i} className={`tb-btn ${sizeIdx === i ? 'on' : ''}`} title={`Size ${i + 1}`} aria-label={`Size ${i + 1}`} onClick={() => setSizeIdx(i)}>
              {tool === 'text' ? <span style={{ fontSize: 12 + i * 4 }}>A</span> : <span className="tb-dot" style={{ width: 4 + i * 4, height: 4 + i * 4 }} />}
            </button>
          ))}
        </div>
        <div className="tb-group">
          <button className="tb-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!undo.current.length} onClick={doUndo}><Icon name="undo" /></button>
          <button className="tb-btn" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!redo.current.length} onClick={doRedo}><Icon name="redo" /></button>
          <button className="tb-btn" title="Clear page" aria-label="Clear page" onClick={clearAll}><Icon name="trash" /></button>
        </div>
        {template && (
          <div className="tb-group">
            <button className={`tb-btn tb-text ${showTpl ? 'on' : ''}`} title="Show or hide the printed answer space (tables, axes, diagrams). Hidden answer spaces are not sent for marking." aria-pressed={showTpl} onClick={() => setShowTpl((v) => !v)}>
              <Icon name="grid" /> Answer space
            </button>
          </div>
        )}
        <div className="tb-group">
          <ToolMenu label='Paper style' active={false} icon={<Icon name={doc.current.background || 'blank'} />}>
            {(['blank', 'lines', 'grid'] as const).map((b) => (
              <button key={b} className={`tb-btn ${doc.current.background === b ? 'on' : ''}`} title={`${b} paper`} aria-label={`${b} paper`} onClick={() => setBg(b)}><Icon name={b} /></button>
            ))}
          </ToolMenu>
        </div>
      </div>
      {templateNote && <div className="ink-note">{templateNote}</div>}
      <div className="ink-scroll" ref={scrollRef}>
        <div className="ink-page" style={{ width: PAGE_W * scale, height: doc.current.height * scale }}>
          <canvas ref={bgRef} className="ink-layer" />
          <canvas ref={baseRef} className="ink-layer" />
          <canvas
            ref={liveRef}
            className={`ink-layer ink-input tool-${tool}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onContextMenu={(e) => e.preventDefault()}
          />
          {entry && <textarea ref={editor} autoFocus rows={1} className="ink-text" aria-label="Answer text"
            value={entry.text} disabled={disabled} spellCheck={false}
            style={{ left: entry.points[0][0] * scale, top: entry.points[0][1] * scale,
              width: (PAGE_W - entry.points[0][0] - 8) * scale, color: entry.color,
              font: textFont(entry.size * scale), lineHeight: `${lineHeight(entry.size) * scale}px` }}
            onChange={e => typeText(e.target.value)} onBlur={() => finishText()}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') { e.preventDefault(); finishText(true); }
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finishText(); }
            }} />}
        </div>
        <button className="ink-addspace" disabled={disabled} onClick={addSpace}><Icon name="plus" size={16} /> Add space</button>
      </div>
    </div>
  );
});
