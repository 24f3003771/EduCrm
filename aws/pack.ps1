# Packs the code for AWS into one file, without passwords, settings, backups or students. Run: & .\aws\pack.ps1
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
  $file = 'educrm-release.tgz'
  & "$env:SystemRoot\System32\tar.exe" -czf $file --exclude=web/dist aws setup server web Dockerfile .dockerignore docker-compose.yml Caddyfile package.json package-lock.json tsconfig.json
  if ($LASTEXITCODE) { throw 'Packing failed.' }
  $names = & "$env:SystemRoot\System32\tar.exe" -tzf $file
  if ($names -match '(^|/)(\.env|secrets|backups|anchors)(/|$)|\.(p12|key|pem)$') { Remove-Item $file; throw 'A private file got in, so the pack was deleted.' }
  Write-Host "Ready: $file, $([math]::Round((Get-Item $file).Length / 1MB, 1)) MB. Next: docs/AWS.md (CloudShell) or docs/LIGHTSAIL.md."
} finally { Pop-Location }
