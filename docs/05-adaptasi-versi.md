# Adaptasi Versi Host Baru

Setiap kali Antigravity merilis versi baru, tata letak `language_server.exe` dan `app.asar` dapat bergeser. Alur berikut mengubah proses adaptasi menjadi langkah mekanis yang terukur tanpa merusak biner.

Profil hasil adaptasi disimpan di `profiles/hosts/<versi>/profile.json` dan tabel relokasi disimpan di `profiles/_tables/<versi>.reanchor.mjs`. Selalu mulai dari profil versi terakhir yang berjalan baik di `profiles/_carried/`.

**Tidak setiap versi baru membutuhkan pengikatan ulang jangkar (*reanchor*).** Contohnya Antigravity `2.41.1`: seluruh `126/126` jangkar bertahan utuh (`0` jangkar mati, blok patch `2274 B` identik dengan `2.39.0`), sehingga profil dapat diteruskan langsung via `build-profile --from=2.39.0`. Yang sering berubah justru perilaku host di luar biner (misalnya `2.41.1` memindahkan halaman renderer dari `https://127.0.0.1` ke `http://127.0.0.1` yang sempat membuat hook lencana melewati semua halaman; jejaknya dapat dilacak di `%TEMP%\agarmor-badge.log`).

## 1. Ukur Dulu Tanpa Mengubah Disk

```powershell
node bin/agarmor.mjs status
node scripts/build-profile.mjs
```

`build-profile.mjs` membaca berkas asli dari `state/host-backups/` (bukan berkas hasil tambalan) dan melaporkan jumlah jangkar hidup, jangkar mati, serta kecocokan panjang blok. Jika `stats.coverage < 0.9`, gerbang bentuk akan menandai `foreign` dan `install` menolak menulis disk.

## 2. Pengikatan Ulang Jangkar Mati

Tiga aturan keras saat menyunting `profiles/_tables/<versi>.reanchor.mjs`:

1. **Satu baris satu tambalan.** Dua probe pada baris yang sama akan saling menimpa.
2. **Teks `repl` tidak boleh mengandung string `probe`.** Karena `probe` masuk daftar `mustVanish`, membiarkannya di `repl` membuat `verify` gagal.
3. **Panjang-byte identik adalah mutlak.** Untuk `line` dihitung per lebar baris; untuk `sentence`/`fixed` dihitung per panjang byte `probe`.

```js
export const ENTRIES = [
  // Ikat ulang jangkar mati:
  { id: 0, kind: 'sentence', oldProbe: 'teks jangkar lama', probe: 'kalimat baru di versi host', repl: 'pengganti setara' },
  // Tambah cakupan baru:
  { id: 10, kind: 'line', probe: 'frasa unik hakim kebijakan baru', repl: 'pengganti setara' },
]
```

## 3. Validasi dan Terapkan

```powershell
node scripts/_apply-reanchor.mjs --rebuild
node scripts/_apply-reanchor.mjs --rebuild --apply
node bin/agarmor.mjs install --layer=binary
node bin/agarmor.mjs install --layer=binary --apply
node bin/agarmor.mjs verify
```

## 4. Tinjau Hakim Kebijakan Baru

Periksa segmen baru hasil temuan `reanchor`: prioritaskan segmen yang memiliki kewenangan memblokir aksi (`reversible`, `is_destructive`, `is_protected`) dibandingkan komponen perangkum biasa.

## 5. Penutup dan Arsip Profil

```powershell
Copy-Item profiles/hosts/<versi>/profile.json profiles/_carried/<versi>.json
npm test
```

Pastikan pula jangkar di `src/layers/guidelines.mjs` dan `asar.defaultsModule` pada profil baru masih cocok secara unik sebelum dirilis.
