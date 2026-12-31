import { Hono } from 'hono';
import type { MediaUpload } from '../shared/types';
import type { AppEnv } from './session';

// Pictures in questions and concepts (migration 0019). The page crops and shrinks a picture before sending it, so
// an upload is one small image. It is stored in R2 under a random key; texts point at it with a line
// ![description](img:KEY){size}.

/** Adding a picture: under the bank router, whose middleware requires a menu that writes questions or concepts. */
export const mediaAdmin = new Hono<AppEnv>();

/** Showing a picture: open to anyone with the key, so <img> works in the page and in the app without signing in. */
export const mediaPublic = new Hono<AppEnv>();

const TYPES: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_BYTES = 1_500_000;
const KEY = /^[a-z0-9]{16,64}\.(?:webp|jpg|png)$/;

mediaAdmin.post('/', async (c) => {
  const type = (c.req.header('content-type') ?? '').split(';')[0].trim();
  const width = Number(c.req.query('w'));
  const height = Number(c.req.query('h'));
  if (!TYPES[type] || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 8000 || height > 8000) {
    return c.json({ error: 'invalid' }, 400);
  }
  const body = await c.req.arrayBuffer();
  if (body.byteLength < 1 || body.byteLength > MAX_BYTES) return c.json({ error: 'too_large' }, 413);
  const key = `${crypto.randomUUID().replace(/-/g, '')}.${TYPES[type]}`;
  await c.env.MEDIA.put(key, body, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' } });
  await c.env.DB.prepare(
    'INSERT INTO media (key, content_type, bytes, width, height, created_by_user_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
  ).bind(key, type, body.byteLength, width, height, c.get('userId')).run();
  return c.json({ key, width, height } satisfies MediaUpload, 201);
});

/** The picture keys a text points at. */
export const mediaKeysIn = (...texts: (string | null | undefined)[]) =>
  [...new Set([...texts.join('\n').matchAll(/img:([a-z0-9]{16,64}\.(?:webp|jpg|png))/g)].map((m) => m[1]))];

/** Whether any saved question (archived ones too), concept or passage still shows the picture. */
async function mediaInUse(db: D1Database, key: string) {
  const row = await db.prepare(
    `SELECT EXISTS (SELECT 1 FROM question WHERE instr(prompt, ?1) OR instr(answer, ?1) OR instr(explanation, ?1)
                    OR instr(coalesce(options_json, ''), ?1))
         OR EXISTS (SELECT 1 FROM concept WHERE instr(body, ?1))
         OR EXISTS (SELECT 1 FROM passage WHERE instr(instruction, ?1) OR instr(body, ?1) OR instr(coalesce(answer, ''), ?1)) AS used`,
  ).bind(key).first<{ used: number }>();
  return !!row?.used;
}

/**
 * Deletes, from R2 and the media table, the pictures among keys that nothing saved shows any more. Called with
 * the pictures a text had before it was changed or deleted; a picture another text uses stays.
 */
export async function dropUnusedMedia(env: Env, keys: string[]) {
  let dropped = 0;
  for (const key of keys) {
    if (!KEY.test(key) || await mediaInUse(env.DB, key)) continue;
    await env.MEDIA.delete(key);
    await env.DB.prepare('DELETE FROM media WHERE key = ?1').bind(key).run();
    dropped++;
  }
  return dropped;
}

/** The pictures a text had and no longer has, after an edit. */
export const removedMedia = (before: string[], after: string[]) => before.filter((k) => !after.includes(k));

// Taking a picture out of a text in a form (✕): it goes from R2 and the table too, unless a saved text still
// shows it; that one goes when the text is saved without it.
mediaAdmin.delete('/:key', async (c) => {
  const key = c.req.param('key');
  if (!KEY.test(key)) return c.json({ error: 'not_found' }, 404);
  if (await mediaInUse(c.env.DB, key)) return c.json({ error: 'in_use' }, 409);
  await dropUnusedMedia(c.env, [key]);
  return c.body(null, 204);
});

mediaPublic.get('/:key', async (c) => {
  const key = c.req.param('key');
  if (!KEY.test(key)) return c.json({ error: 'not_found' }, 404);
  // A deleted picture is gone from the table first of all; R2 is not asked for it.
  if (!await c.env.DB.prepare('SELECT 1 FROM media WHERE key = ?1').bind(key).first()) return c.json({ error: 'not_found' }, 404);
  const object = await c.env.MEDIA.get(key);
  if (!object) return c.json({ error: 'not_found' }, 404);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  return new Response(object.body, { headers });
});
