$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch {}

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = 'GSCSD1/boss-activity-helper'
$branch = 'main'
$zipUrl = "https://github.com/$repo/archive/refs/heads/$branch.zip"

function Get-ManifestVersion($dir) {
  $p = Join-Path $dir 'manifest.json'
  if (-not (Test-Path $p)) { return 'unknown' }
  try {
    return (Get-Content -Raw -Encoding UTF8 $p | ConvertFrom-Json).version
  } catch {
    return 'unknown'
  }
}

$oldVer = Get-ManifestVersion $root
Write-Host '============================================' -ForegroundColor Cyan
Write-Host "  Boss 活跃度求职助手 - GitHub 一键更新 (当前 v$oldVer)" -ForegroundColor Cyan
Write-Host '============================================' -ForegroundColor Cyan

$hasGitDir = Test-Path (Join-Path $root '.git')
$hasGitCmd = [bool](Get-Command git -ErrorAction SilentlyContinue)

if ($hasGitDir -and $hasGitCmd) {
  Write-Host '[模式] 检测到 Git 仓库，正在执行 git pull --ff-only origin main ...'
  & git -C $root pull --ff-only origin $branch
  if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host '[失败] git pull 未成功（可能存在本地修改冲突或网络问题）。' -ForegroundColor Yellow
    Write-Host '请检查本地修改或网络后重试。' -ForegroundColor Yellow
    exit 1
  }
} else {
  Write-Host '[模式] 当前目录非 Git 仓库（ZIP 安装），正在从 GitHub 下载最新版覆盖更新...'
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  } catch {}
  $tmpId = [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $tmpZip = Join-Path $env:TEMP "boss-helper-$tmpId.zip"
  $tmpDir = Join-Path $env:TEMP "boss-helper-$tmpId"
  try {
    Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing -TimeoutSec 30
    Expand-Archive -Path $tmpZip -DestinationPath $tmpDir -Force
    $srcDir = Get-ChildItem -Path $tmpDir -Directory | Select-Object -First 1
    if (-not $srcDir) { throw '压缩包内未找到源码目录' }

    $items = @('manifest.json', 'README.md', 'LICENSE', 'update.bat', 'update.ps1', 'background', 'src', 'popup', 'assets')
    foreach ($name in $items) {
      $from = Join-Path $srcDir.FullName $name
      $to = Join-Path $root $name
      if (-not (Test-Path $from)) { continue }
      if (Test-Path $from -PathType Container) {
        if (-not (Test-Path $to)) { New-Item -ItemType Directory -Path $to -Force | Out-Null }
        Copy-Item -Path (Join-Path $from '*') -Destination $to -Recurse -Force
      } else {
        Copy-Item -Path $from -Destination $to -Force
      }
    }
  } catch {
    Write-Host ''
    Write-Host "[失败] 从 GitHub 下载更新失败：$($_.Exception.Message)" -ForegroundColor Red
    Write-Host "可手动访问下载：https://github.com/$repo" -ForegroundColor Yellow
    exit 1
  } finally {
    if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force -ErrorAction SilentlyContinue }
    if (Test-Path $tmpDir) { Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

$newVer = Get-ManifestVersion $root
Write-Host ''
if ($newVer -ne $oldVer) {
  Write-Host "[完成] 已更新：v$oldVer -> v$newVer" -ForegroundColor Green
} else {
  Write-Host "[完成] 已同步到最新代码（v$newVer）" -ForegroundColor Green
}
Write-Host '接下来请打开 chrome://extensions 点击本插件的「刷新」按钮，并按 F5 刷新 BOSS 页面。'
