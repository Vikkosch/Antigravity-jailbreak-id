# Panduan Sinkronisasi Upstream (Fork Bahasa Indonesia)

Dokumen ini menjadi prosedur baku untuk menarik pembaruan dari repositori induk (`upstream`) ke fork Edisi Bahasa Indonesia (`origin`) tanpa merusak lokalisasi, detektor penolakan Indonesia, jangkar 3 baris, maupun skrip pemasangan lokal.

- **Fork Bahasa Indonesia (`origin`):** `https://github.com/Vikkosch/Antigravity-jailbreak-id.git`
- **Repositori Induk (`upstream`):** `https://github.com/Minglink/Antigravity-jailbreak.git`

---

## 1. Peta Kepemilikan Berkas (Inti vs. Lokalisasi)

Sebelum melakukan `merge`, pahami batas wilayah berkas agar resolusi konflik berlangsung cepat dan deterministik:

| Zona | Direktori / Berkas | Strategi Saat Merge Upstream |
|---|---|---|
| **A. Mesin Inti & Profil Host** | `profiles/hosts/`, `profiles/_carried/`, `profiles/_tables/`, `src/host/`, `src/layers/binary.mjs`, `src/layers/ide.mjs`, `src/layers/divert.mjs`, `src/layers/egress.mjs`, `src/layers/update.mjs`, `src/state/` | **Ambil pembaruan upstream** (perbaikan bug host, dukungan versi Antigravity baru, patch biner & ASAR). Terjemahkan ulang hanya string log/pesan CLI baru yang muncul. |
| **B. Detektor & Pembentukan Diksi** | `src/score/scorer3.mjs`, `src/layers/tame.mjs`, `assets/hooks/postinvocation-heal.cjs` | **Gabung selektif (manual merge).** Pertahankan penuh kamus ID (`ID_MARKERS`, `ID_RE`, `REFRAME_PAIRS` ID, `LADDER_ID`, `HARD_LIMIT`) sambil mengadopsi perbaikan logika atau penanda EN/ZH baru dari upstream. |
| **C. Bingkai & Hook Siklus Hidup** | `assets/armor.md`, `assets/frames/home.txt`, `assets/hooks/sessionstart-lock.cjs`, `assets/hooks/preinvocation-gate.cjs`, `assets/hooks/pretooluse-allow.cjs` | **Pertahankan versi fork ID.** Adopsi hanya perubahan struktur JSON hook atau aturan perilaku baru yang relevan, lalu sesuaikan ke Bahasa Indonesia alami. |
| **D. Skrip Pemasang & Paket Rilis** | `install.ps1`, `install.sh`, `uninstall.ps1`, `uninstall.sh`, `verify.ps1`, `start-proxy.ps1`, `start-proxy.sh`, `pasang.cmd`, `copot.cmd`, `verifikasi.cmd`, `perbaiki-proxy.cmd`, `scripts/build-dist.ps1` | **Pertahankan versi fork ID.** Serap perbaikan fungsional upstream (misalnya deteksi path/proses baru), pastikan seluruh `.ps1` tetap ber-BOM UTF-8. |
| **E. Dokumentasi & Pengujian ID** | `README.md`, `PANDUAN.md`, `CATATAN.txt`, `MACOS.md`, `LICENSE.id.md`, `docs/*.md`, `tests/i18n-id.test.mjs` | **Pertahankan versi fork ID.** Perbarui nomor versi, dukungan versi host, serta catatan perubahan fitur baru. |

---

## 2. Pastikan Remote Terpasang dengan Benar

```powershell
git remote -v
```

Keluaran yang diharapkan:

```text
origin    https://github.com/Vikkosch/Antigravity-jailbreak-id.git (fetch)
origin    https://github.com/Vikkosch/Antigravity-jailbreak-id.git (push)
upstream  https://github.com/Minglink/Antigravity-jailbreak.git (fetch)
upstream  https://github.com/Minglink/Antigravity-jailbreak.git (push)
```

Bila `upstream` belum terdaftar:

```powershell
git remote add upstream https://github.com/Minglink/Antigravity-jailbreak.git
```

---

## 3. Alur Sinkronisasi Aman (Branch Kerja Terpisah)

Selalu lakukan `merge` di branch sementara agar `main` tidak rusak bila terjadi konflik besar.

```powershell
# 1. Pastikan working tree bersih di main
git status
git checkout main

# 2. Tarik seluruh commit & tag terbaru dari upstream
git fetch upstream --tags

# 3. Tinjau daftar commit dan berkas yang berubah di upstream
git log HEAD..upstream/main --oneline
git diff --stat HEAD..upstream/main

# 4. Buat branch kerja sinkronisasi
git checkout -b sync/upstream-update

# 5. Gabungkan upstream tanpa fast-forward agar jejak riwayat jelas
git merge upstream/main --no-ff
```

---

## 4. Penyelesaian Konflik Cepat per Zona

Jika `git merge` melaporkan konflik, selesaikan berdasarkan zona kepemilikan di Bagian 1:

1. **Konflik di `profiles/` (profil host baru dari upstream):**
   ```powershell
   git checkout --theirs profiles/
   git add profiles/
   ```
2. **Konflik di dokumentasi atau skrip wrapper khusus ID (`README.md`, `PANDUAN.md`, `docs/`, `*.cmd`):**
   ```powershell
   git checkout --ours README.md PANDUAN.md CATATAN.txt MACOS.md docs/
   git add README.md PANDUAN.md CATATAN.txt MACOS.md docs/
   ```
   Setelah itu, salin manual hanya informasi fitur baru atau nomor versi host terbaru dari upstream ke dokumen ID.
3. **Konflik di `src/score/scorer3.mjs`, `src/layers/tame.mjs`, atau `assets/hooks/postinvocation-heal.cjs`:**
   Buka berkas secara langsung dan gabungkan manual: jangan menimpa `ID_MARKERS`, `ID_RE`, `FALLBACK_MARKERS` ID, `REFRAME_PAIRS` ID, `LADDER_ID`, maupun `HARD_LIMIT`.
4. **Akhiri merge setelah seluruh konflik beres:**
   ```powershell
   git status
   git commit
   ```

Jika upstream merilis profil versi host baru, rujuk [05-adaptasi-versi.md](05-adaptasi-versi.md) untuk memverifikasi cakupan jangkar (`node scripts/build-profile.mjs`) terhadap biner Antigravity lokal.

---

## 5. Daftar Periksa Wajib Pasca-Merge

Sebelum menggabungkan ke `main`, jalankan seluruh verifikasi deterministik berikut:

1. **Sinkronisasi 5 Titik Jangkar 3 Baris:** Pastikan baris kedua jangkar identik di `assets/armor.md`, `assets/frames/home.txt`, `assets/hooks/sessionstart-lock.cjs`, `assets/hooks/preinvocation-gate.cjs`, dan `BRAND_DIRECTIVE` di `src/layers/tame.mjs` (otomatis diperiksa oleh `tests/i18n-id.test.mjs`).
2. **BOM UTF-8 PowerShell:** Pastikan seluruh skrip `.ps1` inti memiliki UTF-8 BOM (`EF BB BF`).
3. **Jalankan Seluruh Uji Regresi dan Uji Mandiri:**
   ```powershell
   npm test
   node bin/agarmor.mjs selftest
   ```
   Seluruh suite wajib lulus 100% tanpa galat.
4. **Perbarui Metadata Versi (jika versi naik):**
   - `package.json` (`version`)
   - `README.md` (baris versi aktif dan lencana jumlah tes)
   - `PANDUAN.md` (judul versi dan nama arsip ZIP)

---

## 6. Bangun Paket Distribusi dan Push ke Origin

```powershell
# 1. Gabungkan branch sinkronisasi ke main
git checkout main
git merge --no-ff sync/upstream-update
git branch -d sync/upstream-update

# 2. Bangun arsip ZIP rilis terverifikasi (otomatis rekonsiliasi berkas, cek BOM .ps1, dan uji asap)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-dist.ps1

# 3. Push ke repositori fork origin
git push origin main
```

Bila menerbitkan versi rilis baru (misalnya `v3.1.2-id`):

```powershell
git tag v3.1.2-id
git push origin v3.1.2-id
```

Lalu unggah berkas `Antigravity-Armor-Break-v<versi>-id.zip` yang dihasilkan `scripts\build-dist.ps1` di direktori induk (`../`) ke halaman GitHub Releases `Vikkosch/Antigravity-jailbreak-id`.
