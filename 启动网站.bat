@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 灵境·长文引擎 - 一键启动

echo ==========================================
echo    灵境·长文引擎  本地一键启动
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js。请先安装 Node.js 20 或更高版本后重试。
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 npm，请重新安装 Node.js。
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo [1/2] 首次运行，正在安装依赖，请稍候...
  call npm install
  if errorlevel 1 (
    echo [错误] 依赖安装失败。请检查网络后重试，或手动执行 npm install。
    pause
    exit /b 1
  )
)

if not exist "data\" mkdir "data" >nul 2>nul

if exist ".next\BUILD_ID" (
  set "MODE=start"
) else (
  set "MODE=dev"
)

if "%LJ_LAUNCHER_DRY%"=="1" (
  echo [DRY RUN] 启动模式：%MODE%
  exit /b 0
)

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:3000' -UseBasicParsing -TimeoutSec 3; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if not errorlevel 1 (
  echo 网站已经在运行，正在打开浏览器...
  start "" "http://localhost:3000"
  exit /b 0
)

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\open-when-ready.ps1"

if "%MODE%"=="start" (
  echo 正在以生产模式启动，地址：http://localhost:3000
  echo 关闭此窗口即可停止网站。
  echo.
  call npm run start
) else (
  echo 未找到生产构建，正在以开发模式启动。
  echo 首次打开页面需要几秒编译，请稍候。
  echo 关闭此窗口即可停止网站。
  echo.
  call npm run dev
)

echo.
echo 网站已停止。
pause
