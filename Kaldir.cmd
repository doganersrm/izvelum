@echo off
rem İzvelum: bilgisayardan kaldırır (veriler sorulmadan silinmez).
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0uygulama\scripts\izvelum.ps1" kaldir -Bekle
