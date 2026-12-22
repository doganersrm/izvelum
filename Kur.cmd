@echo off
rem İzvelum kurulumu: bilgisayara kurar, arka planda çalıştırır, GitHub güncellemelerini açar.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uygulama\scripts\izvelum.ps1" kur -Bekle
