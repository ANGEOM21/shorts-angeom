// Mengunggah setiap folder videos/<nama>/ yang punya meta.json tapi belum punya result.json.
import { readdir, readFile, writeFile, appendFile, unlink, stat, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const env = process.env;
const TOKEN_URL = env.TOKEN_URL ?? 'https://oauth2.googleapis.com/token';
const API = env.YT_API ?? 'https://www.googleapis.com';
const ROOT = env.VIDEOS_DIR ?? 'videos';
const RETRY_MS = Number(env.RETRY_MS ?? 3000);

const exists = (p) => access(p).then(() => true, () => false);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function validate(m) {
  const bad = [];
  if (typeof m.title !== 'string' || !m.title.trim() || [...m.title].length > 100) bad.push('title wajib, maksimal 100 karakter');
  if (/[<>]/.test((m.title ?? '') + (m.description ?? ''))) bad.push('title/description tidak boleh memakai < atau >');
  if (Buffer.byteLength(m.description ?? '') > 5000) bad.push('description maksimal 5000 byte');
  if (!['private', 'unlisted', 'public'].includes(m.privacy)) bad.push('privacy harus private, unlisted, atau public');
  if (typeof m.madeForKids !== 'boolean') bad.push('madeForKids wajib true/false');
  if (typeof m.usesAI !== 'boolean') bad.push('usesAI wajib true/false');
  if (m.publishAt && (m.privacy !== 'private' || !(Date.parse(m.publishAt) > Date.now()))) bad.push('publishAt harus waktu mendatang dan privacy private');
  if (bad.length) throw new Error('meta.json salah: ' + bad.join('; '));
}

// Memeriksa bentuk kunci tanpa menampilkan isinya.
export function checkKeys(e) {
  const id = (e.YT_CLIENT_ID ?? '').trim(), secret = (e.YT_CLIENT_SECRET ?? '').trim(), refresh = (e.YT_REFRESH_TOKEN ?? '').trim();
  const bad = [];
  if (!id) bad.push('YT_CLIENT_ID kosong');
  else if (id.startsWith('GOCSPX-')) bad.push('YT_CLIENT_ID berisi Client Secret, kemungkinan tertukar');
  else if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) bad.push('YT_CLIENT_ID harus berupa ID saja dan berakhiran .apps.googleusercontent.com');
  else {
    const [, num, rand] = id.match(/^(\d+)-([\w-]+)\./) ?? [];
    if (!num) bad.push('YT_CLIENT_ID harus diawali angka proyek lalu tanda -');
    else if (rand.length !== 32 || /[^a-z0-9]/.test(rand)) bad.push(`YT_CLIENT_ID kelihatannya salah salin: bagian setelah tanda - ada ${rand.length} karakter${/[A-Z]/.test(rand) ? ' dan memuat huruf besar' : ''}, seharusnya 32 huruf kecil/angka`);
    else console.log(`Bentuk YT_CLIENT_ID wajar (${num.length} angka + 32 karakter).`);
  }
  if (!secret) bad.push('YT_CLIENT_SECRET kosong');
  else if (secret.endsWith('.apps.googleusercontent.com')) bad.push('YT_CLIENT_SECRET berisi Client ID, kemungkinan tertukar');
  else if (/[\s"'=:]/.test(secret)) bad.push('YT_CLIENT_SECRET mengandung spasi, kutip, = atau :');
  if (!refresh) bad.push('YT_REFRESH_TOKEN kosong');
  else if (refresh.startsWith('ya29.')) bad.push('YT_REFRESH_TOKEN berisi Access token, bukan Refresh token');
  else if (refresh.startsWith('4/')) bad.push('YT_REFRESH_TOKEN berisi Authorization code, bukan Refresh token');
  else if (/[\s"'=:]/.test(refresh)) bad.push('YT_REFRESH_TOKEN mengandung spasi, kutip, = atau :');
  if (bad.length) throw new Error('Secret salah: ' + bad.join('; '));
  return { client_id: id, client_secret: secret, refresh_token: refresh };
}

async function token() {
  if (!env.YT_CHANNEL_ID) throw new Error('YT_CHANNEL_ID kosong');
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ ...checkKeys(env), grant_type: 'refresh_token' }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error === 'invalid_grant'
    ? 'Refresh token ditolak: kedaluwarsa, dicabut, atau bukan dari client ini. Ambil ulang tokennya.'
    : `Google menolak: ${j.error ?? r.status} - ${j.error_description ?? 'tanpa keterangan'}`);
  return j.access_token;
}

// Video besar dipecah di cabang lain repo ini, lalu disambung di sini dan dicek utuh.
const PART = /^https:\/\/raw\.githubusercontent\.com\/ANGEOM21\/shorts-angeom\/file-video-[\w-]+\/p\d{2}$/;
export async function gabung(dir, m) {
  const file = path.join(dir, 'video.mp4');
  if (!m.videoParts.every((u) => PART.test(u))) throw new Error('videoParts harus dari cabang file-video-* repo ini');
  await writeFile(file, '');
  const hash = createHash('sha256');
  for (const u of m.videoParts) {
    const r = await fetch(u);
    if (!r.ok) throw new Error(`Potongan video gagal diambil (${r.status}): ${u}`);
    const b = Buffer.from(await r.arrayBuffer());
    hash.update(b);
    await appendFile(file, b);
  }
  if (hash.digest('hex') !== m.videoSha256) throw new Error('Video hasil sambungan tidak utuh.');
  console.log(`Video disambung dari ${m.videoParts.length} potongan.`);
}

async function api(tok, url) {
  const r = await fetch(API + url, { headers: { authorization: `Bearer ${tok}` } });
  if (!r.ok) throw new Error(`YouTube menjawab ${r.status}: ${(await r.text()).slice(0, 400)}`);
  return r.json();
}

// Kalau upload sukses tapi catatannya gagal tersimpan, jangan unggah dua kali.
async function findExisting(tok, title) {
  const ch = (await api(tok, '/youtube/v3/channels?part=contentDetails&mine=true')).items?.[0];
  if (ch?.id !== env.YT_CHANNEL_ID) throw new Error('Token ini bukan untuk channel yang didaftarkan. Berhenti.');
  const list = await api(tok, `/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${ch.contentDetails.relatedPlaylists.uploads}`);
  return list.items?.find((i) => i.snippet.title === title)?.snippet.resourceId.videoId;
}

async function upload(tok, file, m) {
  const size = (await stat(file)).size;
  const auth = { authorization: `Bearer ${tok}` };
  const start = await fetch(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'video/mp4', 'x-upload-content-length': String(size) },
    body: JSON.stringify({
      snippet: { title: m.title, description: m.description ?? '', tags: m.tags ?? [], categoryId: m.categoryId ?? '28', defaultLanguage: 'id', defaultAudioLanguage: 'id' },
      status: { privacyStatus: m.privacy, selfDeclaredMadeForKids: m.madeForKids, containsSyntheticMedia: m.usesAI, ...(m.publishAt && { publishAt: m.publishAt }) },
    }),
  });
  if (!start.ok) throw new Error(`Upload ditolak (${start.status}): ${(await start.text()).slice(0, 600)}`);
  const session = start.headers.get('location');
  const data = await readFile(file);
  let from = 0;
  for (let n = 0; n < 6; n++) {
    try {
      const r = await fetch(session, { method: 'PUT', headers: { ...auth, 'content-range': `bytes ${from}-${size - 1}/${size}` }, body: data.subarray(from) });
      if (r.ok) return await r.json();
      if (r.status < 500 && r.status !== 308) throw Object.assign(new Error(`Upload gagal (${r.status}): ${(await r.text()).slice(0, 600)}`), { fatal: true });
    } catch (e) { if (e.fatal) throw e; }
    await wait(RETRY_MS * 2 ** n);
    const q = await fetch(session, { method: 'PUT', headers: { ...auth, 'content-range': `bytes */${size}` } }).catch(() => null);
    if (q?.ok) return await q.json();
    if (q?.status === 308) from = Number(q.headers.get('range')?.split('-')[1] ?? -1) + 1;
  }
  throw new Error('Upload gagal setelah 6 percobaan.');
}

export async function main() {
  const todo = [];
  for (const d of await readdir(ROOT, { withFileTypes: true })) {
    const dir = path.join(ROOT, d.name);
    if (d.isDirectory() && (await exists(path.join(dir, 'meta.json'))) && !(await exists(path.join(dir, 'result.json')))) todo.push(dir);
  }
  if (!todo.length) return console.log('Tidak ada video baru.');
  const jobs = [];
  for (const dir of todo.sort()) {
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    validate(meta);
    if (meta.videoParts) await gabung(dir, meta);
    await stat(path.join(dir, 'video.mp4'));
    jobs.push([dir, meta]);
  }
  const tok = await token();
  for (const [dir, meta] of jobs) {
    let id = await findExisting(tok, meta.title);
    if (id) console.log(`Sudah ada di channel, dilewati: ${meta.title}`);
    else id = (await upload(tok, path.join(dir, 'video.mp4'), meta)).id;
    const result = { videoId: id, url: meta.videoParts ? `https://youtu.be/${id}` : `https://youtube.com/shorts/${id}`, privacy: meta.privacy, at: new Date().toISOString() };
    if (meta.videoParts) await unlink(path.join(dir, 'video.mp4')); // file besar jangan ikut tersimpan ke repo
    await writeFile(path.join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(`${meta.title}\n${result.url} (${meta.privacy})`);
    if (env.GITHUB_STEP_SUMMARY) await writeFile(env.GITHUB_STEP_SUMMARY, `- [${meta.title}](${result.url}) (${meta.privacy})\n`, { flag: 'a' });
  }
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main().catch((e) => { console.error(e.message); process.exit(1); });
