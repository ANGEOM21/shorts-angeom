import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const S = { sessions: 0, meta: null, got: Buffer.alloc(0), fail: 0, titles: [], channel: 'UC1' };
const srv = http.createServer(async (q, r) => {
  const b = []; for await (const c of q) b.push(c); const body = Buffer.concat(b);
  const json = (c, o, h = {}) => r.writeHead(c, { 'content-type': 'application/json', ...h }).end(JSON.stringify(o));
  if (q.url === '/token') return json(200, { access_token: 'x' });
  if (q.url.startsWith('/youtube/v3/channels')) return json(200, { items: [{ id: S.channel, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] });
  if (q.url.startsWith('/youtube/v3/playlistItems')) return json(200, { items: S.titles.map((t) => ({ snippet: { title: t, resourceId: { videoId: 'lama' } } })) });
  if (q.url.startsWith('/upload/')) { S.sessions++; S.meta = JSON.parse(body); S.got = Buffer.alloc(0); return r.writeHead(200, { location: base + '/sesi' }).end(); }
  if (q.url === '/sesi') {
    if (q.headers['content-range'].startsWith('bytes */')) return r.writeHead(308, S.got.length ? { range: `bytes=0-${S.got.length - 1}` } : {}).end();
    if (S.fail-- > 0) { S.got = Buffer.concat([S.got, body.subarray(0, 1000)]); return json(503, {}); }
    S.got = Buffer.concat([S.got, body]); return json(200, { id: 'baru123' });
  }
  json(404, {});
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
const root = await mkdtemp(path.join(tmpdir(), 'yt-'));
Object.assign(process.env, { TOKEN_URL: base + '/token', YT_API: base, VIDEOS_DIR: root, RETRY_MS: '1', YT_CLIENT_ID: '123456789012-' + 'a'.repeat(32) + '.apps.googleusercontent.com\n', YT_CLIENT_SECRET: 'b', YT_REFRESH_TOKEN: 'c', YT_CHANNEL_ID: 'UC1' });
delete process.env.GITHUB_STEP_SUMMARY;
const { main, validate, checkKeys } = await import('../scripts/upload.mjs');
const meta = { title: 'Tes', description: 'Halo', tags: ['AI'], privacy: 'private', madeForKids: false, usesAI: true };
const video = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));
const add = async (n, m) => { await mkdir(path.join(root, n)); await writeFile(path.join(root, n, 'meta.json'), JSON.stringify(m)); await writeFile(path.join(root, n, 'video.mp4'), video); };
const res = async (n) => JSON.parse(await readFile(path.join(root, n, 'result.json')));
test.after(async () => { srv.close(); srv.closeAllConnections(); await rm(root, { recursive: true }); });

test('upload lanjut setelah server putus, isi file utuh', async () => {
  S.fail = 2; await add('a', meta); await main();
  assert.equal((await res('a')).videoId, 'baru123');
  assert.deepEqual(S.got, video);
  assert.deepEqual(S.meta.status, { privacyStatus: 'private', selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
});
test('dijalankan ulang tidak upload dua kali', async () => { const n = S.sessions; await main(); assert.equal(S.sessions, n); });
test('judul yang sudah ada di channel dilewati', async () => { const n = S.sessions; S.titles = ['Dobel']; await add('b', { ...meta, title: 'Dobel' }); await main(); assert.equal(S.sessions, n); assert.equal((await res('b')).videoId, 'lama'); });
test('channel salah langsung berhenti', async () => { const n = S.sessions; S.channel = 'UC2'; await add('c', { ...meta, title: 'Lain' }); await assert.rejects(main, /bukan untuk channel/); assert.equal(S.sessions, n); });
test('meta tanpa pernyataan anak/AI ditolak', () => { assert.throws(() => validate({ title: 'x', privacy: 'public' }), /madeForKids.*usesAI/); });
test('kunci tertukar atau salah jenis dikenali tanpa membocorkan isi', () => {
  assert.throws(() => checkKeys({ YT_CLIENT_ID: 'GOCSPX-rahasia', YT_CLIENT_SECRET: '1-a.apps.googleusercontent.com', YT_REFRESH_TOKEN: 'ya29.rahasia' }),
    (e) => /tertukar.*tertukar.*Access token/.test(e.message) && !e.message.includes('rahasia'));
});
