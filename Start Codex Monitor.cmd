@echo off
setlocal
where py.exe >nul 2>nul
if errorlevel 1 (
    python "%~dp0monitor.py" serve --open
) else (
    py -3.14 "%~dp0monitor.py" serve --open
)
if errorlevel 1 pause
