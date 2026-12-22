@echo off
chcp 65001>nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo.
  echo [!] Pemasangan tidak selesai normal (kode keluar %ERRORLEVEL%). Silakan buka issue di GitHub dengan cuplikan layar.
  pause
)
