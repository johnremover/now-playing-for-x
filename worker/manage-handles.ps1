param(
  [Parameter(Mandatory = $true)][ValidateSet("list", "free")]$Action,
  [string]$Handle = "",
  [string]$AdminToken = $env:XMA_ADMIN_TOKEN,
  [string]$WorkerUrl = "https://x-music-activity.johnremover.workers.dev"
)

$ErrorActionPreference = "Stop"
if (-not $AdminToken) {
  throw "Set `$env:XMA_ADMIN_TOKEN or pass -AdminToken <token>."
}

$headers = @{ "x-admin-token" = $AdminToken }

if ($Action -eq "list") {
  $res = Invoke-RestMethod -Method Get -Uri "$WorkerUrl/api/admin/handles" -Headers $headers
  Write-Host "Total claimed handles: $($res.count)"
  $res.handles | ForEach-Object {
    [PSCustomObject]@{
      Handle    = "@" + $_.handle
      Active    = $_.active
      LastFm    = $_.lastfmUsername
      LastSeen  = [DateTimeOffset]::FromUnixTimeMilliseconds($_.updatedAt).LocalDateTime
    }
  } | Format-Table -AutoSize
} elseif ($Action -eq "free") {
  $clean = $Handle.Trim().TrimStart("@").ToLowerInvariant()
  if (-not $clean) { throw "Pass -Handle <username> when using -Action free." }
  $res = Invoke-RestMethod -Method Delete -Uri "$WorkerUrl/api/admin/handles/$clean" -Headers $headers
  Write-Host "Freed @$($res.freed)"
}
