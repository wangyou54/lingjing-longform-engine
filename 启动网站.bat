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
  echo [错误] 未检测到 Node.js。请先安装 Node.js 24.x（与 better-sqlite3 原生模块 ABI 对齐）后重试。
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 npm，请重新安装 Node.js。
  pause
  exit /b 1
)

rem 校验 Node 主版本：本项目 better-sqlite3 预编译产物按 Node 24（ABI 137）安装
for /f "tokens=1 delims=." %%v in ('node -p process.versions.node') do set "NODE_MAJOR=%%v"
if not "%NODE_MAJOR%"=="24" (
  echo [错误] 当前 Node 主版本为 %NODE_MAJOR%，本项目依赖的 better-sqlite3 原生模块需要 Node 24.x。
  echo        请安装 Node 24.x 后再启动；如已切换 Node 版本，请执行 npm rebuild better-sqlite3。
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

rem 实际加载原生模块，提前暴露 ABI 不匹配问题（避免运行时 ERR_DLOPEN_FAILED）
node -e "try{require('better-sqlite3');process.exit(0)}catch(e){console.error('[错误] better-sqlite3 加载失败：'+e.message);console.error('       请确认 Node 版本为 24.x，并执行 npm rebuild better-sqlite3');process.exit(1)}"
if errorlevel 1 (
  pause
  exit /b 1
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
