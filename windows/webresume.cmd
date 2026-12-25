@echo off
"%~dp0runtime\python.exe" -X utf8 -B "%~dp0desktop.py" %*
exit /b %errorlevel%
