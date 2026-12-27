# Installs one EduCRM device certificate for the signed-in Windows user, so Chrome and Edge can offer it.
# Run: & .\setup\install-device.ps1 desk-4-pc     Remove it: & .\setup\install-device.ps1 desk-4-pc -Remove
param([Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+$')][string]$Device, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$folder = Join-Path (Split-Path $PSScriptRoot) 'secrets\devices'
$thumb = (New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 (Join-Path $folder "$Device.crt")).Thumbprint
$place = "Cert:\CurrentUser\My\$thumb"
if ($Remove) { if (Test-Path $place) { Remove-Item $place -DeleteKey }; Write-Host "$Device is removed from this Windows user."; return }
if (-not (Test-Path $place)) {
  $word = ConvertTo-SecureString ((Get-Content (Join-Path $folder 'p12_password') -Raw).Trim()) -AsPlainText -Force
  Import-PfxCertificate -FilePath (Join-Path $folder "$Device.p12") -CertStoreLocation Cert:\CurrentUser\My -Password $word | Out-Null
}
$c = Get-Item $place
Write-Host "Installed: $($c.Subject), with its key: $($c.HasPrivateKey), valid until $($c.NotAfter.ToString('d MMM yyyy')). Close the browser fully and open it again."
