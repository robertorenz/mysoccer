@echo off
rem Starts the game so another computer on your network can join a two-player match.
rem Windows may ask to allow Node.js: choose Private networks. Close this window to stop.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed: https://nodejs.org & pause & exit /b 1)
node tools\serve.mjs 8123 --lan --open
pause
