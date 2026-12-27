# Saves one secret in .env without showing it on screen. Run: & .\setup\set-key.ps1 NVIDIA_API_KEY
param([Parameter(Mandatory)][ValidateSet('NVIDIA_API_KEY', 'AI_API_KEY', 'MAIL_PASSWORD')][string]$Name)
$ErrorActionPreference = 'Stop'
$file = Join-Path (Split-Path $PSScriptRoot) '.env'
$typed = Read-Host "Paste $Name here and press Enter (it stays hidden)" -AsSecureString
$value = ([Net.NetworkCredential]::new('', $typed).Password) -replace '\s', ''
if (-not $value) { Write-Host 'Nothing was pasted, so nothing changed.'; return }
if ($value -match "[`$#'`"]") { Write-Host 'That does not look like a key. Nothing changed.'; return }
if ($Name -eq 'NVIDIA_API_KEY' -and $value -notlike 'nvapi-*') { Write-Host 'An NVIDIA key starts with nvapi-. Nothing changed.'; return }
$lines = @([IO.File]::ReadAllLines($file) | Where-Object { $_ -notlike "$Name=*" }) + "$Name=$value"
[IO.File]::WriteAllLines($file, [string[]]$lines)
Write-Host "$Name is saved. Now run: docker compose up -d"
