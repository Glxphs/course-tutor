import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Crop, Hand, Lightbulb, Maximize, X } from 'lucide-react';

type Point = { x: number; y: number };
type Area = { left: number; right: number; top: number; bottom: number };
const full = { left: 0, right: 100, top: 0, bottom: 100 };
const clamp = (n: number) => Math.max(0, Math.min(100, n));
function point(e: PointerEvent<HTMLDivElement>): Point {
  const rect = e.currentTarget.getBoundingClientRect();
  return { x: clamp((e.clientX - rect.left) * 100 / rect.width), y: clamp((e.clientY - rect.top) * 100 / rect.height) };
}

function crop(img: HTMLImageElement, area: Area) {
  const x = Math.ceil(img.naturalWidth * area.left / 100);
  const y = Math.ceil(img.naturalHeight * area.top / 100);
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(img.naturalWidth * area.right / 100) - x;
  canvas.height = Math.floor(img.naturalHeight * area.bottom / 100) - y;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot prepare the selected area');
  ctx.drawImage(img, -x, -y);
  const png = canvas.toDataURL('image/png');
  if (!png.startsWith('data:image/png;')) throw new Error('Cannot prepare the selected area');
  return png;
}

export function HintArea({ image, label, cancel, confirm }: {
  image: string; label: string; cancel: () => void; confirm: (image?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  const drag = useRef<{id:number; anchor: Point; previous: Area} | null>(null);
  const [area, setArea] = useState(full);
  const [pan, setPan] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const hand = useRef<{id:number; y:number; top:number} | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const whole = area.left === 0 && area.top === 0 && area.right === 100 && area.bottom === 100;
  const valid = area.right - area.left >= 2 && area.bottom - area.top >= 1;
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    const a = drag.current.anchor, b = point(e);
    setArea({ left:Math.min(a.x,b.x), right:Math.max(a.x,b.x), top:Math.min(a.y,b.y), bottom:Math.max(a.y,b.y) });
  };
  const send = () => {
    if (!ready || !valid || !preview.current || drag.current) return;
    try { confirm(whole ? image : crop(preview.current, area)); }
    catch { setError(true); }
  };
  return <dialog ref={dialog} className='hint-area' aria-labelledby='hint-area-title' onCancel={cancel}>
    <div className='row'>
      <h2 id='hint-area-title'>Work for {label}</h2><span className='spacer' />
      <div className='hint-area-tools' role='group' aria-label='Sheet tools'>
        <button type='button' className='iconbtn' aria-label='Select area' title='Select area' aria-pressed={!pan} onClick={() => setPan(false)}><Crop size={18} /></button>
        <button type='button' className='iconbtn' aria-label='Pan sheet' title='Pan sheet' aria-pressed={pan} onClick={() => setPan(true)}><Hand size={18} /></button>
      </div>
      <button className='iconbtn' type='button' aria-label='Cancel hint' title='Cancel hint' onClick={cancel}><X size={18} /></button>
    </div>
    <div className='hint-area-scroll' ref={scroll} tabIndex={0} role='region' aria-label='Sheet preview'>
      <div className='hint-area-page' data-pan={pan} onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || !ready || drag.current) return;
        if (pan && scroll.current) {
          if (e.pointerType === 'touch') return;
          e.currentTarget.setPointerCapture(e.pointerId);
          hand.current = {id:e.pointerId,y:e.clientY,top:scroll.current.scrollTop};
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id:e.pointerId, anchor:point(e), previous:area };
        move(e);
      }} onPointerMove={e => {
        if (hand.current?.id === e.pointerId && scroll.current) scroll.current.scrollTop = hand.current.top + hand.current.y - e.clientY;
        else move(e);
      }} onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        move(e); drag.current = null;
      }} onLostPointerCapture={e => {
        if (hand.current?.id === e.pointerId) hand.current = null;
        if (drag.current?.id !== e.pointerId) return;
        setArea(drag.current.previous); drag.current = null;
      }}>
        <img src={image} ref={preview} alt='Current answer sheet' draggable={false} onLoad={() => setReady(true)} onError={() => setError(true)} />
        <div className='hint-area-selection' style={{left:`${area.left}%`,right:`${100-area.right}%`,top:`${area.top}%`,bottom:`${100-area.bottom}%`}} />
      </div>
    </div>
    <div className='row'>
      <details className='hint-bounds'>
        <summary>Adjust selection</summary>
        <div>{(['top','bottom','left','right'] as const).map(edge => <label key={edge}>{edge}
          <input type='range' min='0' max='100' step='0.1' value={area[edge]} onChange={e => {
            const value = e.currentTarget.valueAsNumber;
            const updated = {...area,[edge]:value};
            if (updated.bottom >= updated.top && updated.right >= updated.left) setArea(updated);
          }} />
        </label>)}</div>
      </details>
      <button type='button' className='iconbtn' disabled={whole} onClick={() => setArea(full)} aria-label='Select whole sheet' title='Select whole sheet'><Maximize size={17}/></button>
    </div>
    {error && <div role='alert'>Could not prepare the image. Try a smaller area or ask without work.</div>}
    <div className='row hint-area-actions'>
      <button type='button' className='linkbtn' onClick={() => confirm()}>Ask without work</button>
      <button type='button' className='btn primary' onClick={send} disabled={!ready || !valid}><Lightbulb size={16} />{whole ? 'Send whole sheet' : 'Send selection'}</button>
    </div>
  </dialog>;
}
