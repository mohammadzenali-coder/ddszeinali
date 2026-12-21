import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const publicationInterval = 2 * 24 * 60 * 60 * 1000;
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tehran', dateStyle: 'short' }).format(new Date());
const dateLine = /^date: (\d{4}-\d{2}-\d{2})$/m;
const draftLine = /^draft: true\n/m;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const parts = ['01', '02', '03', '04', '05'].map((part) => process.env[`THOUGHT_QUEUE_${part}`]);

function dateTimestamp(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  return Date.parse(`${date}T00:00:00Z`);
}

function unpackQueue() {
  if (parts.some((part) => !part)) throw new Error('One or more thought queue secrets are missing.');
  try {
    return JSON.parse(gunzipSync(Buffer.from(parts.join(''), 'base64')).toString('utf8'));
  } catch {
    throw new Error('The thought queue could not be decoded.');
  }
}

function frontmatter(text) {
  return /^---\n([\s\S]*?\n)---\n/.exec(text.replaceAll('\r\n', '\n'));
}

function publishNext() {
  const { startDate, posts } = unpackQueue();
  const start = dateTimestamp(startDate);
  if (!Number.isFinite(start) || !Array.isArray(posts) || !posts.length) {
    throw new Error('The thought queue needs a start date and posts.');
  }

  const seen = new Set();
  let remaining = 0;
  let lastPublished = -Infinity;
  let next;
  for (const { slug, markdown } of posts) {
    if (typeof slug !== 'string' || !slugPattern.test(slug) || seen.has(slug) || typeof markdown !== 'string') {
      throw new Error('Invalid or duplicate entry in the thought queue.');
    }
    seen.add(slug);
    const path = `src/content/thoughts/${slug}.md`;
    const header = frontmatter(markdown)?.[1];
    if (!header || !dateLine.test(header) || !draftLine.test(header)) {
      throw new Error(`Invalid draft frontmatter for ${slug}.`);
    }
    if (!existsSync(path)) {
      remaining++;
      next ??= { slug, path, markdown };
      continue;
    }

    const publishedHeader = frontmatter(readFileSync(path, 'utf8'))?.[1];
    const publishedDate = dateTimestamp(publishedHeader?.match(dateLine)?.[1]);
    if (!Number.isFinite(publishedDate)) throw new Error(`Invalid publication date for ${slug}.`);
    lastPublished = Math.max(lastPublished, publishedDate);
  }

  if (!next) {
    console.log(`All ${posts.length} queued thoughts have been published.`);
    return;
  }
  const nextDate = Math.max(start, lastPublished + publicationInterval);
  if (dateTimestamp(today) < nextDate) {
    console.log(`${remaining} thoughts queued; next publication: ${new Date(nextDate).toISOString().slice(0, 10)} (Tehran).`);
    return;
  }

  const markdown = next.markdown.replaceAll('\r\n', '\n');
  const [originalHeader, fields] = frontmatter(markdown);
  const updatedFields = fields.replace(dateLine, `date: ${today}`).replace(draftLine, '');
  writeFileSync(next.path, `---\n${updatedFields}---\n${markdown.slice(originalHeader.length)}`, { flag: 'wx' });
  appendFileSync(process.env.GITHUB_OUTPUT, `path=${next.path}\nslug=${next.slug}\n`);
  console.log(`Prepared queued thought: ${next.slug}`);
}

publishNext();
