<#
.SYNOPSIS
    Starts the LANSHARE server on Windows (Laptop 1).
.DESCRIPTION
    Checks Node.js, builds client/server if dist folders are missing, and launches
    LANSHARE bound to the configured LAN interface and port.
.PARAMETER BindHost
    IPv4 interface to bind (default: 0.0.0.0 for all interfaces, or e.g. 192.168.10.10).
.PARAMETER Port
    TCP port to listen on (default: 8080).
.PARAMETER DataDir
    Directory where lanshare.db and stored files live (default: ./data).
.PARAMETER AccessPassword
    Optional initial shared access password (only applied if protection is not yet configured).
.EXAMPLE
    .\scripts\start-server.ps1
.EXAMPLE
    .\scripts\start-server.ps1 -BindHost 192.168.10.10 -Port 8080
#>
[CmdletBinding()]
param(
    [string]$BindHost,
    [int]$Port,
    [string]$DataDir,
    [string]$AccessPassword,
    [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js is not installed or not in PATH. Install Node.js 22.13+ (LTS) first."
    exit 1
}

$nodeVer = (node -v).Trim()
Write-Host "LANSHARE Startup (Node $nodeVer)" -ForegroundColor Cyan

if (-not (Test-Path (Join-Path $Root "node_modules"))) {
    Write-Host "Dependencies not installed. Run 'npm install' while online before offline LAN deployment." -ForegroundColor Yellow
    exit 1
}

$needBuild = $Rebuild -or (-not (Test-Path (Join-Path $Root "server\dist\index.js"))) -or (-not (Test-Path (Join-Path $Root "client\dist\index.html")))
if ($needBuild) {
    Write-Host "Building frontend and backend..." -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Build failed."
        exit $LASTEXITCODE
    }
}

if ($BindHost)       { $env:LANSHARE_HOST = $BindHost }
if ($Port -gt 0)     { $env:LANSHARE_PORT = "$Port" }
if ($DataDir)        { $env:LANSHARE_DATA_DIR = $DataDir }
if ($AccessPassword) { $env:LANSHARE_ACCESS_PASSWORD = $AccessPassword }

Write-Host "Starting LANSHARE... Press Ctrl+C to stop cleanly." -ForegroundColor Green
node (Join-Path $Root "server\dist\index.js")
