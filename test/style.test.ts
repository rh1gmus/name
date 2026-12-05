import { expect, test } from 'vitest';
import { detectStyle } from '../src/shared/style';

test('detects dash bullets and underscore emphasis', () => {
  const s = detectStyle('- a\n- b\n\n_x_ and __y__\n\n---\n');
  expect(s).toMatchObject({ bullet: '-', emphasis: '_', strong: '_', rule: '-' });
});

test('detects star style', () => {
  const s = detectStyle('* a\n* b\n\n*x* and **y**\n\n***\n\n~~~\ncode\n~~~\n');
  expect(s).toMatchObject({ bullet: '*', emphasis: '*', strong: '*', rule: '*', fence: '~' });
});

test('ignores bullets inside fenced code', () => {
  const s = detectStyle('- real\n\n```\n* fake\n* fake\n```\n');
  expect(s.bullet).toBe('-');
});
