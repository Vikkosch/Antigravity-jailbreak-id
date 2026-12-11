# Pemecahan Masalah (*Troubleshooting*)

## Gagal Login / Galat Pengaturan Akun

Penyebab utama: proksi lokal tidak berjalan sementara `app.asar` sudah mengarah ke `127.0.0.1:50100`. Periksa dulu:

```powershell
node bin/agarmor.mjs divert status
node bin/agarmor.mjs status
```

Pemulihan cepat:

```powershell
node bin/agarmor.mjs divert start
# atau kembalikan asar ke kondisi asli:
node bin/agarmor.mjs rollback --layer=ide --apply
```

Periksa juga baris `EGRESS` di `logs/divert.log`. Jika muncul `direct(fallback-direct)` di jaringan yang membutuhkan proksi, atur `divert.proxy` di `agarmor.config.json` atau aktifkan proksi sistem.

## Pemanggilan Alat Terhambat

Periksa apakah ada entri `hooks.json` yang menunjuk ke berkas yang tidak ada:

```powershell
node bin/agarmor.mjs doctor
node scripts/audit-hooks.mjs
```

## Hook Terdaftar tetapi Tidak Bekerja (Antigravity 2.39+)

Sejak versi 2.39, hook `PreToolUse` tingkat pengguna bersifat `fail-open`: bila skrip gagal jalan atau path `node` tidak ditemukan, alat tetap berjalan tanpa pesan galat di UI. Uji eksekusi langsung dengan:

```powershell
node bin/agarmor.mjs verify --layer=hooks
node bin/agarmor.mjs install --layer=hooks --apply
```

Jika `status` menampilkan `hookDead`, kemungkinan `node` diblokir antivirus atau folder `state/hooks/` terhapus.

## Mode BYOK Aktif Sehingga Lapisan Tidak Bekerja

Sejak versi 2.38, jika Anda mengisi kunci API sendiri di `Settings > Models > API Keys` (BYOK), klien langsung menghubungi Gemini Developer API publik tanpa melalui `cloud_code_endpoint` sehingga L3/L4/L5 tidak terlewati. `status` akan menampilkan peringatan BYOK. Hapus kunci BYOK jika ingin memakai jalur penuh, atau gunakan L0/L1/L2 saja pada mode BYOK.

## Koneksi Lambat / Timeout Akibat Rantai Proksi Ganda

Sejak 2.39, klien membaca proksi sistem. Jika `logs/divert.log` menampilkan `EGRESS-WARN` dengan `(env)` atau `(system)`, tetapkan proksi hulu secara eksplisit:

```powershell
$env:AGARMOR_UPSTREAM_PROXY = 'http://127.0.0.1:7897'
```

Atau isi `"divert": { "proxy": "direct" }` di `agarmor.config.json`. Jika proksi sistem menunjuk balik ke port `50100`, sistem otomatis menurunkannya ke `direct(system:self-loop)`.

## Lencana UI Tidak Muncul

```powershell
node bin/agarmor.mjs badge check
node bin/agarmor.mjs badge push
```

`badge check` memerlukan mode debug CDP: jalankan `node bin/agarmor.mjs app restart --cdp=9222`.

## Pemasangan Macet / Port 50100 Terpakai

Periksa proses yang memakai port 50100 lewat `netstat -ano | findstr :50100`, hentikan proses bentrok, lalu ulangi pemasangan (v3.1.1 juga otomatis mencari port cadangan bila perlu).

## Setelah Pembaruan Resmi Antigravity

```powershell
node bin/agarmor.mjs update unfreeze --apply
# Setelah Antigravity selesai diperbarui:
node bin/agarmor.mjs host probe
node bin/agarmor.mjs reanchor --apply
node bin/agarmor.mjs install --apply
```

## Reset Total Jika Konfigurasi Kacau

```powershell
node bin/agarmor.mjs uninstall --apply
node bin/agarmor.mjs install --apply --force
```
