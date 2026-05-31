param(
  [Parameter(Mandatory=$true)][string]$CloudflareApiToken,
  [Parameter(Mandatory=$true)][string]$AdminPassword,
  [string]$SitePassword = "",
  [string]$MailDomain = "example.com"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  $env:CLOUDFLARE_API_TOKEN = $CloudflareApiToken
  npm install

  $kvOutput = npx wrangler kv namespace create MAIL_STORE 2>&1 | Out-String
  $kvId = [regex]::Match($kvOutput, 'id\s*=\s*"([^"]+)"').Groups[1].Value
  if (-not $kvId) {
    $kvId = [regex]::Match($kvOutput, '"id"\s*:\s*"([^"]+)"').Groups[1].Value
  }
  if (-not $kvId) {
    throw "Could not parse KV namespace id from wrangler output: $kvOutput"
  }

  $toml = Get-Content -Raw wrangler.example.toml
  $toml = $toml.Replace('replace-with-kv-namespace-id', $kvId)
  $toml = $toml.Replace('MAIL_DOMAIN = "example.com"', "MAIL_DOMAIN = `"$MailDomain`"")
  Set-Content -Encoding UTF8 wrangler.toml $toml

  $AdminPassword | npx wrangler secret put ADMIN_PASSWORD
  if ($SitePassword) {
    $SitePassword | npx wrangler secret put SITE_PASSWORD
  }

  npx wrangler deploy
}
finally {
  Pop-Location
}
