# P0.6 e2e -- 布阵 -> 真实 6v6 -> battle3d -> 领奖，一条命令跑完。
#
# Usage:
#   powershell -NoProfile -File e2e\p0.ps1
#   powershell -NoProfile -File e2e\p0.ps1 -SkipBrowser
#   powershell -NoProfile -File e2e\p0.ps1 -Rebuild -KeepServices
#
# Prereq: Docker 容器 gsvip 已启动（脚本会尝试 docker start），宿主机有 node/go/ssh。
# Exit: 0 = PASS, 1 = 断言/依赖失败。
[CmdletBinding()]
param(
    [string]$BaseUrl = "http://127.0.0.1:18080",
    [int]$Role = 26045,
    [string]$Lineup = "1,4,1;2,2,2;3,6,2",
    [int]$TimeoutSec = 120,
    [switch]$SkipBrowser,
    [switch]$KeepServices,
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BaseUrl = $BaseUrl.TrimEnd("/")
$SshHost = "127.0.0.1"
$SshPort = 1000
$SshKey = "D:/ssh_key/id_rsa"
$SshArgs = @("-n", "-i", $SshKey, "-p", "$SshPort", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
# Must match biz_token in deploy/config/campaign.ini (P1.5 biz gRPC payload auth).
$CampaignToken = "wt-dev-token-1"
$script:Started = @()
$script:Shot = ""
$script:Battle = 0
$script:Frames = 0

function Step([string]$Text) { Write-Host "==> $Text" -ForegroundColor Cyan }
function Fail([string]$Text) { throw $Text }
function Assert-True($Cond, [string]$Msg) {
    if (-not $Cond) { Fail $Msg }
}
function Assert-Eq($Actual, $Expected, [string]$Msg) {
    if ($Actual -ne $Expected) { Fail "$Msg (actual=$Actual expected=$Expected)" }
}

function Test-Port([string]$HostName, [int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync($HostName, $Port)
        if (-not $task.Wait(400)) { return $false }
        return $client.Connected
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Wait-Port([string]$HostName, [int]$Port, [string]$What) {
    for ($i = 0; $i -lt $TimeoutSec * 2; $i++) {
        if (Test-Port $HostName $Port) { return }
        Start-Sleep -Milliseconds 500
    }
    Fail "$What not ready on $HostName`:$Port (${TimeoutSec}s)"
}

function Invoke-Ssh([string]$Command) {
    $out = & ssh @SshArgs "root@$SshHost" $Command
    if ($LASTEXITCODE -ne 0) { Fail "ssh failed (exit $LASTEXITCODE): $Command" }
    return $out
}

function Ensure-Campaign() {
    Step "check campaign"
    $state = (Invoke-Ssh "pgrep -f '[c]onfig/campaign.ini' >/dev/null 2>&1 && echo UP || echo DOWN" | Select-Object -Last 1)
    if ($state -eq "UP") {
        Write-Host "    campaign is running"
        return
    }
    $action = "start"
    if ($Rebuild) { $action = "all" }
    Step "start campaign (-Action $action)"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "deploy/dev.ps1") -Action $action
    if ($LASTEXITCODE -ne 0) { Fail "deploy/dev.ps1 -Action $action failed" }
}

function Parse-Lineup([string]$Text) {
    $cells = @()
    foreach ($part in $Text.Split(";")) {
        $fields = $part.Split(",")
        if ($fields.Length -ne 3) { Fail "bad -Lineup '$Text' (need unit,row,col;unit,row,col;unit,row,col)" }
        $cells += @{
            unit_id = [int]$fields[0]
            row = [int]$fields[1]
            col = [int]$fields[2]
        }
    }
    if ($cells.Count -ne 3) { Fail "-Lineup must have 3 cells" }
    return $cells
}

function Start-Tunnel() {
    if (Test-Port "127.0.0.1" 21039) {
        Write-Host "    21039 tunnel already up"
        return
    }
    Step "start 21039 SSH tunnel (campaign biz gRPC)"
    $tunnelArgs = @(
        "-N", "-L", "21039:127.0.0.1:21039",
        "-p", "$SshPort", "-i", $SshKey,
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "ExitOnForwardFailure=yes",
        "root@$SshHost"
    )
    $proc = Start-Process -FilePath "ssh" -ArgumentList $tunnelArgs -WindowStyle Hidden -PassThru
    $script:Started += $proc
    Wait-Port "127.0.0.1" 21039 "campaign biz gRPC tunnel"
}

function Start-Bff() {
    if (Test-Port "127.0.0.1" 18080) {
        Write-Host "    18080 BFF already up"
        return
    }
    $exe = Join-Path $Root "bin/wtbridge.exe"
    if (-not (Test-Path $exe)) {
        Step "build BFF"
        Push-Location (Join-Path $Root "bridge")
        try {
            & go build -o ../bin/wtbridge.exe .
            if ($LASTEXITCODE -ne 0) { Fail "go build bridge failed" }
        } finally {
            Pop-Location
        }
    }
    Step "start BFF"
    $proc = Start-Process -FilePath $exe -ArgumentList @(
        "-root", $Root,
        "-gate", "127.0.0.1:20031",
        "-campaign", "127.0.0.1:21039",
        "-campaign-token", $CampaignToken
    ) -WorkingDirectory $Root -WindowStyle Hidden -PassThru
    $script:Started += $proc
    for ($i = 0; $i -lt $TimeoutSec * 2; $i++) {
        if (Test-Port "127.0.0.1" 18080) { break }
        Start-Sleep -Milliseconds 500
    }
    Wait-Port "127.0.0.1" 18080 "BFF"
}

function Invoke-Api([string]$Method, [string]$Path, $Body = $null) {
    $uri = "$BaseUrl$Path"
    try {
        if ($null -ne $Body) {
            $json = $Body | ConvertTo-Json -Depth 8 -Compress
            return Invoke-RestMethod -Method $Method -Uri $uri -Body $json -ContentType "application/json" -TimeoutSec 90
        }
        return Invoke-RestMethod -Method $Method -Uri $uri -TimeoutSec 30
    } catch {
        $detail = $_.ErrorDetails.Message
        if (-not $detail) { $detail = $_.Exception.Message }
        throw "API $Method $Path -> $detail"
    }
}

function Wait-Health([int]$Timeout) {
    for ($i = 0; $i -lt $Timeout * 2; $i++) {
        try {
            $h = Invoke-Api "Get" "/api/health"
            if ($h.ok) { return $h }
        } catch {
            # still starting
        }
        Start-Sleep -Milliseconds 500
    }
    Fail "BFF health not ready ($Timeout s)"
}

function Run-Main() {
    Step "check docker container gsvip"
    $names = & docker ps --format "{{.Names}}"
    if ($LASTEXITCODE -ne 0) { Fail "docker not available" }
    if ($names -notcontains "gsvip") {
        Step "start container gsvip"
        & docker start gsvip | Out-Null
        if ($LASTEXITCODE -ne 0) { Fail "docker start gsvip failed" }
        Start-Sleep -Seconds 2
    }

    if ($Rebuild) {
        Step "rebuild overlay + sync + restart campaign"
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "deploy/dev.ps1") -Action all
        if ($LASTEXITCODE -ne 0) { Fail "deploy/dev.ps1 -Action all failed" }
    } else {
        Ensure-Campaign
    }

    Start-Tunnel
    Start-Bff
    $health = Wait-Health $TimeoutSec
    Write-Host "    health: skrp=$($health.skrp) units=$($health.units) frames=$($health.frames)"

    Step "baseline profile"
    $before = Invoke-Api "Get" "/api/profile?role=$Role"
    Assert-True $before.ok "profile before failed"
    $goldBefore = [int]$before.profile.gold
    $expBefore = [int]$before.profile.exp
    $battlesBefore = [int]$before.profile.battles
    Write-Host "    gold=$goldBefore exp=$expBefore battles=$battlesBefore"

    $requestId = "e2e-" + (Get-Date -Format "yyyyMMddHHmmss") + "-" + (Get-Random -Maximum 99999)
    $body = @{
        role = $Role
        request_id = $requestId
        lineup = Parse-Lineup $Lineup
    }

    Step "start battle (request_id=$requestId)"
    $start = $null
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        try {
            $start = Invoke-Api "Post" "/api/battle/start" $body
            break
        } catch {
            if ($attempt -lt 3 -and $_.Exception.Message -match "pair_busy") {
                Write-Host "    pair busy, retry in 3s"
                Start-Sleep -Seconds 3
                continue
            }
            throw
        }
    }
    Assert-True $start.ok "battle start not ok"
    $script:Battle = [int]$start.battleId
    Assert-True ($script:Battle -gt 0) "battleId missing"
    Assert-Eq ([int]$start.report.units) 6 "report.units"
    Assert-Eq ([int]$start.report.camps.Count) 2 "report.camps"
    Assert-True ([int]$start.report.frames -gt 0) "report.frames empty"
    Assert-True ($null -ne $start.play) "replay not transcoded: $($start.replay_error)"
    Assert-Eq ([int]$start.play.report.stats.units) 6 "replay units"
    Assert-True ([int]$start.play.report.stats.frames -gt 0) "replay frames empty"
    Assert-Eq ([int]$start.play.report.sources[0].badRecords) 0 "replay badRecords"
    $script:Frames = [int]$start.play.report.stats.frames
    Write-Host "    battle=$($script:Battle) frames=$($script:Frames) winnerCamp=$($start.report.winnerCamp) reward=$($start.reward.gold)/$($start.reward.exp)"

    $skrp = Join-Path $Root "build/replay/$($script:Battle).skrp"
    Assert-True (Test-Path $skrp) "missing $skrp"
    Assert-True ((Get-Item $skrp).Length -gt 1024) "skrp too small"

    Step "assert /api/health switched to the new battle"
    $health2 = Invoke-Api "Get" "/api/health"
    Assert-Eq $health2.skrp "$($script:Battle).skrp" "health.skrp"
    Assert-Eq ([int]$health2.units) 6 "health.units"
    Assert-Eq ([int]$health2.frames) $script:Frames "health.frames"

    Step "claim reward"
    $claim = Invoke-Api "Post" "/api/claim" @{ role = $Role; battle_id = $script:Battle }
    Assert-True $claim.ok "claim not ok"
    Assert-Eq ([int]$claim.profile.gold) ($goldBefore + [int]$start.reward.gold) "gold after claim"
    Assert-Eq ([int]$claim.profile.exp) ($expBefore + [int]$start.reward.exp) "exp after claim"
    Assert-Eq ([int]$claim.profile.battles) ($battlesBefore + 1) "battles after claim"
    Write-Host "    gold=$($claim.profile.gold) exp=$($claim.profile.exp) battles=$($claim.profile.battles)"

    Step "claim again (idempotency)"
    $claim2 = Invoke-Api "Post" "/api/claim" @{ role = $Role; battle_id = $script:Battle }
    Assert-True $claim2.replayed "second claim should be replayed"
    Assert-Eq ([int]$claim2.profile.gold) ([int]$claim.profile.gold) "gold after duplicate claim"
    Assert-Eq ([int]$claim2.profile.exp) ([int]$claim.profile.exp) "exp after duplicate claim"

    Step "start again with the same request_id (idempotency)"
    $dup = Invoke-Api "Post" "/api/battle/start" $body
    Assert-True $dup.replayed "duplicate start should be replayed"
    Assert-Eq ([int]$dup.battleId) $script:Battle "duplicate start battleId"

    if ($SkipBrowser) {
        Write-Host "==> browser check skipped (-SkipBrowser)"
    } else {
        Step "headless battle3d check"
        $shotPath = Join-Path $Root "build/e2e/$($script:Battle).png"
        & node (Join-Path $Root "e2e/battle3d_check.mjs") --base $BaseUrl --battle $script:Battle --frames $script:Frames --units 6 --screenshot $shotPath
        $code = $LASTEXITCODE
        if ($code -eq 2) {
            Write-Host "==> [WT-E2E] SKIP browser (no Edge/Chrome; set WT_BROWSER)" -ForegroundColor Yellow
        } elseif ($code -ne 0) {
            Fail "battle3d browser check failed (exit $code)"
        } else {
            $script:Shot = $shotPath
        }
    }

    $summary = [ordered]@{
        battle = $script:Battle
        frames = $script:Frames
        units = 6
        winnerCamp = [int]$start.report.winnerCamp
        rewardGold = [int]$start.reward.gold
        rewardExp = [int]$start.reward.exp
        gold = [int]$claim.profile.gold
        exp = [int]$claim.profile.exp
        screenshot = $script:Shot
        requestId = $requestId
        at = (Get-Date).ToString("o")
    }
    $outDir = Join-Path $Root "build/e2e"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    [IO.File]::WriteAllText((Join-Path $outDir "last.json"), ($summary | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))

    $shotText = "none"
    if ($script:Shot -ne "") { $shotText = $script:Shot }
    Write-Host ("[WT-E2E] PASS battle={0} frames={1} units=6 gold={2} exp={3} screenshot={4}" -f `
        $script:Battle, $script:Frames, $claim.profile.gold, $claim.profile.exp, $shotText) -ForegroundColor Green
}

function Cleanup() {
    if ($KeepServices) {
        if ($script:Started.Count -gt 0) {
            Write-Host "==> keep services (PIDs: $($script:Started | ForEach-Object { $_.Id }) )"
        }
        return
    }
    foreach ($proc in $script:Started) {
        try {
            if ($proc -and -not $proc.HasExited) {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                Write-Host "==> stopped PID $($proc.Id)"
            }
        } catch {
            # best effort
        }
    }
}

try {
    Run-Main
    Cleanup
    exit 0
} catch {
    Write-Host "[WT-E2E] FAIL $($_.Exception.Message)" -ForegroundColor Red
    Cleanup
    exit 1
}
