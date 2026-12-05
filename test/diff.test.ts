import { describe, expect, it } from 'vitest';
import { minimalReplace } from '../src/vscode/diff';

const apply = (prev: string, next: string) => {
  const r = minimalReplace(prev, next);
  return r ? prev.slice(0, r.start) + r.text + prev.slice(r.end) : prev;
};

describe('minimalReplace', () => {
  it('returns null when nothing changed', () => {
    expect(minimalReplace('same', 'same')).toBeNull();
  });

  it('replaces only the changed middle', () => {
    expect(minimalReplace('# Notes\n\nbody\n', '# Hello Notes\n\nbody\n')).toEqual({ start: 2, end: 2, text: 'Hello ' });
  });

  it('handles insertions and deletions at either end', () => {
    for (const [a, b] of [
      ['abc', 'xabc'],
      ['abc', 'abcx'],
      ['abc', 'bc'],
      ['abc', 'ab'],
      ['', 'new'],
      ['old', ''],
      ['aaaa', 'aa'],
    ]) {
      expect(apply(a, b)).toBe(b);
    }
  });

  it('never splits a CRLF pair', () => {
    const prev = 'one\r\ntwo\r\n';
    const next = 'one\r\nTwo\r\n';
    const r = minimalReplace(prev, next)!;
    expect(prev[r.start - 1]).not.toBe('\r');
    expect(apply(prev, next)).toBe(next);
    // Inserting a line right after a CR would otherwise start between \r and \n.
    const r2 = minimalReplace('a\r\nb', 'a\r\nx\r\nb')!;
    expect('a\r\nb'.slice(r2.start - 1, r2.start + 1)).not.toBe('\r\n');
    expect(apply('a\r\nb', 'a\r\nx\r\nb')).toBe('a\r\nx\r\nb');
  });

  it('never splits a surrogate pair', () => {
    const prev = 'smile 😀 here';
    const next = 'smile 😃 here';
    const r = minimalReplace(prev, next)!;
    expect(r.text).toBe('😃');
    expect(apply(prev, next)).toBe(next);
  });
});
