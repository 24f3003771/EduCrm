# Runs setup/live-pc.ps1 against the pretend server. Uses its own certificate store and removes it.
param([string]$Key)
$ErrorActionPreference = 'Stop'; $s = 'Cert:\CurrentUser\EduCRMTest'; $live = "$PSScriptRoot\..\..\setup\live-pc.ps1"; $script:bad = 0; $hosts = "$env:TEMP\educrm-test-hosts"; Remove-Item $hosts -ErrorAction SilentlyContinue
icacls $Key /inheritance:r /grant:r "${env:USERNAME}:F" | Out-Null
function Test-Is($what, $ok) { if ($ok) { "ok   $what" } else { "FAIL $what"; $script:bad = 1 } }
$common = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $live, '-Server', '127.0.0.1', '-Port', '20022', '-Key', $Key, '-Store', $s, '-SkipUpdate', '-KnownHosts', $hosts, '-Yes')
$before = @(Get-ChildItem Cert:\CurrentUser\My | ForEach-Object Thumbprint) -join ','
$x = New-Object System.Security.Cryptography.X509Certificates.X509Store 'EduCRMTest', 'CurrentUser'; $x.Open('ReadWrite'); $x.Close() # makes the store
try {
  powershell -NoProfile -ExecutionPolicy Bypass -File $live -Back -Store $s | Out-Null; $mine = @(Get-ChildItem $s | ForEach-Object Thumbprint); Test-Is 'the localhost certificates are in' ($mine.Count -eq 2)
  $o = powershell @common | Out-String; $now = @(Get-ChildItem $s); Test-Is 'the live certificates replace them' ($now.Count -eq 3 -and -not ($now | Where-Object { $_.Thumbprint -in $mine -or -not $_.HasPrivateKey })); Test-Is 'the new office address is offered and saved' ($o -match 'may not be one of')
  $o = powershell @common -Demo | Out-String; Test-Is 'the address is asked only once' ($o -match 'is an office address'); Test-Is 'sample students are filled in' ($o -match 'Sample students are in'); Test-Is 'a second run leaves one set' (@(Get-ChildItem $s).Count -eq 3)
  powershell -NoProfile -ExecutionPolicy Bypass -File $live -Back -Store $s | Out-Null; Test-Is 'going back restores the localhost ones' ((@(Get-ChildItem $s | ForEach-Object Thumbprint | Sort-Object) -join ',') -eq (($mine | Sort-Object) -join ','))
  if ($script:bad) { $o }
} finally { Remove-Item $hosts -ErrorAction SilentlyContinue; foreach ($c in @(Get-ChildItem $s)) { Remove-Item "$s\$($c.Thumbprint)" -DeleteKey }; Remove-Item HKCU:\Software\Microsoft\SystemCertificates\EduCRMTest -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item "$HOME\.educrm-live-EduCRMTest.txt" -ErrorAction SilentlyContinue }
Test-Is 'the PC''s own certificates were not touched' ((@(Get-ChildItem Cert:\CurrentUser\My | ForEach-Object Thumbprint) -join ',') -eq $before)
exit $script:bad
