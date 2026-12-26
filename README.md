# Uploader Shorts AN GEOM

Mengunggah video ke YouTube lewat GitHub Actions. Laptop hanya dipakai untuk setup.

## Setup sekali

Butuh Node.js 20+, Git, dan GitHub CLI (`winget install GitHub.cli`, lalu `gh auth login`).

### 1. Google Cloud
1. Buka https://console.cloud.google.com/projectcreate, buat proyek `shorts-angeom`. Jangan aktifkan billing.
2. Buka https://console.cloud.google.com/apis/library/youtube.googleapis.com, pastikan proyeknya benar, klik **Enable**.
3. Buka https://console.cloud.google.com/auth/overview, klik **Get started**. Nama aplikasi `Shorts AN GEOM`, isi email, pilih **External**, lalu selesaikan.
   Kalau ada pilihan **Personal**, pilih itu dan lewati langkah 4.
4. Buka menu **Branding**, isi link home page dan kebijakan privasi di domain sendiri, tambahkan domainnya di **Authorized domains**, lalu simpan. Setelah itu buka menu **Audience**, klik **Publish app**, lalu konfirmasi sampai statusnya **In production**. Kalau tetap Testing, izinnya mati setelah 7 hari.
5. Buka menu **Clients**, klik **Create client**, pilih **Desktop app**, buat, lalu unduh file JSON-nya.

### 2. GitHub
Di folder ini:

```
git init -b main
git add .
git commit -m "Uploader awal"
gh repo create shorts-angeom --private --source . --push
```

### 3. Hubungkan channel
Pindahkan file JSON ke folder ini, lalu:

```
node scripts/auth.mjs NAMA_FILE.json ANGEOM21/shorts-angeom
```

Buka link yang muncul dan pilih akun channel AN GEOM. Karena aplikasinya buatan sendiri, Google menampilkan peringatan belum diverifikasi. Pastikan namanya `Shorts AN GEOM`, lalu pilih **Advanced** dan lanjutkan. Centang semua izin YouTube.

Terminal harus menampilkan nama channel yang benar dan empat kunci tersimpan. Setelah itu hapus file JSON-nya. Jangan pernah commit atau mengirim file itu ke siapa pun.

### Alternatif setup dari HP
Tanpa laptop: buat OAuth client tipe **Web application** dengan redirect URI `https://developers.google.com/oauthplayground`, ambil refresh token di OAuth Playground memakai kredensial sendiri, lalu isi secrets `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, dan `YT_REFRESH_TOKEN` di pengaturan repo.

## Cara kerja

Tambahkan folder `videos/<nama>/` berisi `video.mp4` dan `meta.json`, lalu push ke `main`:

```json
{
  "title": "Judul video",
  "description": "Deskripsi #AI #Shorts",
  "tags": ["AI", "teknologi"],
  "privacy": "private",
  "madeForKids": false,
  "usesAI": true
}
```

Link hasilnya dicatat di `result.json`. Video yang sudah punya `result.json`, atau judulnya sama dengan 50 upload terakhir, tidak diunggah lagi.

Push berarti upload. Video hanya boleh di-push setelah pemilik channel menyetujuinya.

## Mencabut akses
Hapus aplikasi ini di https://myaccount.google.com/connections, lalu hapus secrets di pengaturan repo.
