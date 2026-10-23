@echo off
rem Starts Git Octa from this checkout on Windows (bin/git-octa on macOS and
rem Linux); launch.js rebuilds the interface if needed and opens the arguments:
rem git-octa . , git-octa C:\path\to\repo, or a git-octa:// link in quotes.
setlocal
set "NODE=%GITOCTA_NODE%"
if not defined NODE set "NODE=node"
"%NODE%" "%~dp0launch.js" %*
exit /b %ERRORLEVEL%
