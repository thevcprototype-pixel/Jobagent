import pdfParse from 'pdf-parse';

/**
 * Parse a PDF resume buffer and extract raw text content.
 */
export async function parseResumePdf(buffer: Buffer): Promise<string> {
  try {
    const data = await pdfParse(buffer);
    return data.text.trim();
  } catch (err) {
    console.error('Error parsing PDF:', err);
    throw new Error('Failed to parse PDF file');
  }
}

// Vocabulary used as a safety net when the resume has no labelled skills section.
// Kept intentionally short — anything not matched still surfaces via the section
// scan. Add new entries as they come up in practice rather than padding for hypotheticals.
const SKILL_VOCAB = [
  // languages
  'Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'C#', 'Go', 'Rust', 'Ruby', 'PHP', 'Kotlin', 'Swift', 'R', 'Scala', 'SQL', 'Bash', 'PowerShell',
  // data / analytics
  'Pandas', 'NumPy', 'SciPy', 'Matplotlib', 'Seaborn', 'Plotly', 'Streamlit', 'Jupyter',
  'Power BI', 'Tableau', 'Looker', 'Excel', 'Google Sheets', 'dbt', 'Airflow', 'Snowflake', 'BigQuery', 'Redshift', 'Databricks', 'Spark', 'Hadoop', 'Kafka',
  // ml
  'TensorFlow', 'PyTorch', 'scikit-learn', 'Keras', 'Hugging Face', 'LangChain',
  // web / backend
  'React', 'Next.js', 'Vue', 'Angular', 'Svelte', 'Node.js', 'Express', 'FastAPI', 'Django', 'Flask', 'Spring', 'Rails', '.NET',
  // cloud / infra
  'AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform', 'Ansible', 'Linux',
  // db
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'SQLite', 'Elasticsearch',
  // tooling
  'Git', 'GitHub', 'GitLab', 'Jira', 'Figma',
  // soft / domain
  'Data Cleaning', 'Dashboard Design', 'KPI', 'Analytics', 'Data Visualization',
  'A/B Testing', 'ETL', 'Data Modeling', 'Statistical Analysis', 'Forecasting',
];

const SECTION_HEADINGS = /^(?:technical\s+skills|skills|technologies|tools(?:\s+(?:&|and)\s+technologies)?|core\s+competencies|technical\s+proficiencies)\s*:?\s*$/im;
const NEXT_SECTION = /^(?:experience|work\s+experience|professional\s+experience|education|projects?|certifications?|awards?|publications?|references?|summary|profile|objective)\b/im;

/**
 * Extract a comma-separated skills list from resume raw text.
 *
 * Strategy: find a "Skills" / "Technologies" section by heading and pull what
 * follows until the next major section. Falls back to vocabulary matching
 * across the full text when no section heading is present.
 *
 * Returns an empty string when nothing usable is found — never invents skills.
 */
export function extractSkills(rawText: string): string {
  if (!rawText) return '';
  const text = rawText.replace(/\r\n?/g, '\n');
  const fromSection = extractFromSection(text);
  const fromVocab = extractFromVocab(text);

  // Prefer the section if present, augment with any vocab hits not already there.
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const item of [...splitSkillList(fromSection), ...fromVocab]) {
    const key = item.toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged.join(', ').slice(0, 400);
}

function extractFromSection(text: string): string {
  const lines = text.split('\n');
  const headingIdx = lines.findIndex((l) => SECTION_HEADINGS.test(l.trim()));
  if (headingIdx === -1) return '';
  const collected: string[] = [];
  for (let i = headingIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      // allow a single blank line inside the section, stop on a second
      if (collected.length && !lines[i + 1]?.trim()) break;
      continue;
    }
    if (NEXT_SECTION.test(line)) break;
    collected.push(line);
    if (collected.join(' ').length > 800) break;
  }
  return collected.join(', ');
}

function splitSkillList(blob: string): string[] {
  if (!blob) return [];
  return blob
    .split(/[•·,;|\n]+/)
    .map((s) => s.replace(/^[\s\-–—*]+|[\s\-–—*]+$/g, '').trim())
    .filter((s) => s.length >= 2 && s.length <= 40);
}

function extractFromVocab(text: string): string[] {
  const hits: string[] = [];
  for (const skill of SKILL_VOCAB) {
    const pattern = new RegExp(`(?<![A-Za-z0-9+#.])${escapeRegex(skill)}(?![A-Za-z0-9+#.])`, 'i');
    if (pattern.test(text)) hits.push(skill);
  }
  return hits;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Pull a short narrative excerpt from the resume — the bit a human would skim
 * to understand "who this candidate is": the summary/objective if present,
 * otherwise the first ~600 chars of meaningful text after stripping headings.
 */
export function extractExcerpt(rawText: string, maxChars = 600): string {
  if (!rawText) return '';
  const text = rawText.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  const summaryIdx = lines.findIndex((l) =>
    /^(?:summary|profile|objective|about)\s*:?\s*$/im.test(l.trim())
  );
  if (summaryIdx !== -1) {
    const collected: string[] = [];
    for (let i = summaryIdx + 1; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {
        if (collected.length) break;
        continue;
      }
      if (NEXT_SECTION.test(line)) break;
      collected.push(line);
      if (collected.join(' ').length >= maxChars) break;
    }
    if (collected.length) return collected.join(' ').slice(0, maxChars);
  }

  // Fallback: skip likely contact info / heading lines, keep prose.
  const prose: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.length < 4) continue;
    if (/@|^\+?\d[\d\s\-().]{6,}$/.test(line)) continue; // email / phone
    if (/^(linkedin|github|twitter|portfolio)/i.test(line)) continue;
    prose.push(line);
    if (prose.join(' ').length >= maxChars) break;
  }
  return prose.join(' ').slice(0, maxChars);
}
