import { Router } from 'express';
import { z } from 'zod';
import { stickyNoteColors, type StickyNote } from '../shared/types';
import { pool } from './db';
import { HttpError } from './data';

const noteSelect = `SELECT id,title,body_html AS "bodyHtml",color,sort_order AS "sortOrder",created_at AS "createdAt",updated_at AS "updatedAt"
  FROM sticky_notes`;
const styleNamePattern = /^(color|background-color|text-align)$/;
const styleValuePattern =
  /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(0|1|0?\.\d+)\s*\)|[a-z]+|left|center|right)$/i;
const attributePattern = /\s([\w:-]+)\s*=\s*(["'])(.*?)\2/g;
const allowedTags = new Set([
  'p',
  'div',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'span',
  'h1',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
]);

function sanitizeStyle(style: string) {
  return style
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [rawName, ...rawValue] = part.split(':');
      const name = rawName?.trim().toLowerCase();
      const value = rawValue.join(':').trim();
      return name && styleNamePattern.test(name) && styleValuePattern.test(value)
        ? `${name}: ${value}`
        : '';
    })
    .filter(Boolean)
    .join('; ');
}

function readAttributes(rawAttrs: string) {
  const attrs = new Map<string, string>();
  for (const match of rawAttrs.matchAll(attributePattern)) {
    attrs.set(match[1].toLowerCase(), match[3]);
  }
  return attrs;
}

function sanitizeHtml(html: string) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z][\w:-]*)\b([^>]*)>/gi, (match, tagName: string, rawAttrs: string) => {
      const tag = tagName.toLowerCase();
      const closing = match.startsWith('</');
      if (tag === 'font') {
        if (closing) return '</span>';
        const attrs = readAttributes(rawAttrs);
        const style = attrs.get('style') || '';
        const color = attrs.get('color') || '';
        const cleanStyle = sanitizeStyle(`${style}; color: ${color}`);
        return `<span${cleanStyle ? ` style="${cleanStyle.replaceAll('"', '&quot;')}"` : ''}>`;
      }
      if (!allowedTags.has(tag)) return '';
      if (closing) return `</${tag}>`;
      const attrs: string[] = [];
      const rawAttributeMap = readAttributes(rawAttrs);
      const style = rawAttributeMap.get('style');
      const cleanStyle = style ? sanitizeStyle(style) : '';
      if (cleanStyle) attrs.push(`style="${cleanStyle.replaceAll('"', '&quot;')}"`);
      if (tag === 'td' || tag === 'th') {
        const colspan = rawAttributeMap.get('colspan')?.match(/^\d{1,2}$/)?.[0];
        const rowspan = rawAttributeMap.get('rowspan')?.match(/^\d{1,2}$/)?.[0];
        if (colspan) attrs.push(`colspan="${Math.min(Number(colspan), 12)}"`);
        if (rowspan) attrs.push(`rowspan="${Math.min(Number(rowspan), 12)}"`);
      }
      return `<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}>`;
    });
}

const noteSchema = z
  .object({
    title: z.string().trim().max(120).default(''),
    bodyHtml: z.string().max(200_000).default(''),
    color: z.enum(stickyNoteColors).default('yellow'),
  })
  .strict()
  .transform((note) => ({ ...note, bodyHtml: sanitizeHtml(note.bodyHtml) }));
const orderSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(200),
  })
  .strict();

export const stickyNoteRoutes = Router();

stickyNoteRoutes.get('/sticky-notes', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.actor!.id]);
    let notes = (
      await client.query<StickyNote>(
        `${noteSelect} WHERE owner_id=$1 ORDER BY sort_order ASC,created_at ASC`,
        [req.actor!.id],
      )
    ).rows;
    if (!notes.length) {
      notes = (
        await client.query<StickyNote>(
          `INSERT INTO sticky_notes(owner_id,title,body_html,color,sort_order)
           VALUES($1,'','<p></p>','yellow',0)
           RETURNING id,title,body_html AS "bodyHtml",color,sort_order AS "sortOrder",
             created_at AS "createdAt",updated_at AS "updatedAt"`,
          [req.actor!.id],
        )
      ).rows;
    }
    await client.query('COMMIT');
    res.json(notes);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

stickyNoteRoutes.post('/sticky-notes', async (req, res) => {
  const data = noteSchema.parse(req.body);
  const result = await pool.query<StickyNote>(
    `WITH next_position AS (
       SELECT COALESCE(MIN(sort_order) - 1, 0) AS sort_order FROM sticky_notes WHERE owner_id=$1
     ),
     created AS (
       INSERT INTO sticky_notes(owner_id,title,body_html,color,sort_order)
       SELECT $1,$2,$3,$4,sort_order FROM next_position
       RETURNING id,title,body_html AS "bodyHtml",color,sort_order AS "sortOrder",
         created_at AS "createdAt",updated_at AS "updatedAt"
     )
     SELECT * FROM created`,
    [req.actor!.id, data.title, data.bodyHtml, data.color],
  );
  res.status(201).json(result.rows[0]);
});

stickyNoteRoutes.put('/sticky-notes/reorder', async (req, res) => {
  const data = orderSchema.parse(req.body);
  const positions = data.ids.map((_, index) => index);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query<{ id: string }>(
      'SELECT id FROM sticky_notes WHERE owner_id=$1 AND id=ANY($2::uuid[])',
      [req.actor!.id, data.ids],
    );
    if (owned.rowCount !== data.ids.length) throw new HttpError(404, 'Note not found.');
    await client.query(
      `UPDATE sticky_notes
       SET sort_order=ordered.position
       FROM unnest($1::uuid[], $2::int[]) AS ordered(id, position)
       WHERE sticky_notes.id=ordered.id AND sticky_notes.owner_id=$3`,
      [data.ids, positions, req.actor!.id],
    );
    const result = await client.query<StickyNote>(
      `${noteSelect} WHERE owner_id=$1 ORDER BY sort_order ASC,created_at ASC`,
      [req.actor!.id],
    );
    await client.query('COMMIT');
    res.json(result.rows);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});

stickyNoteRoutes.put('/sticky-notes/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const data = noteSchema.parse(req.body);
  const result = await pool.query<StickyNote>(
    `UPDATE sticky_notes SET title=$1,body_html=$2,color=$3,updated_at=now()
     WHERE id=$4 AND owner_id=$5
     RETURNING id,title,body_html AS "bodyHtml",color,sort_order AS "sortOrder",created_at AS "createdAt",updated_at AS "updatedAt"`,
    [data.title, data.bodyHtml, data.color, id, req.actor!.id],
  );
  if (!result.rowCount) throw new HttpError(404, 'Note not found.');
  res.json(result.rows[0]);
});

stickyNoteRoutes.delete('/sticky-notes/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owned = await client.query<{ id: string }>(
      'SELECT id FROM sticky_notes WHERE owner_id=$1 ORDER BY sort_order ASC,created_at ASC FOR UPDATE',
      [req.actor!.id],
    );
    if (!owned.rows.some((note) => note.id === id)) throw new HttpError(404, 'Note not found.');
    if (owned.rows.length <= 1) {
      throw new HttpError(
        409,
        'Keep at least one note. Create another note before deleting this one.',
      );
    }
    await client.query('DELETE FROM sticky_notes WHERE id=$1 AND owner_id=$2', [id, req.actor!.id]);
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
});
