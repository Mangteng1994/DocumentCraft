# Build the editor installer with the MSVC Rust toolchain.
# The MSVC build links the WebView2 loader and the C runtime statically, so the installer
# needs no extra DLLs, and the exe is flagged by antivirus far less often than the gnullvm build.
param([switch]$LocalBuild, [switch]$Candidate)

# CD signs the exact candidate on a separate runner, never during npm or cargo build.
if ($Candidate) {
    $LocalBuild = $true
}

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$editor = Join-Path $root "editor"
$release = Join-Path $editor "src-tauri\target\release"

# rustup's cargo shim must come first, otherwise another Rust install earlier on PATH is used.
$env:PATH = (Join-Path $env:USERPROFILE ".cargo\bin") + ";" + $env:PATH
$env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-msvc"

# Stale resource copies left by earlier builds make tauri-build fail with "file in use".
foreach ($name in "DocumentCraft-cli.exe", "builtin-template.docx", "WebView2Loader.dll", "libunwind.dll") {
    Remove-Item (Join-Path $release $name) -Force -ErrorAction SilentlyContinue
}

# The updater signs the installer with a minisign private key. Without it the build would
# produce an installer that installed copies can never update to, so stop early.
# Generate once with: npx tauri signer generate -w $env:USERPROFILE\.tauri\documentcraft.key
# `tauri build` reads TAURI_SIGNING_PRIVATE_KEY (key text or a path to the key file). The *_PATH variant
# only belongs to `tauri signer sign` and is ignored by the bundler ("public key found, but no private key").
if (-not $LocalBuild -and -not $env:TAURI_SIGNING_PRIVATE_KEY) {
    $defaultKey = Join-Path $env:USERPROFILE ".tauri\documentcraft.key"
    if ($env:TAURI_SIGNING_PRIVATE_KEY_PATH -and (Test-Path $env:TAURI_SIGNING_PRIVATE_KEY_PATH)) {
        $env:TAURI_SIGNING_PRIVATE_KEY = $env:TAURI_SIGNING_PRIVATE_KEY_PATH
    } elseif (Test-Path $defaultKey) {
        $env:TAURI_SIGNING_PRIVATE_KEY = $defaultKey
    } else {
        Write-Error "No updater signing key. Set TAURI_SIGNING_PRIVATE_KEY or create $defaultKey (see README)."
        exit 1
    }
}

$buildArgs = @("build", "--config", "src-tauri/tauri.bundle.conf.json")
if ($LocalBuild) {
    # Load the same resources as a release build, without generating updater signatures.
    $outDir = [IO.Directory]::CreateDirectory((Join-Path $root "out\release"))
    $localConfig = Join-Path $outDir.FullName "tauri-local.json"
    [IO.File]::WriteAllText($localConfig, '{"bundle":{"createUpdaterArtifacts":false}}')
    $buildArgs += @("--config", $localConfig)
}

Push-Location $editor
try {
    & .\node_modules\.bin\tauri.cmd @buildArgs
    $code = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($code -eq 0 -and ($Candidate -or -not $LocalBuild)) {
    $version = (Get-Content (Join-Path $editor "src-tauri/tauri.conf.json") -Raw | ConvertFrom-Json).version
    $installer = Join-Path $release "bundle/nsis/DocumentCraft_${version}_x64-setup.exe"
    $receipt = [ordered]@{
        version = $version
        commit = (git -C $root rev-parse HEAD)
        dirty = [bool](git -C $root status --porcelain)
        installerSHA256 = (Get-FileHash $installer).Hash
        sidecarSHA256 = (Get-FileHash (Join-Path $root "out/sidecar/DocumentCraft-cli.exe")).Hash
        templateSHA256 = (Get-FileHash (Join-Path $editor "resources/builtin-template.docx")).Hash
        rustLockSHA256 = (Get-FileHash (Join-Path $editor "src-tauri/Cargo.lock")).Hash
        nodeLockSHA256 = (Get-FileHash (Join-Path $editor "package-lock.json")).Hash
    }
    if ($Candidate) {
        $receiptName = "candidate-$version.json"
    } else {
        $receiptName = "receipt-$version.json"
        $receipt.signatureSHA256 = (Get-FileHash "$installer.sig").Hash
    }
    $folder = New-Item -ItemType Directory -Force -Path (Join-Path $root "out/release")
    $receipt | ConvertTo-Json | Set-Content (Join-Path $folder.FullName $receiptName) -Encoding ASCII
}
exit $code
