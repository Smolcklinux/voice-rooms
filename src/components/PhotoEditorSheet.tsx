import { useEffect, useRef, useState } from 'react';
import { BACK_PRIORITY, useBackClose } from '../lib/useBackClose';
import { Icon } from './icons';

/** Matemática pura do enquadramento (testável sem navegador). */
export function photoCropRect(width: number, height: number, ratio: number, zoom: number, offsetX: number, offsetY: number, frameW: number) {
  const frameH = frameW / ratio;
  const scale = Math.max(frameW / width, frameH / height) * Math.max(1, zoom);
  const srcW = frameW / scale;
  const srcH = frameH / scale;
  const cx = width / 2 - offsetX / scale;
  const cy = height / 2 - offsetY / scale;
  return {
    x: Math.min(Math.max(0, cx - srcW / 2), Math.max(0, width - srcW)),
    y: Math.min(Math.max(0, cy - srcH / 2), Math.max(0, height - srcH)),
    width: srcW,
    height: srcH,
    scale,
    frameH,
  };
}

export function clampPhotoOffset(width: number, height: number, ratio: number, zoom: number, x: number, y: number, frameW: number) {
  const frameH = frameW / ratio;
  const scale = Math.max(frameW / width, frameH / height) * Math.max(1, zoom);
  const maxX = Math.max(0, (width * scale - frameW) / 2);
  const maxY = Math.max(0, (height * scale - frameH) / 2);
  return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
}

export interface PhotoEditorProps {
  file: File;
  title: string;
  /** largura/altura do quadro: 1 bolinha, 16/9 capa/sala, 9/16 story, 4/5 Momento */
  ratio: number;
  circle?: boolean;
  outputWidth: number;
  outputHeight: number;
  confirmLabel: string;
  hint: string;
  onCancel: () => void;
  onConfirm: (cropped: File) => void;
}

/**
 * Editorzinho de foto do Fallou (Gabriel, 2026-12-22): toda foto que
 * entra no app passa por aqui antes de subir — arrastar, pinça e zoom,
 * no formato exato onde ela vai aparecer. Antes só o cadastro tinha
 * enquadramento; editar perfil/capa/sala/story/Momento subia a foto
 * inteira e o corte automático cortava onde queria.
 */
export default function PhotoEditorSheet({ file, title, ratio, circle, outputWidth, outputHeight, confirmLabel, hint, onCancel, onConfirm }: PhotoEditorProps) {
  const cancelledRef = useRef(false);
  const cancel = () => { cancelledRef.current = true; onCancel(); };
  useBackClose(true, cancel, BACK_PRIORITY.sheet, 'editor-foto');
  const [url, setUrl] = useState('');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [framePx, setFramePx] = useState(320);
  const frameRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{ dist: number; zoom: number; cx: number; cy: number; bx: number; by: number } | null>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    let alive = true;
    if (file.size > 25 * 1024 * 1024) {
      setError('Essa foto é grande demais (mais de 25 MB). Escolha outra foto.');
      return () => URL.revokeObjectURL(objectUrl);
    }
    void (async () => {
      try {
        await Promise.race([
          (async () => {
        if ('createImageBitmap' in window) {
          try {
            const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
            if (!alive) { bitmap.close(); return; }
            bitmapRef.current = bitmap;
            setSize({ w: bitmap.width, h: bitmap.height });
            return;
          } catch { /* cai para Image abaixo */ }
        }
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('imagem'));
          img.src = objectUrl;
        });
        if (alive) setSize({ w: img.naturalWidth, h: img.naturalHeight });
          })(),
          new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('prazo')), 12000)),
        ]);
      } catch {
        if (alive) setError('Não consegui abrir essa imagem. Escolha outra foto (JPG ou PNG).');
      }
    })();
    return () => {
      alive = false;
      URL.revokeObjectURL(objectUrl);
      bitmapRef.current?.close();
      bitmapRef.current = null;
    };
  }, [file]);

  const frameW = () => frameRef.current?.clientWidth || framePx || 320;

  const applyZoom = (z: number) => {
    const next = Math.min(4, Math.max(1, z));
    setZoom(next);
    if (size) setOffset((cur) => clampPhotoOffset(size.w, size.h, ratio, next, cur.x, cur.y, frameW()));
  };

  const confirm = async () => {
    if (!size || busy) return;
    setBusy(true);
    setError('');
    try {
      const rect = photoCropRect(size.w, size.h, ratio, zoom, offset.x, offset.y, frameW());
      const canvas = document.createElement('canvas');
      canvas.width = outputWidth;
      canvas.height = outputHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      let source: CanvasImageSource | null = bitmapRef.current;
      if (!source) {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('imagem'));
          img.src = url;
        });
        source = img;
      }
      ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, outputWidth, outputHeight);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      if (!blob) throw new Error('canvas');
      if (cancelledRef.current) return;
      onConfirm(new File([blob], 'foto-fallou.jpg', { type: 'image/jpeg' }));
    } catch {
      setError('Não consegui preparar essa foto. Tente de novo ou escolha outra.');
      setBusy(false);
    }
  };

  const scale = size ? Math.max(framePx / size.w, framePx / ratio / size.h) * zoom : 1;

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 p-4 sm:items-center" role="dialog" aria-label={title} data-testid="photo-editor">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-paper">{title}</h3>
          <button onClick={cancel} disabled={busy} aria-label="Cancelar" className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90">
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-faint/80">{hint}</p>
        <div
          ref={(el) => {
            frameRef.current = el;
            if (el && el.clientWidth && el.clientWidth !== framePx) setFramePx(el.clientWidth);
          }}
          data-testid="photo-editor-frame"
          className={`relative mx-auto mt-3 w-full touch-none overflow-hidden bg-ink ring-2 ring-brand/60 ${circle ? 'max-w-[320px] rounded-full' : ratio < 1 ? 'max-w-[260px] rounded-3xl' : 'rounded-2xl'}`}
          style={{ aspectRatio: String(ratio) }}
          onPointerDown={(e) => {
            pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            e.currentTarget.setPointerCapture(e.pointerId);
            const pts = [...pointersRef.current.values()];
            if (pts.length === 2) {
              gestureRef.current = {
                dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
                zoom,
                cx: (pts[0].x + pts[1].x) / 2,
                cy: (pts[0].y + pts[1].y) / 2,
                bx: offset.x,
                by: offset.y,
              };
            } else if (pts.length === 1) {
              gestureRef.current = { dist: 0, zoom, cx: e.clientX, cy: e.clientY, bx: offset.x, by: offset.y };
            }
          }}
          onPointerMove={(e) => {
            if (!pointersRef.current.has(e.pointerId) || !size) return;
            pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const gesture = gestureRef.current;
            if (!gesture) return;
            const pts = [...pointersRef.current.values()];
            if (pts.length === 2 && gesture.dist > 0) {
              const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
              const z = Math.min(4, Math.max(1, gesture.zoom * (dist / gesture.dist)));
              const cx = (pts[0].x + pts[1].x) / 2;
              const cy = (pts[0].y + pts[1].y) / 2;
              setZoom(z);
              setOffset(clampPhotoOffset(size.w, size.h, ratio, z, gesture.bx + cx - gesture.cx, gesture.by + cy - gesture.cy, frameW()));
            } else if (pts.length === 1) {
              setOffset(clampPhotoOffset(size.w, size.h, ratio, zoom, gesture.bx + e.clientX - gesture.cx, gesture.by + e.clientY - gesture.cy, frameW()));
            }
          }}
          onPointerUp={(e) => {
            pointersRef.current.delete(e.pointerId);
            const pts = [...pointersRef.current.values()];
            gestureRef.current = pts.length === 1
              ? { dist: 0, zoom, cx: pts[0].x, cy: pts[0].y, bx: offset.x, by: offset.y }
              : null;
          }}
          onPointerCancel={(e) => {
            pointersRef.current.delete(e.pointerId);
            gestureRef.current = null;
          }}
        >
          {url && size && (
            <img
              src={url}
              alt="Foto escolhida para enquadrar"
              draggable={false}
              className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
              style={{
                width: size.w * scale,
                height: size.h * scale,
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
          )}
          {!size && !error && <p className="flex h-full items-center justify-center text-sm text-faint">Abrindo a foto...</p>}
        </div>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" aria-label="Diminuir zoom" onClick={() => applyZoom(Math.round((zoom - 0.2) * 10) / 10)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-lg font-bold text-paper ring-1 ring-paper/15 active:scale-90">−</button>
          <input
            type="range"
            min={1}
            max={4}
            step={0.05}
            value={zoom}
            aria-label="Zoom da foto"
            data-testid="photo-editor-zoom"
            className="min-w-0 flex-1 accent-brand"
            onChange={(e) => applyZoom(Number(e.target.value))}
          />
          <button type="button" aria-label="Aumentar zoom" onClick={() => applyZoom(Math.round((zoom + 0.2) * 10) / 10)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-lg font-bold text-paper ring-1 ring-paper/15 active:scale-90">+</button>
          <span className="w-12 shrink-0 text-right text-sm font-semibold text-paper">{Math.round(zoom * 100)}%</span>
        </div>
        {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm font-medium text-red-200 ring-1 ring-red-400/40">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button onClick={cancel} disabled={busy} className="min-h-[48px] flex-1 rounded-xl bg-paper/10 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
          <button onClick={() => void confirm()} disabled={!size || busy} data-testid="photo-editor-confirm" className="min-h-[48px] flex-[2] rounded-xl bg-brand text-sm font-semibold text-paper active:scale-95 disabled:opacity-60">
            {busy ? 'Preparando...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
