import type { VehicleImage } from '@/types/vehicle';

export function mergeVehiclePhotos(base: VehicleImage[], sources: string[], title: string): VehicleImage[] {
  const seen = new Set<string>();
  const result: VehicleImage[] = [];
  for (const image of [...base, ...sources.map((url) => ({ url, alt: '' }))]) {
    let url: URL;
    try { url = new URL(image.url); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password) continue;
    url.hash = '';
    if (url.hostname === 'ci.encar.com') {
      url.pathname = url.pathname.replace(/^\/carpicture\/(?=carpicture)/, '/');
      url.search = '';
    }
    const key = url.href;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ url: key, alt: image.alt || title + ' | Foto ' + (result.length + 1) });
  }
  return result;
}
