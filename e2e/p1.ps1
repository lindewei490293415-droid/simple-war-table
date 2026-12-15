# P1.4 e2e -- worldsim 权威世界 -> 战争桌 -> 行军 -> 6v6 -> 领奖，一条命令跑完。
#
# Usage:
#   powershell -NoProfile -File e2e\p1.ps1
#   powershell -NoProfile -File e2e\p1.ps1 -SkipBrowser      # 只跑 API 回路
#   powershell -NoProfile -File e2e\p1.ps1 -Rebuild          # 先重编 overlay + 二进制并重启
#   powershell -NoProfile -File e2e\p1.ps1 -Reset            # 先把 worldsim 状态清回 p1.initial.json
#   powershell -NoProfile -File e2e\p1.ps1 -KeepServices     # 保留本脚本起的隧道/BFF
#
# Prereq: Docker 容器 gsvip（脚本会尝试 docker start）；宿主机有 node/go/ssh。
# 默认用 campaign 的 ARMY_RESET 清掉军团/据点记账（不重启 worldsim），所以可以反复跑。
# Exit: 0 = PASS, 1 = 断言/依赖失败。
[CmdletBinding()]
param(
    [string]$BaseUrl = "http://127.0.0.1:18080",
    [int]$Role = 26045,
    [ValidateRange(1, 3)][int]$Stage = 1,
    [int]$StageX = 2600,
    [int]$StageY = 2000,
    [string]$Lineup = "1,0,2;2,4,2;3,8,2",
    [int]$TimeoutSec = 120,
    [switch]$SkipBrowser,
    [switch]$KeepServices,
    [switch]$Rebuild,
    [switch]$Reset
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$BaseUrl = $BaseUrl.TrimEnd("/")
$SshHost = "127.0.0.1"
$SshPort = 1000
$SshKey = "D:/ssh_key/id_rsa"
$SshArgs = @("-n", "-i", $SshKey, "-p", "$SshPort", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$ScpArgs = @("-i", $SshKey, "-P", "$SshPort", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$Remote = "/app/simple-server"
# Must match biz_token in deploy/config/campaign.ini (P1.5 biz gRPC payload auth).
$CampaignToken = "wt-dev-token-1"
$script:Started = @()
$script:Mode = "browser"
$script:Api = $null
$script:HotReload = $null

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

function Remote-Up([string]$Pattern) {
    $out = Invoke-Ssh "pgrep -f '$Pattern' >/dev/null 2>&1 && echo UP || echo DOWN"
    return (("" + ($out | Select-Object -Last 1)).Trim() -eq "UP")
}

function Invoke-P1Deploy([string]$Action) {
    $cli = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (Join-Path $Root "deploy/p1.ps1"), "-Action", $Action)
    if ($Reset -and $Action -eq "sync") { $cli += "-Reset" }
    & powershell @cli
    if ($LASTEXITCODE -ne 0) { Fail "deploy/p1.ps1 -Action $Action failed (exit $LASTEXITCODE)" }
}

function Ensure-Campaign() {
    Step "check campaign"
    if (Remote-Up "[c]onfig/campaign.ini") {
        Write-Host "    campaign is running"
        return
    }
    Step "start campaign (deploy/dev.ps1 -Action start)"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "deploy/dev.ps1") -Action start
    if ($LASTEXITCODE -ne 0) { Fail "deploy/dev.ps1 -Action start failed" }
}

function Ensure-WorldStack() {
    Step "check world/battle stack"
    if ($Reset) {
        Step "reset world state (stop -> sync -Reset -> start -> battle -> verify)"
        Invoke-P1Deploy "stop"
        Invoke-P1Deploy "sync"
        Invoke-P1Deploy "start"
        Invoke-P1Deploy "battle"
        Invoke-P1Deploy "verify"
        return
    }
    if ($Rebuild) {
        Step "rebuild overlay + campaign (deploy/dev.ps1 -Action all)"
        & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Root "deploy/dev.ps1") -Action all
        if ($LASTEXITCODE -ne 0) { Fail "deploy/dev.ps1 -Action all failed" }
        Step "rebuild linux binaries + restart world/battle stack (deploy/p1.ps1 -Action all/battle)"
        Invoke-P1Deploy "all"
        Invoke-P1Deploy "battle"
        return
    }
    $worldUp = (Remote-Up "[b]in/worldsim") -and (Remote-Up "[b]in/gateway")
    $battleUp = (Remote-Up "[b]in/battle-service") -and (Remote-Up "[c]onfig/battle_orch.ini")
    if ($worldUp -and $battleUp) {
        Write-Host "    worldsim/gateway/battle-service/battle_orch all up"
        return
    }
    if (-not $worldUp) {
        Invoke-P1Deploy "sync"
        Invoke-P1Deploy "start"
        Invoke-P1Deploy "verify"
    }
    if (-not $battleUp) {
        Invoke-P1Deploy "battle"
    }
}

function Ensure-Gate() {
    Step "check gate"
    if (Remote-Up "[c]onfig/gate.ini") {
        Write-Host "    gate is running"
        return
    }
    # 浏览器检查要先登录 gate；gate 不在 Ensure-WorldStack 的范围内（那是 worldsim/gateway/battle）。
    # 2026-12-14 实测：gate 没起时 /api/login 返回 connection closed，table_check 卡在 90s 超时。
    Step "start gate (launcher/gate)"
    Invoke-Ssh "cd $Remote && : > log/gate.out && setsid -f bash launcher/gate > log/gate.out 2>&1 < /dev/null; echo STARTED" | Out-Null
    Invoke-Ssh "for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40; do if grep -aq GATE_READY $Remote/log/gate.out 2>/dev/null; then exit 0; fi; sleep 0.25; done; tail -20 $Remote/log/gate.out; exit 1" | Out-Null
    Write-Host "    gate ready on 20031"
}

function Start-Tunnels() {
    foreach ($port in 20031, 20035, 21039) {
        if (Test-Port "127.0.0.1" $port) {
            Write-Host "    $port tunnel already up"
            continue
        }
        Step "start $port SSH tunnel"
        $tunnelArgs = @(
            "-N", "-L", "${port}:127.0.0.1:${port}",
            "-p", "$SshPort", "-i", $SshKey,
            "-o", "StrictHostKeyChecking=accept-new",
            "-o", "ExitOnForwardFailure=yes",
            "root@$SshHost"
        )
        $proc = Start-Process -FilePath "ssh" -ArgumentList $tunnelArgs -WindowStyle Hidden -PassThru
        $script:Started += $proc
        Wait-Port "127.0.0.1" $port "tunnel $port"
    }
}

function Get-NodeExe() {
    foreach ($cand in @("D:/Program Files/nodejs/node.exe", (Join-Path $env:ProgramFiles "nodejs/node.exe"))) {
        if (Test-Path $cand) { return $cand }
    }
    return "node"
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
    $nodeExe = Get-NodeExe
    Step "start BFF (node=$nodeExe)"
    # Start-Process 的 -ArgumentList 只是按空格拼接，路径含空格必须自己加引号，
    # 否则 -node 会被拆成两个参数，BFF 起不来（2026-12-09 实测）。
    $bffArgs = @(
        "-root", ('"{0}"' -f $Root),
        "-gate", "127.0.0.1:20031",
        "-campaign", "127.0.0.1:21039",
        "-campaign-token", $CampaignToken,
        "-node", ('"{0}"' -f $nodeExe)
    )
    $proc = Start-Process -FilePath $exe -ArgumentList $bffArgs -WorkingDirectory $Root -WindowStyle Hidden -PassThru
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
            return Invoke-RestMethod -Method $Method -Uri $uri -Body $json -ContentType "application/json" -TimeoutSec 120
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

function Get-CampaignService() {
    $out = Invoke-Ssh "bash $Remote/shell/debug_cmd.sh campaign 'list'"
    foreach ($line in $out) {
        if (("" + $line) -match 'campaign_srv\.lua') {
            return (("" + $line) -split '\s+')[0]
        }
    }
    Fail "campaign service not found in console list"
}

function Reset-Army() {
    Step "reset army bookkeeping (ARMY_RESET $Role)"
    $svc = Get-CampaignService
    $out = Invoke-Ssh "bash $Remote/shell/debug_cmd.sh campaign 'dbgcmd $svc ARMY_RESET $Role'"
    $text = ("" + ($out -join " ")).Trim()
    if ($text -notmatch "OK\|$Role") { Fail "ARMY_RESET failed: $($out | Select-Object -Last 1)" }
    Write-Host "    ARMY_RESET ok (service $svc)"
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

function Invoke-Browser([int]$X, [int]$Y) {
    Step "headless war-table check"
    $jsonPath = Join-Path $Root "build/e2e/table.json"
    $shotPath = Join-Path $Root "build/e2e/table.png"
    $logPath = Join-Path $Root "build/e2e/table.log"
    $shotsDir = Join-Path $Root "build/e2e/shots/table"
    Remove-Item -Force $logPath -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $shotsDir -ErrorAction SilentlyContinue
    # node 的 UTF-8 输出经 WinPS 5.1 管道偶发乱码：先落 UTF-8 日志（--log），再按 UTF-8 回放。
    # $ErrorActionPreference=Stop 会把 native stderr 变成终止错误，这里临时放宽并丢弃原始输出。
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & node (Join-Path $Root "e2e/table_check.mjs") --base $BaseUrl --stage-x $X --stage-y $Y `
            --json-out $jsonPath --log $logPath --screenshot $shotPath --shots-dir $shotsDir 2>&1 | Out-Null
    } finally {
        $ErrorActionPreference = $prevEap
    }
    $code = $LASTEXITCODE
    if (Test-Path $logPath) {
        Get-Content -Encoding UTF8 $logPath | ForEach-Object { Write-Host $_ }
    }
    if ($code -eq 2) { return $null }
    if ($code -ne 0) { Fail "war-table browser check failed (exit $code)" }
    $s = Get-Content -Raw -Encoding UTF8 $jsonPath | ConvertFrom-Json
    Assert-True $s.ok "table summary ok=false"
    Assert-Eq ([int]$s.units) 6 "table units"
    Assert-True ([int]$s.frames -gt 0) "table frames empty"
    Assert-True ([int]$s.counts.total -ge 15) "table entities < 15 ($($s.counts.total))"
    Assert-True ([int]$s.lit -gt 0) "table canvas empty (lit=$($s.lit))"
    Assert-True ([int]$s.battleId -gt 0) "table battleId missing"
    Assert-True ($null -ne $s.timings) "table timings missing"
    Assert-True ([int]$s.timings.elapsedMs -gt 0) "table elapsedMs missing"
    Assert-True ([int]$s.timings.elapsedMs -le 180000) "table first session > 180s ($($s.timings.elapsedMs)ms)"
    Assert-True ($null -ne $s.timings.waits -and [int]$s.timings.waits.battleMs -gt 0) "table battle wait missing"
    Assert-True ($null -ne $s.timings.waits -and [int]$s.timings.waits.marchMs -gt 0) "table march wait missing"
    return $s
}

function Invoke-LineupCheck() {
    Step "headless lineup check"
    $jsonPath = Join-Path $Root "build/e2e/lineup.json"
    $shotPath = Join-Path $Root "build/e2e/lineup.png"
    $logPath = Join-Path $Root "build/e2e/lineup.log"
    Remove-Item -Force $logPath -ErrorAction SilentlyContinue
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & node (Join-Path $Root "e2e/lineup_check.mjs") --base $BaseUrl `
            --json-out $jsonPath --log $logPath --screenshot $shotPath 2>&1 | Out-Null
    } finally {
        $ErrorActionPreference = $prevEap
    }
    $code = $LASTEXITCODE
    if (Test-Path $logPath) {
        Get-Content -Encoding UTF8 $logPath | ForEach-Object { Write-Host $_ }
    }
    if ($code -eq 2) {
        Write-Host "==> [WT-P1] lineup browser skipped (no Edge/Chrome, set WT_BROWSER)" -ForegroundColor Yellow
        return $null
    }
    if ($code -ne 0) { Fail "lineup browser check failed (exit $code)" }
    $s = Get-Content -Raw -Encoding UTF8 $jsonPath | ConvertFrom-Json
    Assert-True $s.ok "lineup summary ok=false"
    Assert-Eq ([int]$s.units) 6 "lineup units"
    Assert-True ([int]$s.frames -gt 0) "lineup frames empty"
    Assert-True ([int]$s.battleId -gt 0) "lineup battleId missing"
    return $s
}

function Invoke-ParamsHotReloadCheck() {
    Step "params hot reload check (/api/params + /api/params/reload)"
    $before = Invoke-Api "Get" "/api/params"
    Assert-True ($before.ok -eq $true) "GET /api/params not ok"
    Assert-Eq $before.source "file" "params source"
    $origTick = [int]$before.params.limits.pending_tick_ms
    $variantTick = $origTick + 111
    $pidBefore = (("" + ((Invoke-Ssh "pgrep -f '[c]onfig/campaign.ini' | head -1") | Select-Object -Last 1)).Trim())
    Assert-True ($pidBefore -ne "") "campaign pid missing"

    $raw = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "content/params.json") | ConvertFrom-Json
    $raw.limits.pending_tick_ms = $variantTick
    $variantPath = Join-Path $Root "build/e2e/params.hot.json"
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $variantPath) | Out-Null
    [IO.File]::WriteAllText($variantPath, ($raw | ConvertTo-Json -Depth 12), (New-Object System.Text.UTF8Encoding($false)))

    Invoke-Ssh "cp -f $Remote/config/params.json $Remote/config/params.json.e2e-bak"
    try {
        Push-Location $Root
        try {
            & scp @ScpArgs "build/e2e/params.hot.json" "root@$SshHost`:$Remote/config/params.json"
            if ($LASTEXITCODE -ne 0) { Fail "scp params.hot.json failed" }
        } finally {
            Pop-Location
        }
        $reloaded = Invoke-Api "Post" "/api/params/reload" @{}
        Assert-True ($reloaded.ok -eq $true) "POST /api/params/reload not ok"
        Assert-Eq ([int]$reloaded.params.limits.pending_tick_ms) $variantTick "hot reload pending_tick_ms"
        Assert-True ([int]$reloaded.reloads -gt [int]$before.reloads) "hot reload reloads not incremented"
        $pidAfter = (("" + ((Invoke-Ssh "pgrep -f '[c]onfig/campaign.ini' | head -1") | Select-Object -Last 1)).Trim())
        Assert-Eq $pidAfter $pidBefore "campaign restarted during hot reload"
        $script:HotReload = [ordered]@{
            pendingTickMs = $variantTick
            reloads = [int]$reloaded.reloads
            pid = $pidAfter
            pidUnchanged = $true
        }
        Write-Host "    hot reload ok: pending_tick_ms $origTick -> $variantTick, reloads=$($reloaded.reloads), pid=$pidAfter (unchanged)"
    } finally {
        Invoke-Ssh "cp -f $Remote/config/params.json.e2e-bak $Remote/config/params.json; rm -f $Remote/config/params.json.e2e-bak"
    }
    $restored = Invoke-Api "Post" "/api/params/reload" @{}
    Assert-True ($restored.ok -eq $true) "POST /api/params/reload (restore) not ok"
    Assert-Eq ([int]$restored.params.limits.pending_tick_ms) $origTick "params restore pending_tick_ms"
    $script:HotReload.restored = $true
    Write-Host "    params restored: pending_tick_ms=$($restored.params.limits.pending_tick_ms) reloads=$($restored.reloads)"
}

function Invoke-ApiLoop() {
    $script:Mode = "api"
    Step "API loop: march -> engage -> claim"
    $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $marchId = "p14m-$stamp"
    $march = Invoke-Api "Post" "/api/march" @{
        role = $Role
        request_id = $marchId
        to = @{ x = $StageX; y = $StageY }
    }
    Assert-True $march.ok "march not ok"
    # eta_ms 由 worldsim 的 remain_ms 汇总，可能为 0（目标已在原地），不作断言。
    Write-Host "    march rid=$marchId eta=$($march.eta_ms)ms status=$($march.army.status)"

    # 到达事实只由 ARMY_EVENTS 拉取（ARMY_STATE 是只读），所以这里必须轮询 events。
    $arrived = $false
    for ($i = 0; $i -lt $TimeoutSec * 2; $i++) {
        $ev = Invoke-Api "Get" "/api/army/events?role=$Role"
        $dx = [math]::Abs(([int]$ev.army.pos.x) - $StageX)
        $dy = [math]::Abs(([int]$ev.army.pos.y) - $StageY)
        if ($ev.army.status -eq "idle" -and $dx -le 1 -and $dy -le 1) { $arrived = $true; break }
        Start-Sleep -Milliseconds 500
    }
    Assert-True $arrived "army did not arrive at $StageX,$StageY"
    Write-Host "    army arrived ($StageX,$StageY)"

    $march2 = Invoke-Api "Post" "/api/march" @{
        role = $Role
        request_id = $marchId
        to = @{ x = $StageX; y = $StageY }
    }
    Assert-True $march2.replayed "same march request_id was not replayed"

    $engageId = "p14e-$stamp"
    $lineupCells = Parse-Lineup $Lineup
    $eng = Invoke-Api "Post" "/api/engage" @{
        role = $Role
        request_id = $engageId
        stage = $Stage
        lineup = $lineupCells
    }
    Assert-True $eng.ok "engage not ok"
    Assert-Eq ([int]$eng.report.units) 6 "engage report.units"
    Assert-True ([int]$eng.report.frames -gt 0) "engage report.frames empty"
    Assert-True ($null -ne $eng.play) "replay not transcoded: $($eng.replay_error)"
    Assert-Eq ([int]$eng.play.report.stats.units) 6 "replay units"
    Write-Host "    engage battle=$($eng.battleId) frames=$($eng.report.frames) winnerCamp=$($eng.report.winnerCamp)"

    $eng2 = Invoke-Api "Post" "/api/engage" @{
        role = $Role
        request_id = $engageId
        stage = $Stage
        lineup = $lineupCells
    }
    Assert-True $eng2.replayed "same engage request_id was not replayed"
    Assert-Eq ([int]$eng2.battleId) ([int]$eng.battleId) "replayed battleId"

    $claim = Invoke-Api "Post" "/api/claim" @{ role = $Role; battle_id = [int]$eng.battleId }
    Assert-True $claim.ok "claim not ok"
    $claim2 = Invoke-Api "Post" "/api/claim" @{ role = $Role; battle_id = [int]$eng.battleId }
    Assert-True $claim2.replayed "second claim should be replayed"
    $g = Invoke-Api "Get" "/api/army?role=$Role&state=1"
    Assert-True ($g.garrisons."$Stage".defeated -eq $true) "garrison $Stage not defeated after win"
    Write-Host "    claim gold=$($claim.profile.gold) exp=$($claim.profile.exp) garrison$Stage=defeated"

    $script:Api = [ordered]@{
        battleId = [int]$eng.battleId
        frames = [int]$eng.report.frames
        units = [int]$eng.report.units
        winnerCamp = [int]$eng.report.winnerCamp
        replayUnits = [int]$eng.play.report.stats.units
        claimGold = [int]$claim.reward.gold
        claimExp = [int]$claim.reward.exp
        replayed = $true
    }
    return [int]$eng.battleId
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

    if (-not $Rebuild -and -not $Reset) { Ensure-Campaign }
    Ensure-WorldStack
    if ($Rebuild -or $Reset) { Ensure-Campaign }
    Ensure-Gate
    Start-Tunnels
    Start-Bff
    $health = Wait-Health $TimeoutSec
    Write-Host "    health: skrp=$($health.skrp) units=$($health.units) frames=$($health.frames)"

    Reset-Army
    $state = Invoke-Api "Get" "/api/army?role=$Role&stage=$Stage&ensure=1"
    Assert-True $state.ok "ARMY_ENSURE failed"
    Assert-Eq (@($state.army.sources).Count) 3 "army.sources"
    Assert-Eq $state.army.status "idle" "army.status"
    Assert-Eq ([int]$state.army.pos.x) 2000 "army.pos.x"
    Assert-Eq ([int]$state.army.pos.y) 2000 "army.pos.y"
    $garrison = $state.garrisons."$Stage"
    Assert-True ($null -ne $garrison) "garrison $Stage missing"
    Assert-Eq ($garrison.defeated -eq $true) $false "garrison $Stage already defeated"
    Write-Host "    army sources=$(@($state.army.sources) -join ',') home=(2000,2000) garrison$Stage alive at $($garrison.pos.x),$($garrison.pos.y)"

    $browser = $null
    $lineupResult = $null
    $battle = 0
    if ($SkipBrowser) {
        $battle = Invoke-ApiLoop
    } else {
        $browser = Invoke-Browser $StageX $StageY
        if ($null -eq $browser) {
            Write-Host "==> [WT-P1] browser skipped (no Edge/Chrome, set WT_BROWSER); running API loop" -ForegroundColor Yellow
            $battle = Invoke-ApiLoop
        } else {
            $battle = [int]$browser.battleId
            $lineupResult = Invoke-LineupCheck
        }
    }

    Invoke-ParamsHotReloadCheck

    $profile = Invoke-Api "Get" "/api/profile?role=$Role"
    Assert-True $profile.ok "profile not ok"
    $frames = 0
    if ($null -ne $browser) { $frames = [int]$browser.frames }
    elseif ($null -ne $script:Api) { $frames = [int]$script:Api.frames }
    Assert-True ($frames -gt 0) "frames missing"

    $summary = [ordered]@{
        role = $Role
        stage = $Stage
        stagePos = @{ x = $StageX; y = $StageY }
        mode = $script:Mode
        battle = $battle
        frames = $frames
        units = 6
        gold = [int]$profile.profile.gold
        exp = [int]$profile.profile.exp
        api = $script:Api
        browser = $browser
        lineup = $lineupResult
        hotReload = $script:HotReload
        at = (Get-Date).ToString("o")
    }
    $outDir = Join-Path $Root "build/e2e"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    [IO.File]::WriteAllText((Join-Path $outDir "p1.json"), ($summary | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))

    $shotText = "none"
    if ($null -ne $browser -and $browser.screenshot) { $shotText = $browser.screenshot }
    $lineupText = "skipped"
    if ($null -ne $lineupResult) { $lineupText = "battle=$($lineupResult.battleId) frames=$($lineupResult.frames)" }
    Write-Host ("[WT-P1] PASS role={0} stage={1} battle={2} frames={3} units=6 gold={4} exp={5} mode={6} screenshot={7} lineup={8}" -f `
        $Role, $Stage, $battle, $frames, $profile.profile.gold, $profile.profile.exp, $script:Mode, $shotText, $lineupText) -ForegroundColor Green
}

try {
    Run-Main
    Cleanup
    exit 0
} catch {
    Write-Host "[WT-P1] FAIL $($_.Exception.Message)" -ForegroundColor Red
    Cleanup
    exit 1
}
