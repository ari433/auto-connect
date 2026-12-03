'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { VehicleImage as VehicleImageType } from '@/types/vehicle';
import { VehicleImage } from './vehicle-image';
import { cn } from '@/lib/utils';

export function Gallery({ images, title }: { images: VehicleImageType[]; title: string }) {
  const [active, setActive] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const touchX = useRef<number | null>(null);
  const safe = images.length ? images : [{ url: '', alt: title }];
  const current = safe[Math.min(active, safe.length - 1)];

  const go = (dir: -1 | 1) => {
    setZoom(false);
    setActive((i) => (i + dir + safe.length) % safe.length);
  };
  useEffect(() => {
    if (!fullscreen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        setZoom(false);
        setActive(i => (i + (e.key === 'ArrowRight' ? 1 : -1) + safe.length) % safe.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = previous; window.removeEventListener('keydown', onKey); };
  }, [fullscreen, safe.length]);

  return (
    <div className="flex flex-col gap-3">
      <div className="group relative aspect-[16/10] overflow-hidden rounded-2xl bg-surface-sunken">
        <VehicleImage
          key={current.url}
          src={current.url}
          alt={current.alt}
          priority
          variant="full"
          watermark
          sizes="(max-width: 1024px) 100vw, 60vw"
        />
        {current.url && <button type="button" aria-label="Fullscreen" onClick={() => { setZoom(false); setFullscreen(true); }} className="absolute right-3 top-3 z-20 rounded-full bg-white/90 p-3 text-ink"><Maximize size={19} /></button>}
        {safe.length > 1 && (
          <>
            <GalleryNav side="left" onClick={() => go(-1)} />
            <GalleryNav side="right" onClick={() => go(1)} />
            <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 gap-1.5">
              {safe.map((_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1.5 rounded-full bg-white transition-all duration-300',
                    i === active ? 'w-6 opacity-100' : 'w-1.5 opacity-50',
                  )}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {fullscreen && <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-[100] flex flex-col bg-black text-white">
        <div className="flex items-center justify-between p-4"><span>{active + 1} / {safe.length}</span><div className="flex gap-4"><button type="button" aria-label="Zoom" onClick={() => setZoom(v => !v)}>{zoom ? <ZoomOut /> : <ZoomIn />}</button><button autoFocus type="button" aria-label="Close" onClick={() => setFullscreen(false)}><X /></button></div></div>
        <div className="group relative flex-1 overflow-auto" onTouchStart={e => { touchX.current = e.touches[0].clientX; }} onTouchEnd={e => { const start = touchX.current; touchX.current = null; if (!zoom && start !== null) { const delta = e.changedTouches[0].clientX - start; if (Math.abs(delta) > 45) go(delta < 0 ? 1 : -1); } }}>
          <div className={cn('relative h-full w-full transition-transform', zoom && 'min-h-[180%] min-w-[180%]')}><VehicleImage key={`full-${current.url}`} src={current.url} alt={current.alt} variant="full" sizes="100vw" className="object-contain" /></div>
          {safe.length > 1 && !zoom && <><GalleryNav side="left" onClick={() => go(-1)} /><GalleryNav side="right" onClick={() => go(1)} /></>}
        </div>
      </div>}

      {safe.length > 1 && (
        <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
          {safe.map((img, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setActive(i)}
              aria-label={`Foto ${i + 1}`}
              className={cn(
                'relative aspect-[4/3] overflow-hidden rounded-lg bg-surface-sunken transition-all duration-300',
                i === active
                  ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface-subtle'
                  : 'opacity-70 hover:opacity-100',
              )}
            >
              <VehicleImage src={img.url} alt={img.alt} sizes="20vw" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function GalleryNav({ side, onClick }: { side: 'left' | 'right'; onClick: () => void }) {
  const Icon = side === 'left' ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={side === 'left' ? 'Foto e mëparshme' : 'Foto tjetër'}
      className={cn(
        'absolute top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-ink opacity-0 shadow-card backdrop-blur transition-all duration-300 hover:scale-105 group-hover:opacity-100',
        side === 'left' ? 'left-4' : 'right-4',
      )}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
