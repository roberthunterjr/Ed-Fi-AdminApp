# SPDX-License-Identifier: Apache-2.0
# Licensed to the Ed-Fi Alliance under one or more agreements.
# The Ed-Fi Alliance licenses this file to you under the Apache License, Version 2.0.
# See the LICENSE and NOTICES files in the project root for more information.

<#
.SYNOPSIS
Audit the GitHub Actions workflows for security problems with zizmor.

.DESCRIPTION
Downloads the pinned zizmor release for this platform (sha256-checked, cached in
the temp folder) and runs it against .github/workflows. zizmor reports unpinned
actions, over-broad permissions, template injection, dangerous triggers and
similar risks. With GH_TOKEN set it also runs its online audits (for example,
known-vulnerable or impostor action commits); without it, it runs offline. In
GitHub Actions the findings are also written to the job summary.

.EXAMPLE
./eng/audit-workflows.ps1
#>

$ErrorActionPreference = 'Stop'

# Digests are from https://github.com/zizmorcore/zizmor/releases/tag/v1.33.1
$version = '1.33.1'
$sha256 = @{
  'aarch64-unknown-linux-gnu' = 'aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35'
  'x86_64-unknown-linux-gnu'  = '3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43'
  'aarch64-apple-darwin'      = '68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011'
  'x86_64-apple-darwin'       = '8b609d38243c6dd6ddd29bf93d02d886eb507383fe4735b1cde73e66e4de4f29'
  'x86_64-pc-windows-msvc'    = 'f02ebeedf651da468b4de19d31f0609050af74e11be41dc46d82e355cf44f68b'
}

$arch = switch ([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture) {
  'X64' { 'x86_64' }
  'Arm64' { 'aarch64' }
  default { throw "No zizmor $version binary is published for $_" }
}
$os = if ($IsWindows) { 'pc-windows-msvc' } elseif ($IsMacOS) { 'apple-darwin' } else { 'unknown-linux-gnu' }
$platform = "$arch-$os"
if (-not $sha256.ContainsKey($platform)) { throw "No zizmor $version binary is published for $platform" }
$archive = "zizmor-$platform.$(if ($IsWindows) { 'zip' } else { 'tar.gz' })"

$cacheDir = Join-Path ($env:RUNNER_TEMP ?? [System.IO.Path]::GetTempPath()) "zizmor/$version"
$zizmor = Join-Path $cacheDir "zizmor$(if ($IsWindows) { '.exe' })"

if (-not (Test-Path $zizmor)) {
  New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null
  $download = Join-Path $cacheDir $archive
  $url = "https://github.com/zizmorcore/zizmor/releases/download/v$version/$archive"
  Write-Host "Downloading $url"
  Invoke-WebRequest $url -OutFile $download -MaximumRetryCount 3 -RetryIntervalSec 5 -TimeoutSec 300
  $hash = (Get-FileHash $download -Algorithm SHA256).Hash
  if ($hash -ne $sha256[$platform]) {
    Remove-Item $download -Force
    throw "sha256 mismatch for $archive. Expected $($sha256[$platform]), got $hash"
  }
  if ($IsWindows) { Expand-Archive $download -DestinationPath $cacheDir -Force }
  else { tar -xzf $download -C $cacheDir zizmor }
  Remove-Item $download
}

$zizmorArgs = @('--no-progress', '.github/workflows')
if (-not $env:GH_TOKEN) { $zizmorArgs = @('--offline') + $zizmorArgs }

function Write-FindingsSummary {
  $findings = & $zizmor --quiet --format json @zizmorArgs 2>$null | ConvertFrom-Json
  $severityOrder = @{ High = 0; Medium = 1; Low = 2; Informational = 3; Unknown = 4 }
  $codeUrl = "$env:GITHUB_SERVER_URL/$env:GITHUB_REPOSITORY/blob/$env:GITHUB_SHA"

  $lines = @("### zizmor $version", '')
  if (-not $findings) {
    $lines += 'No findings.'
  }
  else {
    $counts = $findings | Group-Object { $_.determinations.severity } |
      Sort-Object { $severityOrder[$_.Name] } |
      ForEach-Object { "$($_.Count) $($_.Name.ToLower())" }
    $lines += "**$(@($findings).Count) findings:** $($counts -join ', ')", ''
    $lines += '| Severity | Audit | Location | Detail |', '| --- | --- | --- | --- |'
    foreach ($finding in ($findings | Sort-Object { $severityOrder[$_.determinations.severity] }, ident)) {
      $location = $finding.locations[0]
      $path = $location.symbolic.key.Local.verbatim_path
      $line = $location.concrete.location.start_point.row + 1
      $detail = "$($finding.desc): $($location.symbolic.annotation)" -replace '\|', '\|'
      $lines += "| $($finding.determinations.severity) | [$($finding.ident)]($($finding.url)) | [$path`:$line]($codeUrl/$path#L$line) | $detail |"
    }
  }
  $lines | Add-Content -Path $env:GITHUB_STEP_SUMMARY
}

Push-Location (Join-Path $PSScriptRoot '..')
try {
  & $zizmor @zizmorArgs
  $exitCode = $LASTEXITCODE

  if ($env:GITHUB_STEP_SUMMARY) { Write-FindingsSummary }

  if ($exitCode -ne 0) { throw "zizmor found problems (exit code $exitCode)" }
  Write-Output "zizmor ${version}: no problems found"
}
finally {
  Pop-Location
}
