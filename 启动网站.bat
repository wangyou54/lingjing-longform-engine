@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 灵境·长文引擎 - 一键启动
set "NEXT_TELEMETRY_DISABLED=1"
if "%PORT%"=="" set "PORT=3000"
set "APP_URL=http://localhost:%PORT%"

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

rem ---- 启动模式：生产构建是否可用且未过期 ----
rem 只读 .next/BUILD_ID 的 next start 会一直显示旧界面；源码比构建新时自动改用开发模式。
set "MODE=dev"
if exist ".next\BUILD_ID" (
  for /f "delims=" %%m in ('node scripts\launcher-mode.mjs') do set "MODE=%%m"
) else (
  echo [提示] 未找到生产构建，本次使用开发模式启动（首次打开页面需要几秒编译）。
)
if /i "%MODE%"=="dev" (
  echo [提示] 开发模式会实时反映最新代码；如需生产模式，请先关闭本窗口执行 npm run build。
)

if "%LJ_LAUNCHER_DRY%"=="1" (
  echo [DRY RUN] 启动模式：%MODE%（%APP_URL%）
  exit /b 0
)

rem ---- 检查端口上是否已有服务，并校验其构建/模式是否最新 ----
set "HEALTH_STATE=DOWN"
for /f "delims=" %%s in ('node scripts\check-running.mjs %MODE% %PORT%') do set "HEALTH_STATE=%%s"

if /i "%HEALTH_STATE%"=="OK" (
  echo 网站已经在运行且为最新版本，正在打开浏览器...
  start "" "%APP_URL%"
  exit /b 0
)

if /i "%HEALTH_STATE%"=="RESTART_NEEDED" (
  echo [提示] 端口 %PORT% 存在旧版本或不同模式的残留进程，正在先停止旧进程...
  node scripts\restart.mjs --stop %PORT%
  if errorlevel 1 (
    echo [错误] 无法自动停止端口 %PORT% 的旧进程，请手动关闭旧控制台窗口后重试。
    pause
    exit /b 1
  )
)

echo 启动模式：%MODE%（地址 %APP_URL%）
echo 关闭此窗口即可停止网站。
echo.

start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\open-when-ready.ps1" -Url "%APP_URL%"

if /i "%MODE%"=="start" (
  call npm run start -- -p %PORT%
) else (
  call npm run dev -- -p %PORT%
)

echo.
echo 网站已停止。
pause
