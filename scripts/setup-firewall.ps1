<#
.SYNOPSIS
    Adds a Windows Defender Firewall inbound rule for LANSHARE on Laptop 1.
.DESCRIPTION
    Run this script in an elevated (Administrator) PowerShell window on the server laptop
    so Laptops 2-4 can reach LANSHARE over Ethernet.
.PARAMETER Port
    TCP port LANSHARE listens on (default: 8080).
.PARAMETER Profile
    Firewall profile(s) to allow (default: Private; use Private,Public if Windows marks the switch LAN as Public).
.EXAMPLE
    .\scripts\setup-firewall.ps1 -Port 8080
.EXAMPLE
    .\scripts\setup-firewall.ps1 -Port 8080 -Profile Private,Public
#>
[CmdletBinding()]
param(
    [int]$Port = 8080,
    [string[]]$Profile = @('Private', 'Public'),
    [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$ruleName = "LANSHARE Server (TCP $Port)"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "This script must be run as Administrator. Right-click PowerShell and choose 'Run as administrator'."
    exit 1
}

$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($Remove) {
    if ($existing) {
        Remove-NetFirewallRule -DisplayName $ruleName
        Write-Host "Removed firewall rule: $ruleName" -ForegroundColor Yellow
    } else {
        Write-Host "No firewall rule named '$ruleName' was found."
    }
    exit 0
}

if ($existing) {
    Remove-NetFirewallRule -DisplayName $ruleName
}

New-NetFirewallRule `
    -DisplayName $ruleName `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $Port `
    -Profile $Profile `
    -Description "Allows LANSHARE client laptops on the local Ethernet network to access the LANSHARE web server." | Out-Null

Write-Host "Created inbound Windows Firewall rule: $ruleName (Profiles: $($Profile -join ', '))" -ForegroundColor Green
