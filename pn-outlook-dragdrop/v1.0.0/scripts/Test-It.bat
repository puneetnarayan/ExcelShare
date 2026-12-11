@echo off
rem Runs the real Explorer-drop checks. Do not touch the mouse until it finishes.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0run-e2e.ps1"
pause
