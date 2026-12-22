@echo off
rem İzvelum: GitHub'daki son sürümü hemen denetler ve varsa kurar.
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uygulama\scripts\izvelum.ps1" guncelle -Zorla -Bekle
