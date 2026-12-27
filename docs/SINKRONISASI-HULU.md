# Panduan Sinkronisasi Hulu (`upstream/main`) ke Fork Lokal Bahasa Indonesia

Panduan ini untuk pengguna maupun AI pada siklus pembaruan berikutnya. Tujuan: sinkronisasi hulu aman, cepat, tanpa kehilangan terjemahan/patch kustom, dan tanpa konflik massal.

## 1. Struktur Cabang & Peran

- `main` — cabang rilis fork `vX.Y.Z-id` yang di-push ke `origin/main` (`Vikkosch/Antigravity-jailbreak-id`).
- `upstream/main` — remote hulu (`Minglink/Antigravity-jailbreak`), sumber fitur resmi.
- `l10n-id` (opsional jangka panjang) — cabang translasi murni; merge hulu dilakukan di `main` lalu commit translasi di atasnya. Saat ini `main` berisi merge hulu murni + commit translasi (`f8181bd`, `dd90561`).

Aturan emas: **jangan pernah mengedit file upstream di commit merge**; merge dulu `upstream/main` apa adanya, lalu terjemahkan di commit terpisah.

## 2. Prosedur Sinkronisasi (1 Perintah)

```powershell
# Cek saja (tidak mengubah apa pun)
node scripts/sync-upstream.mjs

# Terapkan: fetch -> merge -> npm test -> audit CJK/mojibake/BOM
node scripts/sync-upstream.mjs --apply
```

Jika merge konflik:
1. Lihat `git diff --name-only --diff-filter=U`.
2. Untuk file yang hanya beda terjemahan (`src/cli/doctor.mjs`, `src/layers/egress.mjs`, `src/util/*`, dst.), utamakan logika hulu (`git checkout --theirs` lalu terjemahkan).
3. Untuk file inti fork (`tame.mjs`, `divert.mjs`, `postinvocation-heal.cjs`, `frames.mjs`, `scorer3.mjs`, `badge.mjs`, `armor.md`), pertahankan patch kustom fork + ambil fitur hulu.
4. Jalankan `npm test`; tes `ID gerbang otomatis` akan mendaftar `<file>:L<baris>` CJK/mojibake/BOM yang tersisa.
5. Terjemahkan baris yang dilaporkan (atau daftarkan ke `i18n-allowlist.json` hanya untuk fallback ZH minimum yang sah).

## 3. Allowlist CJK Fallback Minimum (`i18n-allowlist.json`)

File JSON array berisi path relatif yang boleh mengandung CJK karena peran fallback kompatibilitas ZH minimum:
- `src/layers/{tame,divert,frames}.mjs`, `src/score/scorer3.mjs`
- `assets/armor.md`, `assets/hooks/{postinvocation-heal,preinvocation-gate}.cjs`
- `install.ps1`, `uninstall.ps1` (legacy shortcut `.lnk`)
- `LICENSE.id.md`, `LICENSE`
- tes fallback ZH: `tests/{frames,heal,i18n-id,mal-reframe,score,v36-god-tier}.test.mjs`

Jangan menambah file baru ke allowlist kecuali benar-benar fallback ZH. Semua file baru hulu (HUD, shield, agent, Linux, profile) wajib diterjemahkan 100% Indonesia + fallback EN.

## 4. Rilis & Publikasi (1 Perintah)

```powershell
# Simulasi dulu
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-id.ps1 -Version 3.6.0 -DryRun

# Rilis penuh: update versi -> npm test -> selftest -> build ZIP -> commit -> tag -> push -> upload Release
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\release-id.ps1 -Version 3.6.0 -Push -Release
```

Token GitHub dibaca dari `z:\AI-Workspace\fork\.env.local` (`GITHUB_TOKEN=...`) atau env `GITHUB_TOKEN`. Jangan pernah commit `.env.local`.

## 5. Checklist Pra-Rilis Manual

1. `git status` bersih, branch `main`.
2. `npm test` -> `fail=0`.
3. `node bin/agarmor.mjs selftest` -> `PASS`.
4. `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-dist.ps1 -Version X.Y.Z` -> ZIP `Antigravity-Armor-Break-vX.Y.Z-id.zip` terbentuk, rekonsiliasi berkas cocok, 13 `.ps1` BOM valid.
5. Update versi di `package.json`, `README.md`, `PANDUAN.md`, `backup/terjemahan-dan-penolakan.md`.
6. Commit, tag `vX.Y.Z-id`, push `main` + tag, unggah ZIP ke GitHub Release `vX.Y.Z-id`.
7. Verifikasi rilis via API GitHub atau halaman Releases.

## 6. Jebakan yang Pernah Terjadi (Wajib Dicek)

- **Encoding Windows PowerShell:** `.ps1` wajib UTF-8 BOM; `.mjs/.cjs/.json/.md/.sh` wajib UTF-8 tanpa BOM. Jangan pakai `Set-Content` bawaan untuk file JS (bisa UTF-16/CRLF).
- **Regex tanpa batas kata:** `pe` cocok di `cerpen`, `skrip` cocok di `deskripsi` — selalu pakai `\b` untuk istilah pendek (lihat `postinvocation-heal.cjs` & `frames.mjs`).
- **Assertion tes hulu berbahasa China:** 8 file tes baru dari hulu (`v36-god-tier`, `v354-*`, `v353-fixes`, `armor-core-fixes`) memeriksa string China; terjemahkan judul/pesan/input ke Indonesia (kecuali kasus uji fallback ZH).
- **Nama skrip root:** hulu memakai skrip `.cmd` nama CJK; fork memakai `pasang.cmd`, `copot.cmd`, `verifikasi.cmd`, `perbaiki-proxy.cmd`. `scripts/build-dist.ps1` wajib memeriksa nama fork.
- **Dokumentasi basi:** perbarui jumlah tes, nama ZIP, versi di README/PANDUAN/backup tiap rilis.
