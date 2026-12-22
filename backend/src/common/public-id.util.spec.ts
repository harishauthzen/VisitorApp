import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  generatePublicId,
  isPublicId,
  parseEntityIdentifier,
  PUBLIC_ID_PREFIXES,
} from './public-id.util.js';

describe('public-id.util', () => {
  it('generates prefixed 6-character unambiguous IDs for every entity type', () => {
    for (const prefix of Object.values(PUBLIC_ID_PREFIXES)) {
      const value = generatePublicId(prefix);
      expect(value).toMatch(new RegExp(`^${prefix}-[2-9A-HJ-NP-Z]{6}$`));
      expect(isPublicId(value, prefix)).toBe(true);
      expect(isPublicId(value)).toBe(true);
      expect(value).not.toMatch(/[01OIL]/);
    }
  });

  it('parses numeric IDs and case-insensitive public IDs while rejecting wrong prefixes', () => {
    expect(parseEntityIdentifier(42, PUBLIC_ID_PREFIXES.event)).toEqual({ id: 42 });
    expect(parseEntityIdentifier('42', PUBLIC_ID_PREFIXES.event)).toEqual({ id: 42 });
    expect(parseEntityIdentifier('evt-7k9m2x', PUBLIC_ID_PREFIXES.event)).toEqual({
      publicId: 'EVT-7K9M2X',
    });
    expect(parseEntityIdentifier('REG-4P8W2N', PUBLIC_ID_PREFIXES.registration)).toEqual({
      publicId: 'REG-4P8W2N',
    });

    expect(() => parseEntityIdentifier('REG-4P8W2N', PUBLIC_ID_PREFIXES.event)).toThrow(
      BadRequestException,
    );
    expect(() => parseEntityIdentifier('EVT-01OILX', PUBLIC_ID_PREFIXES.event)).toThrow(
      BadRequestException,
    );
    expect(() => parseEntityIdentifier('not-an-id', PUBLIC_ID_PREFIXES.event)).toThrow(
      BadRequestException,
    );
    expect(() => parseEntityIdentifier(0, PUBLIC_ID_PREFIXES.event)).toThrow(
      BadRequestException,
    );
  });
});
