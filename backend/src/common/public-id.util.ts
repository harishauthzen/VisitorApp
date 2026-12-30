import { BadRequestException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

export const PUBLIC_ID_PREFIXES = {
  event: 'EVT',
  pass: 'PAS',
  registration: 'REG',
  scan: 'SCN',
  user: 'USR',
  highlight: 'GST',
  quotaRequest: 'QTR',
  supportTicket: 'SUP',
  contactInquiry: 'ENQ',
} as const;

export type PublicIdPrefix = (typeof PUBLIC_ID_PREFIXES)[keyof typeof PUBLIC_ID_PREFIXES];

// Crockford-inspired unambiguous uppercase alphabet (no 0, O, 1, I, L)
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;

export function generatePublicId(prefix: PublicIdPrefix): string {
  const bytes = randomBytes(CODE_LENGTH);
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    code += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${prefix}-${code}`;
}

export function isPublicId(value: string, expectedPrefix?: PublicIdPrefix): boolean {
  const trimmed = String(value || '').trim().toUpperCase();
  if (expectedPrefix) {
    return new RegExp(`^${expectedPrefix}-[2-9A-HJ-NP-Z]{${CODE_LENGTH}}$`).test(trimmed);
  }
  return new RegExp(`^(EVT|PAS|REG|SCN|USR|GST|QTR|SUP|ENQ)-[2-9A-HJ-NP-Z]{${CODE_LENGTH}}$`).test(trimmed);
}

export function parseEntityIdentifier(
  raw: string | number,
  expectedPrefix?: PublicIdPrefix,
): { id?: number; publicId?: string } {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw > 0) {
      return { id: raw };
    }
    throw new BadRequestException('Invalid identifier');
  }

  const trimmed = String(raw || '').trim();
  if (/^\d+$/.test(trimmed)) {
    const id = Number(trimmed);
    if (Number.isSafeInteger(id) && id > 0) {
      return { id };
    }
  }

  const normalized = trimmed.toUpperCase();
  if (isPublicId(normalized, expectedPrefix)) {
    return { publicId: normalized };
  }

  throw new BadRequestException('Invalid identifier format');
}
