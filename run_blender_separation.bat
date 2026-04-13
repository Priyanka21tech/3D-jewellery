@echo off
echo ========================================
echo  BLENDER JHUMKA PART SEPARATOR
echo ========================================
echo.

REM Find Blender installation
set BLENDER_PATH="C:\Program Files\Blender Foundation\Blender 4.0\blender.exe"

REM Check if Blender exists
if not exist %BLENDER_PATH% (
    echo ERROR: Blender not found at %BLENDER_PATH%
    echo.
    echo Please install Blender from: https://www.blender.org/download/
    echo Or update BLENDER_PATH in this script to your Blender location
    pause
    exit /b 1
)

echo Found Blender: %BLENDER_PATH%
echo.
echo Running separation script...
echo.

REM Run Blender in background mode
%BLENDER_PATH% --background --python blender_separate_jhumka.py

echo.
echo ========================================
echo  DONE!
echo ========================================
echo.
echo Check the 'uploads_stl\separated_parts\' folder
echo.
pause
