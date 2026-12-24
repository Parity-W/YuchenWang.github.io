@echo off
rem SPDX-License-Identifier: MIT
setlocal
pushd "%~dp0" || exit /b 1
if exist "atlas_personal.py" cd ..
set "PYTHONPATH="
set "PYTHONUTF8=1"
if not exist "tools\atlas_personal.py" goto incomplete
if not exist "tools\atlas_laps.py" goto incomplete
if not exist "tools\garmin_sync.py" goto incomplete
if not exist "tools\garmin_geo.py" goto incomplete
if not exist "tools\city_grid.json" goto incomplete
if not exist "run\index.html" goto incomplete
if exist "runtime\python.exe" (
    "runtime\python.exe" -B tools\atlas_personal.py
    goto finished
)
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -B tools\atlas_personal.py
    goto finished
)
py -3 -B -c "import sys; sys.exit(sys.version_info < (3,9))" >nul 2>&1
if not errorlevel 1 (
    py -3 -B tools\atlas_personal.py
    goto finished
)
python -B -c "import sys; sys.exit(sys.version_info < (3,9))" >nul 2>&1
if errorlevel 1 (
    echo Use the complete Run Atlas Windows package or install Python 3.9 or newer.
    goto failed
)
python -B tools\atlas_personal.py
:finished
if errorlevel 1 goto failed
popd
exit /b 0
:incomplete
echo Extract the complete Run Atlas package before starting. Keep the folders beside the launcher.
:failed
pause
popd
exit /b 1
