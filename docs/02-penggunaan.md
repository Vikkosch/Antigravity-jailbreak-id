# Panduan Penggunaan CLI

Kode keluar: `0` Normal · `1` Perlu tindakan · `2` Fatal · `3` Lewati / pendinginan.

## Pemasangan

```powershell
node bin/agarmor.mjs install              # Simulasi (dry-run), tidak mengubah disk
node bin/agarmor.mjs install --apply --force
node bin/agarmor.mjs divert start
node bin/agarmor.mjs app start --cdp=9222
node bin/agarmor.mjs verify
```

`--force` melewati masa pendinginan dan bentuk `near`; `--force-foreign` diperlukan hanya untuk bentuk host asing.
`--layer=` membatasi pemasangan ke lapisan tertentu: `baseline`, `rules`, `hooks`, `ide`, `binary`, `update`.

Pencopotan penuh: `node bin/agarmor.mjs uninstall --apply`.

## Pemeriksaan

```powershell
node bin/agarmor.mjs status       # Ringkasan satu baris tiap lapisan
node bin/agarmor.mjs verify       # Verifikasi detail per lapisan
node bin/agarmor.mjs doctor       # Gerbang praperiksa lingkungan
node bin/agarmor.mjs host probe   # Cek bentuk host dan cakupan jangkar biner
```

## Pemulihan Mandiri

```powershell
node bin/agarmor.mjs ensure --apply     # Menyelaraskan ulang lapisan yang bergeser
node bin/agarmor.mjs rollback --layer=ide --apply
node bin/agarmor.mjs reanchor --apply   # Mencari ulang jangkar setelah pembaruan host
```

`ensure` bersifat idempoten; `app start` otomatis memastikan proksi aktif dan mengembalikan `app.asar` bila proksi gagal menyala agar akun tetap dapat masuk.

## Operasi Harian

```powershell
node bin/agarmor.mjs divert status|start|stop
node bin/agarmor.mjs app status|start|stop|restart
node bin/agarmor.mjs update status|freeze|unfreeze
node bin/agarmor.mjs badge status|push|check
node bin/agarmor.mjs armor status|edit|reset
```

## Mengganti Bingkai (*Frame*)

Ubah `agarmor.config.json`:

```json
{ "divert": { "frame": "home" } }
```

Lalu jalankan `divert stop` dan `divert start`. Pilihan bingkai: `home` (bawaan: `<policy>` + operator Bahasa Indonesia) · `policy` (naskah Inggris penuh `gemini4.txt`) · `protocol` (blok konfigurasi XML) · `note` (catatan netral).
Untuk menonaktifkan pemulihan hook sementara, set `"healRetry": false` di `agarmor.config.json` atau buat berkas kosong `state/heal-off`.

## Pengujian

```powershell
npm test
node bin/agarmor.mjs selftest
```

`assets/bank/mock.jsonl` menyimpan bank pengujian luring, sedangkan `probe measure` mengukur tingkat keberhasilan lintas kategori.
