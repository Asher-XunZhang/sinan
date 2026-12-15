@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title 安装司南 - Sinan
pushd "%~dp0" || goto incomplete
if not exist "tools\install-windows.mjs" goto incomplete
if not exist "plugins\codex-council\lib\cli.mjs" goto incomplete
echo 正在查找 Node.js 24 或更高版本...
set "SINAN_NODE="
for %%N in (node.exe) do set "SINAN_NODE=%%~$PATH:N"
call :checkNode
if defined SINAN_NODE goto install
for %%N in ("%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" "%ProgramFiles%\nodejs\node.exe" "%LOCALAPPDATA%\Programs\nodejs\node.exe") do (
    set "SINAN_NODE=%%~fN"
    call :checkNode
    if defined SINAN_NODE goto install
)
for /f "usebackq delims=" %%N in (`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime* | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' }" 2^>nul`) do (
    set "SINAN_NODE=%%N"
    call :checkNode
    if defined SINAN_NODE goto install
)
echo 未找到可用的 Node.js。请从 https://nodejs.org/ 安装 24 或更高版本，再双击本文件。
goto failed

:checkNode
if not defined SINAN_NODE exit /b 0
if not exist "%SINAN_NODE%" goto skip
"%SINAN_NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 exit /b 0
:skip
set "SINAN_NODE="
exit /b 0

:install
"%SINAN_NODE%" "tools\install-windows.mjs"
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo.
echo 按任意键关闭此窗口。
pause >nul
exit /b 1

:incomplete
echo 安装文件不完整。请先解压整个 ZIP，再双击解压目录里的 Install-Sinan.cmd。
pause
exit /b 1
