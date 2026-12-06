type RecordData = Record<string, unknown>;

function row(value: unknown): RecordData | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : null;
}

/** Accept only actual image paths returned for this exact listing. Never guess filenames. */
export function listingPhotoUrls(payload: unknown, id: string): string[] {
  const envelope = row(payload);
  if (!envelope) return [];
  const listing = row(envelope.car) ?? row(envelope.data) ?? envelope;
  if (String(listing.Id ?? listing.id ?? listing.vehicleId) !== id) return [];
  const photos = new Set<string>();
  for (const source of [listing, row(listing.details), row(envelope.details), envelope]) {
    if (!source) continue;
    for (const list of [source.Photos, source.photos, source.images, source.imageUrls]) {
      if (!Array.isArray(list)) continue;
      for (const image of list) {
        const item = row(image);
        const path = typeof image === 'string' ? image : item?.location ?? item?.path ?? item?.url ?? item?.original_url;
        if (typeof path !== 'string' || path.length > 450) continue;
        let url: URL;
        try { url = new URL(path, 'https://ci.encar.com/'); } catch { continue; }
        if (url.origin !== 'https://ci.encar.com' || url.username || url.password) continue;
        const clean = url.pathname.replace(/^\/carpicture\/(?=carpicture)/, '/');
        const match = /^\/carpicture\d+\/pic\d+\/(\d{6,12})_\d+\.(?:jpg|jpeg|webp)$/i.exec(clean);
        if (match?.[1] === id) photos.add(url.origin + clean);
      }
    }
  }
  return [...photos];
}
