param(
  [string]$State = "thinking",
  [string]$Source = "powershell",
  [string]$SessionId = "default",
  [string]$Title = "",
  [string]$Message = "",
  [switch]$Bubble
)

$homeDir = if ($env:MOUMOU_DESK_HOME) { $env:MOUMOU_DESK_HOME } else { Join-Path $HOME ".moumou-desk" }
$runtimePath = Join-Path $homeDir "runtime.json"
if (-not (Test-Path $runtimePath)) {
  Write-Error "未找到 $runtimePath，请确认哞哞桌宠已启动。"
  exit 1
}

$runtime = Get-Content -Raw $runtimePath | ConvertFrom-Json
if ($runtime.app -ne "moumou-on-desk") {
  Write-Error "runtime.json 标识不匹配"
  exit 1
}

if ($Bubble) {
  $body = @{
    title = if ($Title) { $Title } else { "哞哞提醒" }
    text  = if ($Message) { $Message } else { "来自 PowerShell 的消息～" }
    tone  = "brand"
    sound = "notify"
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -ContentType "application/json; charset=utf-8" `
    -Uri "http://127.0.0.1:$($runtime.port)/bubble" -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
} else {
  $body = @{
    source    = $Source
    sessionId = $SessionId
    state     = $State
    title     = $Title
    message   = $Message
  } | ConvertTo-Json -Compress
  Invoke-RestMethod -Method Post -ContentType "application/json; charset=utf-8" `
    -Uri "http://127.0.0.1:$($runtime.port)/state" -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
}
