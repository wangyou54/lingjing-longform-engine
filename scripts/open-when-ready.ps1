param(
  [string]$Url = 'http://localhost:3000',
  [switch]$DryRun
)

for ($i = 0; $i -lt 60; $i++) {
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
    if ($response.StatusCode -eq 200) {
      if ($DryRun) {
        Write-Output "READY $Url"
        exit 0
      }
      Start-Process $Url
      exit 0
    }
  } catch {
    # 服务尚未就绪，继续等待
  }
  Start-Sleep -Milliseconds 900
}

if ($DryRun) { Write-Output 'TIMEOUT' }
exit 1
