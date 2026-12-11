'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { VehicleImage as VehicleImageType } from '@/types/vehicle';
import { VehicleImage } from './vehicle-image';
import { mergeVehiclePhotos } from '@/lib/vehicles/photos';
import { cn } from '@/lib/utils';

export function Gallery({ images, title, slug }: { images: VehicleImageType[]; title: string; slug: string }) {
  const [active, setActive] = useState(0);
  const [loaded, setLoaded] = useState<{ slug: string; images: VehicleImageType[] } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const all = useMemo(() => {
    const base = mergeVehiclePhotos(images, [], title);
    const detailed = loaded?.slug === slug ? mergeVehiclePhotos(loaded.images, [], title) : [];
    return detailed.length > base.length ? detailed : base;
  }, [images, loaded, slug, title]);
  const position = Math.min(active, Math.max(0, all.length - 1));
  const current = all[position] ?? { url: '', alt: title };

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 29_000);
    fetch('/api/vehicles/' + encodeURIComponent(slug) + '/photos', { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data: { images?: VehicleImageType[] } | null) => {
        if (!controller.signal.aborted && Array.isArray(data?.images)) {
          setLoaded({ slug, images: data.images });
        }
      })
      .catch(() => { /* The photos already visible remain available. */ })
      .finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [slug]);

  useEffect(() => {
    const rail = strip.current;
    const thumb = rail?.children[position] as HTMLElement | undefined;
    if (!rail || !thumb) return;
    const left = thumb.offsetLeft;
    if (left < rail.scrollLeft || left + thumb.offsetWidth > rail.scrollLeft + rail.clientWidth) {
      rail.scrollTo({ left: left - (rail.clientWidth - thumb.offsetWidth) / 2 });
    }
  }, [position]);

  const go = (dir: -1 | 1) => {
    if (all.length > 1) setActive((i) => (i + dir + all.length) % all.length);
  };

  return (
    <div className="flex flex-col gap-3" role="region" aria-label={'Fotot e ' + title}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          go(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}>
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl bg-surface-sunken">
        <VehicleImage
          key={current.url}
          src={current.url}
          alt={current.alt}
          priority={position === 0}
          variant="full"
          watermark
          className="!object-contain"
          sizes="(max-width: 1024px) 100vw, 60vw"
        />
        {all.length > 1 && (
          <>
            <GalleryNav side="left" onClick={() => go(-1)} />
            <GalleryNav side="right" onClick={() => go(1)} />
          </>
        )}
        {all.length > 0 && (
          <span aria-live="polite" className="absolute right-3 top-3 z-20 rounded-full bg-black/70 px-3 py-1 text-sm font-medium text-white tabular-nums">
            {position + 1} / {all.length}
          </span>
        )}
      </div>

      {all.length > 1 && (
        <div ref={strip} className="relative flex snap-x gap-2 overflow-x-auto p-2">
          {all.map((img, i) => (
            <button
              key={img.url}
              type="button"
              onClick={() => setActive(i)}
              aria-label={'Foto ' + (i + 1)}
              aria-pressed={i === position}
              className={cn(
                'relative aspect-[4/3] w-20 shrink-0 snap-start overflow-hidden rounded-lg bg-surface-sunken sm:w-24',
                i === position ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface-subtle' : 'opacity-75 hover:opacity-100',
              )}
            >
              <VehicleImage src={img.url} alt="" sizes="96px" />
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
        'absolute top-1/2 z-20 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-white/95 text-ink shadow-card hover:bg-white',
        side === 'left' ? 'left-3' : 'right-3',
      )}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}
