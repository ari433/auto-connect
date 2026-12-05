import type { Vehicle } from '@/types/vehicle';
export function readPriorCatalogue(oidc: string | undefined | null, bypass: string | undefined): Promise<{
  at: number; items: Vehicle[]; quotes: Record<string, never>; bridge: true;
} | null>;
