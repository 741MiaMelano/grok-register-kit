param(
  [Parameter(Mandatory=$true)][string]$BaseUrl,
  [Parameter(Mandatory=$true)][string]$AdminPassword,
  [string]$Domain = "example.com"
)

$headers = @{ "x-admin-auth" = $AdminPassword; "content-type" = "application/json" }
$body = @{ name = "test$([int][double]::Parse((Get-Date -UFormat %s)))"; domain = $Domain; enablePrefix = $false } | ConvertTo-Json
$created = Invoke-RestMethod -Method Post -Uri "$BaseUrl/admin/new_address" -Headers $headers -Body $body
$mailHeaders = @{ Authorization = "Bearer $($created.jwt)" }
$mails = Invoke-RestMethod -Method Get -Uri "$BaseUrl/api/mails?limit=20&offset=0" -Headers $mailHeaders
[pscustomobject]@{
  address = $created.address
  tokenLength = "$($created.jwt)".Length
  mailCount = @($mails.results).Count
}
