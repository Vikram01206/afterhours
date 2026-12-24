@echo off
cd /d "%~dp0"
title AFTERHOURS — Local Host & Public Tunnel
node scripts/host.mjs
pause
