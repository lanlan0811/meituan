# 一键启动：后端 API（若未启动）+ 桌面端
# 用法：
#   1) 直接右键「使用 PowerShell 运行」
#   2) 或把本文件的快捷方式放进 shell:startup 目录，实现开机自启
# 注意：这是开发机形态的启动脚本（依赖仓库里的 node_modules）；
#      打包成安装包后应改为随包启动，不再依赖本脚本。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$apiUrl = 'http://127.0.0.1:8787/api/health'
$apiUp = $false
try {
  $null = Invoke-RestMethod -Uri $apiUrl -TimeoutSec 2
  $apiUp = $true
} catch {
  $apiUp = $false
}

if (-not $apiUp) {
  Write-Host '启动后端 API ...'
  Start-Process -WindowStyle Hidden `
    -FilePath 'node' `
    -ArgumentList 'server/node_modules/tsx/dist/cli.mjs', 'server/src/index.ts' `
    -WorkingDirectory $root
  Start-Sleep -Seconds 3
} else {
  Write-Host '后端 API 已在运行，跳过启动'
}

Write-Host '打开桌面端 ...'
Start-Process `
  -FilePath 'node_modules\electron\dist\electron.exe' `
  -ArgumentList '.' `
  -WorkingDirectory $root
