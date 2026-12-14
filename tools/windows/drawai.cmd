@echo off
setlocal
set "NODE_PATH="
set "NODE_OPTIONS="
set "ELECTRON_RUN_AS_NODE="
"%~dp0app\runtime\node.exe" "%~dp0app\lib\studio\cli.js" %*
exit /b %errorlevel%
