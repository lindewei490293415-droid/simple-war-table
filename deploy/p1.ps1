# P1 world wiring (route 2): worldsim -> gateway --world-data -> world stream.
#
# Usage:
#   powershell -NoProfile -File deploy\p1.ps1 -Action all
#   powershell -NoProfile -File deploy\p1.ps1 -Action build
#   powershell -NoProfile -File deploy\p1.ps1 -Action sync
#   powershell -NoProfile -File deploy\p1.ps1 -Action start
#   powershell -NoProfile -File deploy\p1.ps1 -Action verify
#   powershell -NoProfile -File deploy\p1.ps1 -Action status
#   powershell -NoProfile -File deploy\p1.ps1 -Action stop
#   powershell -NoProfile -File deploy\p1.ps1 -Action all -Reset   # drop world state first
#
# P1.0 only starts worldsim + gateway (no battle service). The gateway binary
# must be rebuilt because --role-units is new in simple-battle-go 7e50be1.
[CmdletBinding()]
param(
    [ValidateSet("build", "sync", "start", "battle", "verify", "army", "status", "stop", "all")]
    [string]$Action = "all",
    [switch]$Reset
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$HostName = "127.0.0.1"
$Port = 1000
$KeyFile = "D:/ssh_key/id_rsa"
$Remote = "/app/simple-server"
$RemoteP1 = "$Remote/p1"
$RemoteBin = "/app/simple-battle-go/bin"
$SshArgs = @("-n", "-i", $KeyFile, "-p", "$Port", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$ScpArgs = @("-i", $KeyFile, "-P", "$Port", "-o", "StrictHostKeyChecking=accept-new", "-o", "ConnectTimeout=10")
$OutDir = Join-Path $Root "build/bin/linux"

function Step([string]$Text) {
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Fail([string]$Text) {
    Write-Host "[P1] FAIL $Text" -ForegroundColor Red
    exit 1
}

function Invoke-Ssh([string]$Command) {
    & ssh @SshArgs "root@$HostName" $Command
    if ($LASTEXITCODE -ne 0) {
        Fail "ssh failed (exit $LASTEXITCODE): $Command"
    }
}

function Copy-ToRemote([string]$Local, [string]$RemotePath) {
    & scp @ScpArgs $Local "root@$HostName`:$RemotePath"
    if ($LASTEXITCODE -ne 0) {
        Fail "scp failed: $Local -> $RemotePath"
    }
}

function Ensure-Dirs() {
    Invoke-Ssh "mkdir -p $RemoteP1 $Remote/log"
}

function Stop-Stack() {
    Step "stop worldsim/gateway"
    Invoke-Ssh "pkill -f '[b]in/worldsim' || true; pkill -f '[b]in/gateway' || true"
    Invoke-Ssh "pgrep -af '[b]in/(worldsim|gateway)' || echo STOPPED"
}

function Stop-BattleStack() {
    Step "stop battle-service/battle_orch"
    Invoke-Ssh "pkill -f '[b]in/battle-service' || true; pkill -f '[c]onfig/battle_orch.ini' || true"
    Invoke-Ssh "pgrep -af '([b]in/battle-service|[c]onfig/battle_orch.ini)' || echo STOPPED"
}

function Build-Binaries() {
    Step "build linux gateway/worldsim"
    Stop-Stack
    New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
    $oldCgo = $env:CGO_ENABLED
    $oldGoos = $env:GOOS
    $oldGoarch = $env:GOARCH
    Push-Location (Join-Path $Root "upstream/simple-battle-go")
    try {
        $env:CGO_ENABLED = "0"
        $env:GOOS = "linux"
        $env:GOARCH = "amd64"
        & go build -o (Join-Path $OutDir "gateway") ./cmd/gateway
        if ($LASTEXITCODE -ne 0) { Fail "go build ./cmd/gateway failed" }
        & go build -o (Join-Path $OutDir "worldsim") ./cmd/worldsim
        if ($LASTEXITCODE -ne 0) { Fail "go build ./cmd/worldsim failed" }
        & go build -o (Join-Path $OutDir "battle-service") ./cmd/battle-service
        if ($LASTEXITCODE -ne 0) { Fail "go build ./cmd/battle-service failed" }
    } finally {
        Pop-Location
        $env:CGO_ENABLED = $oldCgo
        $env:GOOS = $oldGoos
        $env:GOARCH = $oldGoarch
    }
    Step "install binaries into $RemoteBin"
    Copy-ToRemote (Join-Path $OutDir "gateway") "$RemoteBin/gateway.new"
    Copy-ToRemote (Join-Path $OutDir "worldsim") "$RemoteBin/worldsim.new"
    Copy-ToRemote (Join-Path $OutDir "battle-service") "$RemoteBin/battle-service.new"
    Invoke-Ssh "cd $RemoteBin && (test -f gateway.pre_p1 || cp -f gateway gateway.pre_p1) && mv -f gateway.new gateway && chmod +x gateway"
    Invoke-Ssh "cd $RemoteBin && (test -f worldsim.pre_p1 || cp -f worldsim worldsim.pre_p1) && mv -f worldsim.new worldsim && chmod +x worldsim"
    Invoke-Ssh "cd $RemoteBin && (test -f battle-service.pre_p1 || cp -f battle-service battle-service.pre_p1) && mv -f battle-service.new battle-service && chmod +x battle-service"
    Invoke-Ssh "$RemoteBin/gateway -h 2>&1 | grep -q 'role-units' && echo GATEWAY_ROLE_UNITS_OK"
}

function Sync-World() {
    Step "sync world init -> $RemoteP1"
    Ensure-Dirs
    if ($Reset) {
        Step "reset world state"
        Invoke-Ssh "rm -f $RemoteP1/world.state.json $RemoteP1/world.state.json.bak $RemoteP1/world.state.json.requests.jsonl $RemoteP1/world.live.json $RemoteP1/world.events.wal $RemoteP1/world.tick.wal $RemoteP1/verify_seq"
    }
    Copy-ToRemote (Join-Path $Root "deploy/world/p1.initial.json") "$RemoteP1/world.initial.json"
}

function Start-Worldsim() {
    Step "start worldsim"
    Invoke-Ssh "cd $Remote && : > log/worldsim.out && setsid -f $RemoteBin/worldsim --init $RemoteP1/world.initial.json --out $RemoteP1/world.live.json --state $RemoteP1/world.state.json --tick 100ms --npc-speed 100 --contact-radius 10 --ctrl-listen 127.0.0.1:50060 --rpc-listen 127.0.0.1:50061 > log/worldsim.out 2>&1 < /dev/null; echo STARTED"
    Invoke-Ssh "cd $Remote && for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do if grep -aq 'worldsim: rpc=' log/worldsim.out 2>/dev/null; then grep -a 'worldsim: rpc=' log/worldsim.out | tail -1; exit 0; fi; sleep 0.5; done; tail -40 log/worldsim.out; exit 1"
}

function Start-Gateway() {
    Step "start gateway"
    Invoke-Ssh "cd $Remote && : > log/gateway.out && setsid -f $RemoteBin/gateway --listen 127.0.0.1:20035 --secret ss-local-dev-4f8c1e2a --battle-addr 127.0.0.1:50051 --battle-secret ss-local-dev-4f8c1e2a --ctrl-listen 127.0.0.1:50062 --world-data $RemoteP1/world.live.json --world-reload 1s --world-battles=false --role-units=false > log/gateway.out 2>&1 < /dev/null; echo STARTED"
    Invoke-Ssh "cd $Remote && for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do if grep -aq 'stream gateway listening' log/gateway.out 2>/dev/null; then grep -a 'world data: file=' log/gateway.out | tail -1; grep -a 'stream gateway listening' log/gateway.out | tail -1; exit 0; fi; sleep 0.5; done; tail -40 log/gateway.out; exit 1"
}

function Start-Stack() {
    Stop-Stack
    Ensure-Dirs
    Start-Worldsim
    Start-Gateway
}

function Sync-OrchLua() {
    Step "sync battle_orch lua"
    Invoke-Ssh "mkdir -p $Remote/logic/lua/service $Remote/logic/lua/framework/battle_orch"
    Copy-ToRemote (Join-Path $Root "build/lua/service/battle_orch_srv.lua") "$Remote/logic/lua/service/battle_orch_srv.lua"
    Copy-ToRemote (Join-Path $Root "build/lua/framework/battle_orch/battle_orch_core.lua") "$Remote/logic/lua/framework/battle_orch/battle_orch_core.lua"
}

function Set-OrchNoAutoEncounter() {
    Step "battle_orch_auto_encounter=0"
    Invoke-Ssh "cd $Remote && cp -n config/battle_orch.ini config/battle_orch.ini.pre_p1 2>/dev/null || true"
    Invoke-Ssh "cd $Remote && grep -q '^battle_orch_auto_encounter = 0' config/battle_orch.ini || sed -i 's/^battle_orch_auto_encounter = 1/battle_orch_auto_encounter = 0/' config/battle_orch.ini"
    $auto = Invoke-Ssh "grep '^battle_orch_auto_encounter' $Remote/config/battle_orch.ini | tail -1"
    if (("" + $auto) -notmatch "= 0") { Fail "auto_encounter not disabled: $auto" }
    Write-Host "    $auto"
}

function Start-BattleStack() {
    Stop-BattleStack
    Sync-OrchLua
    Set-OrchNoAutoEncounter

    Step "start battle-service"
    Invoke-Ssh "cd $Remote && : > log/battle_service.out && setsid -f $RemoteBin/battle-service --listen 127.0.0.1:50051 --ops-listen 127.0.0.1:50052 --ops-token borch-local-dev-4f8c1e2a --secret ss-local-dev-4f8c1e2a --replay-dir $Remote/log/replay --config /app/simple-battle-go/configs/battle/v0.15.0 > log/battle_service.out 2>&1 < /dev/null; echo STARTED"
    Invoke-Ssh "cd $Remote && for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do if grep -aq 'battle service listening' log/battle_service.out 2>/dev/null; then grep -a 'battle service listening' log/battle_service.out | tail -1; exit 0; fi; sleep 0.5; done; tail -40 log/battle_service.out; exit 1"

    Step "start battle_orch"
    Invoke-Ssh "cd $Remote && : > log/battle_orch.out && setsid -f bash launcher/battle_orch > log/battle_orch.out 2>&1 < /dev/null; echo STARTED"
    Invoke-Ssh "cd $Remote && for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30; do if grep -aq 'started world=' log/battle_orch.out 2>/dev/null; then grep -a 'started world=' log/battle_orch.out | tail -1; exit 0; fi; sleep 0.5; done; tail -60 log/battle_orch.out; exit 1"
}

function Invoke-Verify() {
    Step "verify worldsim -> gateway"
    $before = (Invoke-Ssh "grep -o source_index $RemoteP1/world.live.json | wc -l" | Select-Object -Last 1).Trim()
    if ($before -eq "" -or [int]$before -lt 1) { Fail "worldsim snapshot has no units" }
    Write-Host "    worldsim units=$before"
    $gw = Invoke-Ssh "grep -a 'world data: file=' $Remote/log/gateway.out | tail -1"
    if ($gw -notmatch "entities=$before\b") { Fail "gateway did not load $before units: $gw" }
    $ru = Invoke-Ssh "grep -a 'role_units=' $Remote/log/gateway.out | tail -1"
    if ($ru -notmatch "role_units=false") { Fail "gateway role units not disabled: $ru" }
    Write-Host "    $gw"
    Write-Host "    $ru"

    # Live reload: spawn one unique unit through the worldsim line control and
    # wait for the gateway to pick up entities=before+1.
    $seq = (Invoke-Ssh "cat $RemoteP1/verify_seq 2>/dev/null || echo 0" | Select-Object -Last 1).Trim()
    $next = [int]$seq + 1
    $source = 990000 + $next
    Invoke-Ssh "echo $next > $RemoteP1/verify_seq"
    $want = [int]$before + 1
    $reply = Invoke-Ssh "exec 3<>/dev/tcp/127.0.0.1/50060; printf 'spawn $source 1200 1200 2\n' >&3; head -1 <&3"
    Write-Host "    spawn $source -> $reply"
    $ok = $false
    for ($i = 0; $i -lt 20; $i++) {
        $line = Invoke-Ssh "grep -a 'world data reloaded' $Remote/log/gateway.out | tail -1 || true"
        if ($line -match "entities=$want\b") { $ok = $true; Write-Host "    $line"; break }
        Start-Sleep -Milliseconds 500
    }
    if (-not $ok) { Fail "gateway did not reload to entities=$want" }

    # Patrol motion: the out file must change between two checkpoints.
    $a = Invoke-Ssh "md5sum $RemoteP1/world.live.json | cut -d' ' -f1"
    Start-Sleep -Seconds 2
    $b = Invoke-Ssh "md5sum $RemoteP1/world.live.json | cut -d' ' -f1"
    if ($a -eq $b) { Fail "worldsim snapshot is static (md5 unchanged)" }
    Write-Host "    snapshot moving: $a -> $b"
    Write-Host "[P1] PASS units=$want gateway=127.0.0.1:20035 role_units=false"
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

function Call-Campaign([string]$Service, [string]$Command) {
    $out = Invoke-Ssh "bash $Remote/shell/debug_cmd.sh campaign 'dbgcmd $Service $Command'"
    foreach ($line in $out) {
        $text = ("" + $line).Trim()
        if ($text.StartsWith("{")) {
            return $text | ConvertFrom-Json
        }
    }
    Fail "no JSON for $Command (last: $($out | Select-Object -Last 1))"
}

function Invoke-ArmyCheck() {
    Step "verify army march (P1.1)"
    $role = 26045
    $svc = Get-CampaignService
    $state = Call-Campaign $svc "ARMY_ENSURE $role|1"
    if (-not $state.ok) { Fail "ARMY_ENSURE failed: $state" }
    $pos = $state.army.pos
    $toX = 2200
    $toY = 2200
    if ($pos.x -eq 2200 -and $pos.y -eq 2200) { $toX = 2100; $toY = 2100 }
    $rid = "p11-" + [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $march = Call-Campaign $svc "ARMY_MARCH $role|$rid|$toX|$toY"
    if (-not $march.ok) { Fail "ARMY_MARCH failed: $march" }
    Write-Host "    march rid=$rid to=$toX,$toY eta=$($march.eta_ms)ms"

    $done = $null
    for ($i = 0; $i -lt 20; $i++) {
        $ev = Call-Campaign $svc "ARMY_EVENTS $role"
        if ($ev.ok -and $ev.army.status -eq "idle" -and $ev.arrived.Count -eq 3) {
            $done = $ev
            break
        }
        Start-Sleep -Milliseconds 500
    }
    if ($null -eq $done) { Fail "army did not arrive within 10s" }
    Write-Host "    arrived=$($done.arrived -join ',') next_seq=$($done.next_seq) pos=$($done.army.pos.x),$($done.army.pos.y)"

    $again = Call-Campaign $svc "ARMY_MARCH $role|$rid|$toX|$toY"
    if (-not $again.replayed) { Fail "same request_id was not replayed" }
    Write-Host "[P1.1] PASS role=$role sources=$($done.army.sources -join ',') to=$toX,$toY replayed=true"
}

function Show-Status() {
    Invoke-Ssh "pgrep -af '[b]in/(worldsim|gateway|battle-service)' || echo NOT_RUNNING"
    Invoke-Ssh "pgrep -af '[c]onfig/battle_orch.ini' || echo BATTLE_ORCH_NOT_RUNNING"
    Invoke-Ssh "tail -5 $Remote/log/worldsim.out 2>/dev/null || true"
    Invoke-Ssh "tail -5 $Remote/log/gateway.out 2>/dev/null || true"
    Invoke-Ssh "tail -5 $Remote/log/battle_orch.out 2>/dev/null || true"
}

switch ($Action) {
    "build" { Build-Binaries }
    "sync" { Sync-World }
    "start" { Start-Stack }
    "battle" { Start-BattleStack }
    "verify" { Invoke-Verify }
    "army" { Invoke-ArmyCheck }
    "status" { Show-Status }
    "stop" { Stop-Stack; Stop-BattleStack }
    "all" { Build-Binaries; Sync-World; Start-Stack; Invoke-Verify }
}
