@echo off
setlocal
if /i not "%~x1"==".blend" (
  echo Drop a Blender .blend file on this script to export visible meshes beside it.
  pause
  exit /b 1
)
set "BLENDER="
for /f "delims=" %%A in ('where blender.exe 2^>nul') do if not defined BLENDER set "BLENDER=%%A"
if not defined BLENDER for /d %%A in ("%ProgramFiles%\Blender Foundation\Blender *") do if exist "%%A\blender.exe" set "BLENDER=%%A\blender.exe"
if not defined BLENDER (
  echo Install Blender or export the scene as a GLB in Blender.
  pause
  exit /b 1
)
"%BLENDER%" --background --factory-startup --disable-autoexec "%~f1" --python-exit-code 1 --python "%~dp0tools\blender_export.py"
if errorlevel 1 (
  echo Export failed. Your original file was left untouched.
  pause
  exit /b 1
)
pause
