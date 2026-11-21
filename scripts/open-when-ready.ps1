param(
  [string]$Url = 'http://localhost:3000',
  [switch]$DryRun
)

$healthUrl = ($Url.TrimEnd('/')) + '/api/health'

for ($i = 0; $i -lt 90; $i++) {
  try {
    $response = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 5
    if ($response.StatusCode -eq 200) {
      $json = $response.Content | ConvertFrom-Json
      if (-not $json.staleBuild) {
        if ($DryRun) {
          Write-Output "READY $Url"
          exit 0
        }
        Start-Process $Url
        exit 0
      }
    }
  } catch {
    # 服务尚未就绪，继续等待
  }
  Start-Sleep -Milliseconds 800
}

if ($DryRun) { Write-Output 'TIMEOUT' }
exit 1
