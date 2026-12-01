# Build the product overlay: upstream simple-server TS + product game TS -> Lua.
#
# Layout (generated, gitignored):
#   build/ts/src/{framework,pb,service,share,game}
#   build/ts/types
#   build/ts/tsconfig.tslua-go.json
#   build/lua/{framework,pb,service,share,game}
#
# Only build/lua/game is deployed; upstream Lua comes from the pinned runtime.
#
# Usage:
#   powershell -NoProfile -File build.ps1
#   powershell -NoProfile -File build.ps1 -Toolchain F:\path\to\tslua-go.exe
#   powershell -NoProfile -File build.ps1 -SkipClean
[CmdletBinding()]
param(
    [string]$Toolchain = "",
    [switch]$SkipClean
)

$ErrorActionPreference = "Stop"
$Root = $PSScriptRoot
$BuildDir = Join-Path $Root "build"
$TsDir = Join-Path $BuildDir "ts"
$SrcDir = Join-Path $TsDir "src"
$LuaDir = Join-Path $BuildDir "lua"
$UpTs = Join-Path $Root "upstream/simple-server/logic/ts"
$GameTs = Join-Path $Root "game/ts/src"

function Step([string]$Text) {
    Write-Host "==> $Text" -ForegroundColor Cyan
}

function Fail([string]$Text) {
    Write-Host "[BUILD] FAIL $Text" -ForegroundColor Red
    exit 1
}

function Copy-Tree([string]$From, [string]$To) {
    if (-not (Test-Path $From)) {
        Fail "missing source: $From"
    }
    New-Item -ItemType Directory -Force -Path $To | Out-Null
    Copy-Item -Recurse -Force (Join-Path $From "*") $To
}

if (-not (Test-Path $UpTs)) {
    Fail "upstream TS not found: $UpTs"
}
if (-not (Test-Path $GameTs)) {
    Fail "game TS not found: $GameTs"
}

if (-not $SkipClean) {
    Step "clean $BuildDir"
    if (Test-Path $BuildDir) {
        Remove-Item -Recurse -Force $BuildDir
    }
}

Step "create overlay directories"
New-Item -ItemType Directory -Force -Path $SrcDir | Out-Null
New-Item -ItemType Directory -Force -Path $LuaDir | Out-Null

# The product service imports service/framework/service_app, which in turn imports
# pb/gen and share/*. Compile the whole upstream src tree so the first build is the
# real "full framework" gate, not a partial probe.
Step "copy upstream src (framework/pb/service/share)"
foreach ($name in @("framework", "pb", "service", "share")) {
    Copy-Tree (Join-Path (Join-Path $UpTs "src") $name) (Join-Path $SrcDir $name)
}

Step "copy product game/ts/src"
Copy-Tree $GameTs (Join-Path $SrcDir "game")

Step "copy types + tsconfig"
Copy-Tree (Join-Path $UpTs "types") (Join-Path $TsDir "types")
Copy-Item -Force (Join-Path $UpTs "tsconfig.tslua-go.json") (Join-Path $TsDir "tsconfig.tslua-go.json")

if ($Toolchain -eq "" -and $env:TSLUA_GO) {
    $Toolchain = $env:TSLUA_GO
}
if ($Toolchain -eq "") {
    $candidates = @(
        (Join-Path $Root "upstream/simple-server/toolchains/tslua/tslua-go.exe"),
        "F:/workspace/github/simple-server/toolchains/tslua/tslua-go.exe",
        "F:/workspace/c2trunk/server/toolchains/tslua/tslua-go.exe"
    )
    foreach ($candidate in $candidates) {
        if (Test-Path $candidate) {
            $Toolchain = $candidate
            break
        }
    }
}
if ($Toolchain -eq "" -or -not (Test-Path $Toolchain)) {
    Fail "tslua-go.exe not found; pass -Toolchain or set TSLUA_GO"
}

$version = & $Toolchain --version 2>&1
if ($LASTEXITCODE -ne 0) {
    Fail "tslua-go --version failed (exit $LASTEXITCODE)"
}
Write-Host "[BUILD] tslua: $version"

Step "compile overlay (tslua full build)"
Push-Location $TsDir
try {
    & $Toolchain --project "tsconfig.tslua-go.json" --incremental false
    if ($LASTEXITCODE -ne 0) {
        Fail "tslua compile failed (exit $LASTEXITCODE)"
    }
} finally {
    Pop-Location
}

$serviceLua = Join-Path $LuaDir "game/service/campaign_srv.lua"
if (-not (Test-Path $serviceLua)) {
    Fail "missing output: $serviceLua"
}
$frameworkLua = Join-Path $LuaDir "framework/core/logger.lua"
if (-not (Test-Path $frameworkLua)) {
    Fail "missing output: $frameworkLua"
}

$gameCount = (Get-ChildItem -Recurse -File (Join-Path $LuaDir "game") | Measure-Object).Count
$allCount = (Get-ChildItem -Recurse -File $LuaDir -Filter *.lua | Measure-Object).Count
Write-Host "[BUILD] ok game_lua=$gameCount total_lua=$allCount"
Write-Host "[BUILD] service: $serviceLua"
