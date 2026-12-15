# Product dev lifecycle for the campaign service on the gsvip container.
#
# Usage:
#   powershell -NoProfile -File deploy\dev.ps1 -Action all
#   powershell -NoProfile -File deploy\dev.ps1 -Action build
#   powershell -NoProfile -File deploy\dev.ps1 -Action sync
#   powershell -NoProfile -File deploy\dev.ps1 -Action start
#   powershell -NoProfile -File deploy\dev.ps1 -Action stop
#   powershell -NoProfile -File deploy\dev.ps1 -Action status
#
# The container is reached over SSH (port 1000, key D:/ssh_key/id_rsa).
[CmdletBinding()]
param(
    [ValidateSet("build", "sync", "start", "stop", "restart", "status", "all")]
    [string]$Action = "all"
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$HostName = "127.0.0.1"
$Port = 1000
$KeyFile = "D:/ssh_key/id_rsa"
$Remote = "/app/simple-server"
$SshArgs = @("-n", "-i", $KeyFile, "-p", "$Port", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$ScpArgs = @("-i", $KeyFile, "-P", "$Port", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$LogFile = "$Remote/log/campaign.out"

function Step([string]$Text) {
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Fail([string]$Text) {
    Write-Host "[DEPLOY] FAIL $Text" -ForegroundColor Red
    exit 1
}

function Invoke-Ssh([string]$Command) {
    & ssh @SshArgs "root@$HostName" $Command
    if ($LASTEXITCODE -ne 0) {
        Fail "ssh failed (exit $LASTEXITCODE): $Command"
    }
}

function Build-Overlay() {
    Step "build overlay"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "build.ps1")
    if ($LASTEXITCODE -ne 0) {
        Fail "overlay build failed"
    }
}

function Sync-Artifacts() {
    $gameLua = Join-Path $Root "build/lua/game"
    if (-not (Test-Path $gameLua)) {
        Fail "missing $gameLua; run build first"
    }
    Step "sync game lua -> $Remote/logic/lua/game"
    Invoke-Ssh "rm -rf $Remote/logic/lua/game"
    # scp mis-parses drive-letter absolute paths (F:\... becomes remote spec
    # "host F:\..." -> junk dir on the remote, exit 0). Run from the repo root
    # with colon-free relative paths instead (2026-12-14, P1.5 sync fix).
    Push-Location $Root
    try {
        & scp @ScpArgs -r "build/lua/game" "root@$HostName`:$Remote/logic/lua/"
        if ($LASTEXITCODE -ne 0) {
            Fail "scp game lua failed"
        }
        Step "sync campaign.ini and launcher"
        & scp @ScpArgs "deploy/config/campaign.ini" "root@$HostName`:$Remote/config/"
        if ($LASTEXITCODE -ne 0) {
            Fail "scp campaign.ini failed"
        }
        Step "sync content/params.json"
        & scp @ScpArgs "content/params.json" "root@$HostName`:$Remote/config/params.json"
        if ($LASTEXITCODE -ne 0) {
            Fail "scp params.json failed"
        }
        & scp @ScpArgs "deploy/launcher/campaign" "root@$HostName`:$Remote/launcher/"
        if ($LASTEXITCODE -ne 0) {
            Fail "scp launcher failed"
        }
    } finally {
        Pop-Location
    }
    Invoke-Ssh "chmod +x $Remote/launcher/campaign"
}

function Start-Campaign() {
    Step "start campaign"
    Invoke-Ssh "cd $Remote && pkill -f '[c]onfig/campaign.ini' || true"
    Start-Sleep -Milliseconds 300
    Invoke-Ssh "cd $Remote && setsid -f bash launcher/campaign > log/campaign.out 2>&1 < /dev/null; echo STARTED"
    Step "wait for CAMPAIGN_READY"
    Invoke-Ssh "cd $Remote && for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do if grep -aq 'CAMPAIGN_READY' log/campaign.out 2>/dev/null; then grep -a 'CAMPAIGN_READY' log/campaign.out | tail -1; exit 0; fi; sleep 0.5; done; tail -60 log/campaign.out; exit 1"
}

function Stop-Campaign() {
    Step "stop campaign"
    Invoke-Ssh "cd $Remote && bash shell/stop.sh campaign || true"
    Invoke-Ssh "pkill -f '[c]onfig/campaign.ini' || true"
    Invoke-Ssh "pgrep -af '[c]onfig/campaign.ini' || echo STOPPED"
}

function Show-Status() {
    Invoke-Ssh "pgrep -af '[c]onfig/campaign.ini' || echo NOT_RUNNING"
    Invoke-Ssh "tail -20 $LogFile 2>/dev/null || true"
}

switch ($Action) {
    "build" { Build-Overlay }
    "sync" { Sync-Artifacts }
    "start" { Start-Campaign }
    "stop" { Stop-Campaign }
    "restart" { Stop-Campaign; Start-Campaign }
    "status" { Show-Status }
    "all" { Build-Overlay; Sync-Artifacts; Start-Campaign }
}
