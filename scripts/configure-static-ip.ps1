<#
.SYNOPSIS
    Configures a static IPv4 address on an Ethernet adapter for an offline LAN switch, or restores DHCP.
.DESCRIPTION
    Run as Administrator on each laptop when using an unmanaged Ethernet switch without a DHCP router.
    Example addresses:
      Laptop 1 (Server): 192.168.10.10 /24
      Laptop 2 (Client): 192.168.10.11 /24
      Laptop 3 (Client): 192.168.10.12 /24
      Laptop 4 (Client): 192.168.10.13 /24
.EXAMPLE
    .\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -IPAddress 192.168.10.10 -PrefixLength 24
.EXAMPLE
    .\scripts\configure-static-ip.ps1 -InterfaceAlias "Ethernet" -ResetToDHCP
#>
[CmdletBinding()]
param(
    [string]$InterfaceAlias = 'Ethernet',
    [string]$IPAddress,
    [int]$PrefixLength = 24,
    [switch]$ResetToDHCP
)

$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Error "Run this script in an Administrator PowerShell window."
    exit 1
}

$adapter = Get-NetAdapter -Name $InterfaceAlias -ErrorAction SilentlyContinue
if (-not $adapter) {
    Write-Host "Adapter '$InterfaceAlias' not found. Available adapters:" -ForegroundColor Yellow
    Get-NetAdapter | Format-Table Name, InterfaceDescription, Status, LinkSpeed -AutoSize
    exit 1
}

if ($ResetToDHCP) {
    Get-NetIPAddress -InterfaceAlias $InterfaceAlias -AddressFamily IPv4 -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
    Set-NetIPInterface -InterfaceAlias $InterfaceAlias -Dhcp Enabled
    Set-DnsClientServerAddress -InterfaceAlias $InterfaceAlias -ResetServerAddresses
    Write-Host "Restored '$InterfaceAlias' to automatic IP (DHCP)." -ForegroundColor Green
    exit 0
}

if (-not $IPAddress) {
    Write-Error "Provide -IPAddress (for example: 192.168.10.10) or use -ResetToDHCP."
    exit 1
}

Get-NetIPAddress -InterfaceAlias $InterfaceAlias -AddressFamily IPv4 -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
New-NetIPAddress -InterfaceAlias $InterfaceAlias -IPAddress $IPAddress -PrefixLength $PrefixLength | Out-Null

# Mark the network profile Private when possible so Windows Firewall trusts the LAN.
try {
    Set-NetConnectionProfile -InterfaceAlias $InterfaceAlias -NetworkCategory Private -ErrorAction Stop
    Write-Host "Set network profile on '$InterfaceAlias' to Private." -ForegroundColor Cyan
} catch {
    Write-Host "Note: Could not automatically set network profile to Private ($($_.Exception.Message))." -ForegroundColor Yellow
}

Write-Host "Configured '$InterfaceAlias' with IPv4 $IPAddress/$PrefixLength." -ForegroundColor Green
Get-NetIPAddress -InterfaceAlias $InterfaceAlias -AddressFamily IPv4 | Select-Object InterfaceAlias, IPAddress, PrefixLength
