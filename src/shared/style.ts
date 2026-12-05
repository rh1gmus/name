/**
 * Detects the Markdown habits a file already uses, so saving it does not
 * rewrite untouched lines into a different style (for example "-" bullets
 * becoming "*"). The result is passed to remark-stringify.
 */
export interface MarkdownStyle {
  bullet: '-' | '*' | '+';
  emphasis: '*' | '_';
  strong: '*' | '_';
  rule: '-' | '*' | '_';
  fence: '`' | '~';
}

export const DEFAULT_STYLE: MarkdownStyle = {
  bullet: '-',
  emphasis: '*',
  strong: '*',
  rule: '-',
  fence: '`',
};

function mostCommon<T extends string>(counts: Record<T, number>, fallback: T): T {
  let best = fallback;
  let bestCount = 0;
  for (const key of Object.keys(counts) as T[]) {
    if (counts[key] > bestCount) {
      best = key;
      bestCount = counts[key];
    }
  }
  return best;
}

export function detectStyle(markdown: string): MarkdownStyle {
  // Ignore fenced code so code samples do not skew the result.
  const text = markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, '');

  const bullets = { '-': 0, '*': 0, '+': 0 };
  for (const m of text.matchAll(/^[ \t]*([-*+])[ \t]+(?!\1{2})/gm)) bullets[m[1] as '-' | '*' | '+']++;

  const strong = { '*': 0, _: 0 };
  strong['*'] += (text.match(/\*\*[^*\s][^*]*\*\*/g) ?? []).length;
  strong._ += (text.match(/__[^_\s][^_]*__/g) ?? []).length;

  const withoutStrong = text.replace(/\*\*[^*]+\*\*|__[^_]+__/g, '');
  const emphasis = { '*': 0, _: 0 };
  emphasis['*'] += (withoutStrong.match(/(^|[^\w*])\*[^*\s][^*]*\*(?!\*)/g) ?? []).length;
  emphasis._ += (withoutStrong.match(/(^|[^\w_])_[^_\s][^_]*_(?!\w)/g) ?? []).length;

  const rules = { '-': 0, '*': 0, _: 0 };
  for (const m of markdown.matchAll(/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm)) rules[m[1] as '-' | '*' | '_']++;

  const fences = { '`': 0, '~': 0 };
  fences['`'] += (markdown.match(/^ {0,3}```/gm) ?? []).length;
  fences['~'] += (markdown.match(/^ {0,3}~~~/gm) ?? []).length;

  return {
    bullet: mostCommon(bullets, DEFAULT_STYLE.bullet),
    emphasis: mostCommon(emphasis, DEFAULT_STYLE.emphasis),
    strong: mostCommon(strong, DEFAULT_STYLE.strong),
    rule: mostCommon(rules, DEFAULT_STYLE.rule),
    fence: mostCommon(fences, DEFAULT_STYLE.fence),
  };
}

/** Options for remark-stringify that reproduce the detected style. */
export function stringifyOptions(style: MarkdownStyle) {
  return {
    bullet: style.bullet,
    // A different marker for ordered-list siblings keeps adjacent lists apart.
    bulletOther: style.bullet === '*' ? '-' : '*',
    emphasis: style.emphasis,
    strong: style.strong,
    rule: style.rule,
    fence: style.fence,
    fences: true,
    listItemIndent: 'one',
  } as const;
}
