// Jalankan SEKALI di laptop: node scripts/auth.mjs client_secret_xxx.json USERNAME/NAMA-REPO
// Membuka izin Google, lalu menyimpan 3 kunci langsung ke GitHub Secrets.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const [file, repo] = process.argv.slice(2);
if (!file || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) {
  console.error('Pakai: node scripts/auth.mjs client_secret_xxx.json USERNAME/NAMA-REPO');
  process.exit(1);
}
const cfg = JSON.parse(await readFile(file, 'utf8')).installed;
if (!cfg) {
  console.error('File ini bukan OAuth client tipe "Desktop app". Buat ulang dengan tipe itu.');
  process.exit(1);
}
if (spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' }).status !== 0) {
  console.error('GitHub CLI belum siap. Pasang dari https://cli.github.com lalu jalankan: gh auth login');
  process.exit(1);
}

const b64 = (b) => b.toString('base64url');
const verifier = b64(randomBytes(48));
const state = b64(randomBytes(24));
const server = http.createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const redirect = `http://127.0.0.1:${server.address().port}`;
const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: cfg.client_id,
  redirect_uri: redirect,
  response_type: 'code',
  scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
  access_type: 'offline',
  prompt: 'consent select_account',
  state,
  code_challenge: b64(createHash('sha256').update(verifier).digest()),
  code_challenge_method: 'S256',
});
console.log('\nBuka link ini di browser laptop:\n\n' + url + '\n');

const code = await new Promise((resolve, reject) => {
  server.on('request', (req, res) => {
    const q = new URL(req.url, redirect).searchParams;
    if (!q.has('code') && !q.has('error')) return res.writeHead(404).end();
    if (q.get('state') !== state) return res.writeHead(400).end('State tidak cocok.');
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('Beres. Tab ini boleh ditutup, balik ke terminal.');
    q.has('code') ? resolve(q.get('code')) : reject(new Error('Izin ditolak: ' + q.get('error')));
  });
});
server.close();

const r = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({
    client_id: cfg.client_id, client_secret: cfg.client_secret, code,
    code_verifier: verifier, redirect_uri: redirect, grant_type: 'authorization_code',
  }),
});
const tok = await r.json();
if (!r.ok || !tok.refresh_token) throw new Error('Gagal mengambil token: ' + (tok.error_description ?? tok.error ?? r.status));

const me = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
  headers: { authorization: `Bearer ${tok.access_token}` },
});
const ch = (await me.json()).items?.[0];
if (!ch) throw new Error('Channel tidak ketemu. Pastikan YouTube Data API v3 aktif dan akun yang dipilih benar.');
console.log(`Channel: ${ch.snippet.title} (${ch.id})`);

const secrets = {
  YT_CLIENT_ID: cfg.client_id, YT_CLIENT_SECRET: cfg.client_secret,
  YT_REFRESH_TOKEN: tok.refresh_token, YT_CHANNEL_ID: ch.id,
};
for (const [name, value] of Object.entries(secrets)) {
  // Nilai dikirim lewat stdin, jadi tidak tampil di layar atau riwayat terminal.
  const p = spawnSync('gh', ['secret', 'set', name, '--repo', repo], { input: value, encoding: 'utf8' });
  if (p.status !== 0) throw new Error(`Gagal menyimpan ${name}: ${p.stderr}`);
  console.log(`Tersimpan di GitHub Secrets: ${name}`);
}
console.log(`\nSelesai. Hapus file ${file} dari laptop kalau sudah tidak dipakai.`);
process.exit(0);
