@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   Boss 活跃度求职助手 - GitHub 一键同步更新
echo ============================================
where git >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Git，请改用浏览器下载新版 ZIP 覆盖解压。
  pause
  exit /b 1
)
echo 正在从 origin/main 拉取最新代码...
git pull --ff-only origin main
if errorlevel 1 (
  echo.
  echo [提示] 拉取失败（可能存在本地修改冲突或网络问题）。
  echo 如需强制同步远程最新版，可先备份修改后手动处理。
  pause
  exit /b 1
)
echo.
echo [完成] 已同步到最新代码！
echo 接下来请打开 chrome://extensions 点击本插件的「刷新」按钮，并按 F5 刷新 BOSS 页面。
echo.
pause
