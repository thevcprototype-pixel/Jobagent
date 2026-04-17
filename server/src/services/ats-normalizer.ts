// Normalizes text for ATS parser compatibility.
// Strips characters that commonly break Workday, Taleo, iCIMS, Greenhouse parsers.

const LIGATURES: Record<string, string> = {
  '\uFB00': 'ff',
  '\uFB01': 'fi',
  '\uFB02': 'fl',
  '\uFB03': 'ffi',
  '\uFB04': 'ffl',
  '\uFB05': 'st',
  '\uFB06': 'st',
};

const QUOTE_MAP: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201A': "'",
  '\u201B': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u201E': '"',
  '\u201F': '"',
  '\u2032': "'",
  '\u2033': '"',
  '\u00AB': '"',
  '\u00BB': '"',
};

const DASH_MAP: Record<string, string> = {
  '\u2010': '-',
  '\u2011': '-',
  '\u2012': '-',
  '\u2013': '-', // en dash
  '\u2014': '-', // em dash
  '\u2015': '-',
  '\u2212': '-', // minus sign
};

const BULLETS = /[\u2022\u25AA\u25AB\u25B8\u25B9\u25CB\u25CF\u25E6\u2043\u2219\u00B7]/g;

const ZERO_WIDTH = /[\u200B\u200C\u200D\u2060\uFEFF]/g;

export function normalizeForATS(text: string): string {
  if (!text) return '';

  let out = text;

  // Expand ligatures
  for (const [from, to] of Object.entries(LIGATURES)) {
    out = out.split(from).join(to);
  }

  // Smart quotes
  for (const [from, to] of Object.entries(QUOTE_MAP)) {
    out = out.split(from).join(to);
  }

  // Em/en/minus dashes
  for (const [from, to] of Object.entries(DASH_MAP)) {
    out = out.split(from).join(to);
  }

  // Ellipsis
  out = out.split('\u2026').join('...');

  // Fancy bullets → standard dash
  out = out.replace(BULLETS, '-');

  // Zero-width characters — remove
  out = out.replace(ZERO_WIDTH, '');

  // Non-breaking spaces → regular spaces
  out = out.split('\u00A0').join(' ');
  out = out.split('\u202F').join(' ');
  out = out.split('\u2009').join(' ');

  // Collapse runs of trailing whitespace per line (ATS parsers sometimes choke)
  out = out
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n');

  return out;
}

export interface BannedPhraseHit {
  phrase: string;
  count: number;
}

export function findBannedPhrases(
  text: string,
  banned: string[]
): BannedPhraseHit[] {
  if (!text || banned.length === 0) return [];
  const lower = text.toLowerCase();
  const hits: BannedPhraseHit[] = [];
  for (const raw of banned) {
    const phrase = raw.trim().toLowerCase();
    if (!phrase) continue;
    let count = 0;
    let idx = 0;
    while ((idx = lower.indexOf(phrase, idx)) !== -1) {
      count += 1;
      idx += phrase.length;
    }
    if (count > 0) hits.push({ phrase: raw.trim(), count });
  }
  return hits;
}

// Common stop words to exclude from keyword extraction
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'for', 'with', 'about', 'to', 'of',
  'in', 'on', 'at', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be',
  'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'should', 'could', 'may', 'might', 'must', 'can', 'this', 'that', 'these',
  'those', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'them', 'their',
  'our', 'my', 'your', 'his', 'her', 'its', 'if', 'then', 'else', 'when',
  'where', 'why', 'how', 'all', 'each', 'every', 'any', 'some', 'no', 'not',
  'only', 'own', 'same', 'so', 'than', 'too', 'very', 'just', 'now', 'also',
  'we\'re', 'you\'re', 'who', 'what', 'which', 'here', 'there', 'more',
  'most', 'other', 'such', 'up', 'out', 'into', 'through', 'over', 'under',
  'role', 'team', 'work', 'job', 'company', 'candidate', 'applicants',
  'opportunity', 'position', 'experience', 'years', 'year', 'including',
  'across', 'ability', 'skills', 'responsibilities', 'requirements',
  'looking', 'seeking', 'join', 'help', 'us', 'our', 'required', 'preferred',
  'strong', 'excellent', 'good', 'plus', 'etc', 'day', 'time',
]);

export interface KeywordResult {
  keywords: string[];
  matched: string[];
  missing: string[];
}

export function extractKeywords(
  jobText: string,
  resumeText: string,
  topN = 20
): KeywordResult {
  const jd = (jobText || '').toLowerCase();
  const resume = (resumeText || '').toLowerCase();

  // Tokenize: words of 2+ chars, preserving alphanumerics, +, #, .
  const tokenPattern = /[a-z][a-z0-9+#.-]*/g;
  const tokens = jd.match(tokenPattern) || [];

  const counts = new Map<string, number>();
  for (const t of tokens) {
    if (t.length < 2 || STOP_WORDS.has(t)) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
  }

  // Also capture 2-grams that appear in the JD
  const wordStream = tokens.filter((t) => !STOP_WORDS.has(t));
  for (let i = 0; i < wordStream.length - 1; i++) {
    const bigram = `${wordStream[i]} ${wordStream[i + 1]}`;
    if (bigram.length > 6) {
      counts.set(bigram, (counts.get(bigram) || 0) + 2); // weight bigrams slightly higher
    }
  }

  // Rank by frequency
  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([kw]) => kw);

  const keywords = ranked.slice(0, topN);

  const matched: string[] = [];
  const missing: string[] = [];
  for (const kw of keywords) {
    if (resume.includes(kw)) matched.push(kw);
    else missing.push(kw);
  }

  return { keywords, matched, missing };
}
