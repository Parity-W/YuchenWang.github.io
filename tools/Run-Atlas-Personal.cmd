@echo off
rem SPDX-License-Identifier: MIT
setlocal
cd /d "%~dp0.."
set "PYTHONPATH="
set "PYTHONUTF8=1"
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -B tools\atlas_personal.py
) else (
    python -B tools\atlas_personal.py
)
if errorlevel 1 (
    echo Check that Python 3.9 or newer is installed. See tools\Atlas-Connector.md for setup.
    pause
)
