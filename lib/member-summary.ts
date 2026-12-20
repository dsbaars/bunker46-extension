import { kindDetails, type KindDetail } from '@/lib/kinds';
import { revealInvisible } from '@/lib/reveal-invisible';

const MAX_LINE = 60;

type MemberEvent = { content?: unknown; tags?: unknown } | null | undefined;

function cut(text: string, max = MAX_LINE): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function flatContent(event: MemberEvent): string {
  return typeof event?.content === 'string' ? event.content.replace(/\s+/g, ' ').trim() : '';
}

function tagsOf(event: MemberEvent): unknown[] {
  return Array.isArray(event?.tags) ? event.tags : [];
}

function sameRow(a: KindDetail, b: KindDetail): boolean {
  return a.name === b.name && a.value === b.value;
}

function firstDifference(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** The line a request gets on its own: its first detail, or the start of its content. */
function plainLine(rows: KindDetail[], content: string): string {
  if (rows[0]) return cut(`${rows[0].name} ${rows[0].value}`);
  return cut(content) || '—';
}

/**
 * One line per request of a group, for the prompt's member list: what tells each request apart
 * from the others, so that requests differing only in a later field do not look the same.
 *
 * In order: the first detail of its kind (lib/kinds.ts) that not every other request shares;
 * else its content from just before where it first differs from another request's; else the
 * first tag where its tags differ. Requests with nothing to tell them apart get the same
 * line. Invisible and bidi characters are made visible.
 */
export function memberSummaries(kind: number | null, events: readonly unknown[]): string[] {
  const members = events as MemberEvent[];
  const rows = members.map((e) => (kind !== null ? kindDetails(kind, e).rows : []));
  const contents = members.map(flatContent);
  const tagJson = members.map((e) => tagsOf(e).map((t) => JSON.stringify(t)));

  return members.map((_, i) => {
    const others = members.map((__, j) => j).filter((j) => j !== i);
    const line = (() => {
      if (!others.length) return plainLine(rows[i]!, contents[i]!);

      const distinct = rows[i]!.find((row) =>
        others.some((j) => !rows[j]!.some((other) => sameRow(row, other)))
      );
      if (distinct) return cut(`${distinct.name} ${distinct.value}`);

      const content = contents[i]!;
      const differing = others.filter((j) => contents[j] !== content);
      if (differing.length) {
        const at = Math.min(...differing.map((j) => firstDifference(content, contents[j]!)));
        const start = Math.max(0, at - 20);
        const excerpt = content.slice(start, start + MAX_LINE);
        if (!excerpt) return '— (shorter)';
        return `${start > 0 ? '…' : ''}${cut(excerpt)}`;
      }

      const tags = tagJson[i]!;
      const tagDiffers = others.filter((j) => tagJson[j]!.join('\n') !== tags.join('\n'));
      if (tagDiffers.length) {
        const at = Math.min(
          ...tagDiffers.map((j) => {
            let k = 0;
            while (k < tags.length && tags[k] === tagJson[j]![k]) k++;
            return k;
          })
        );
        return at < tags.length ? cut(`tag ${tags[at]}`) : `tags ×${tags.length}`;
      }

      return plainLine(rows[i]!, content);
    })();
    return revealInvisible(line);
  });
}
