import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

/** Matemática pura do enquadramento 16:9 (testável sem navegador). */
export function coverCropRect(width: number, height: number, zoom: number, offsetX: number, offsetY: number, frameW: number) {
  const frameH = frameW * 9 / 16;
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

export function clampCoverOffset(width: number, height: number, zoom: number, x: number, y: number, frameW: number) {
  const frameH = frameW * 9 / 16;
  const scale = Math.max(frameW / width, frameH / height) * Math.max(1, zoom);
  const maxX = Math.max(0, (width * scale - frameW) / 2);
  const maxY = Math.max(0, (height * scale - frameH) / 2);
  return { x: Math.min(maxX, Math.max(-maxX, x)), y: Math.min(maxY, Math.max(-maxY, y)) };
}

/**
 * Enquadramento da capa/fundo (perfil e sala): arrastar + zoom e só
 * então subir. Antes a foto inteira subia e o object-cover cortava
 * onde queria — Gabriel não escolhia o que aparecia.
 */
export default function CoverCropSheet({ file, title, onCancel, onConfirm }: {
  file: File;
  title: string;
  onCancel: () => void;
  onConfirm: (cropped: File) => void;
}) {
  const [url, setUrl] = useState('');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; sx: number; sy: number; bx: number; by: number } | null>(null);
  const bitmapRef = useRef<ImageBitmap | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    let alive = true;
    void (async () => {
      try {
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

  const frameW = () => frameRef.current?.clientWidth || 320;

  const confirm = async () => {
    if (!size || busy) return;
    setBusy(true);
    setError('');
    try {
      const rect = coverCropRect(size.w, size.h, zoom, offset.x, offset.y, frameW());
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 675;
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
      ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, 1200, 675);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      if (!blob) throw new Error('canvas');
      onConfirm(new File([blob], 'capa-fallou.jpg', { type: 'image/jpeg' }));
    } catch {
      setError('Não consegui preparar essa capa. Tente de novo ou escolha outra foto.');
      setBusy(false);
    }
  };

  const scale = size ? Math.max(frameW() / size.w, (frameW() * 9 / 16) / size.h) * zoom : 1;

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/70 p-4 sm:items-center" role="dialog" aria-label={title}>
      <div className="w-full max-w-md rounded-3xl bg-panel2 p-5 ring-1 ring-paper/15">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-paper">{title}</h3>
          <button onClick={onCancel} disabled={busy} aria-label="Cancelar" className="flex h-9 w-9 items-center justify-center rounded-full bg-paper/10 text-paper active:scale-90">
            <Icon name="close" size={18} />
          </button>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-faint/80">Arraste para posicionar e use o zoom. É assim que a capa aparece para todo mundo.</p>
        <div
          ref={frameRef}
          className="relative mt-3 aspect-video w-full touch-none overflow-hidden rounded-2xl bg-ink ring-1 ring-paper/15"
          onPointerDown={(e) => {
            dragRef.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, bx: offset.x, by: offset.y };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            if (!drag || drag.id !== e.pointerId || !size) return;
            setOffset(clampCoverOffset(size.w, size.h, zoom, drag.bx + e.clientX - drag.sx, drag.by + e.clientY - drag.sy, frameW()));
          }}
          onPointerUp={() => { dragRef.current = null; }}
          onPointerCancel={() => { dragRef.current = null; }}
        >
          {url && size && (
            <img
              src={url}
              alt="Capa escolhida para enquadrar"
              draggable={false}
              className="absolute left-1/2 top-1/2 max-w-none select-none"
              style={{
                width: size.w * scale,
                height: size.h * scale,
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
          )}
          {!size && !error && <p className="flex h-full items-center justify-center text-sm text-faint">Abrindo a foto...</p>}
        </div>
        <label className="mt-4 flex items-center gap-3 text-xs font-medium text-faint">
          Zoom
          <input
            type="range"
            min={1}
            max={3}
            step={0.05}
            value={zoom}
            aria-label="Zoom da capa"
            className="flex-1"
            onChange={(e) => {
              const z = Number(e.target.value);
              setZoom(z);
              if (size) setOffset((cur) => clampCoverOffset(size.w, size.h, z, cur.x, cur.y, frameW()));
            }}
          />
          <span className="w-10 text-right text-paper">{Math.round(zoom * 100)}%</span>
        </label>
        {error && <p role="alert" className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm font-medium text-red-200 ring-1 ring-red-400/40">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button onClick={onCancel} disabled={busy} className="min-h-[48px] flex-1 rounded-xl bg-paper/10 text-sm font-semibold text-paper ring-1 ring-paper/20 active:scale-95">Cancelar</button>
          <button onClick={() => void confirm()} disabled={!size || busy} className="min-h-[48px] flex-[2] rounded-xl bg-brand text-sm font-semibold text-paper active:scale-95 disabled:opacity-60">
            {busy ? 'Preparando...' : 'Usar esta capa'}
          </button>
        </div>
      </div>
    </div>
  );
}
