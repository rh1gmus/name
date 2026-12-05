import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { roundTrip } from './helpers';

/**
 * The core promise: opening a file and saving it without edits must not
 * change it. Files named "*-messy.md" use unusual syntax that the editor is
 * allowed to normalise once; after that, they must be stable.
 */
const files = readdirSync('test/corpus').filter((f) => f.endsWith('.md'));

describe('round trip', () => {
  for (const file of files) {
    const original = readFileSync(`test/corpus/${file}`, 'utf8');
    if (file.includes('messy')) {
      test(`${file} is stable after one save`, async () => {
        const once = await roundTrip(original);
        const twice = await roundTrip(once);
        expect(twice).toBe(once);
      });
    } else {
      test(`${file} saves byte for byte`, async () => {
        expect(await roundTrip(original)).toBe(original);
      });
    }
  }
});
