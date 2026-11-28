import { PRODUCT_NAME } from '@toprock/shared';
import type { Db } from '../lib/prisma.js';

/** What a company's documents carry: its name and, when uploaded, its logo (PNG or JPEG). */
export interface Brand {
  name: string;
  logo?: Buffer;
}

export const PRODUCT_BRAND: Brand = { name: PRODUCT_NAME };

/** The largest logo accepted (PDF and Excel embed it in every file). */
export const LOGO_MAX_BYTES = 512 * 1024;

/** Detects PNG and JPEG from the file's first bytes (the declared type is not trusted). */
export function logoMimeType(data: Buffer): 'image/png' | 'image/jpeg' | null {
  if (data.length > 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  return null;
}

export async function getBrand(db: Db, orgId: string): Promise<Brand> {
  const org = await db.organisation.findUnique({ where: { id: orgId }, select: { name: true, logo: { select: { data: true } } } });
  if (!org) return PRODUCT_BRAND;
  return { name: org.name, logo: org.logo ? Buffer.from(org.logo.data) : undefined };
}
