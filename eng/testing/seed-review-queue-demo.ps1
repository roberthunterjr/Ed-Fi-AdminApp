# SPDX-License-Identifier: Apache-2.0
# Licensed to the Ed-Fi Alliance under one or more agreements.
# The Ed-Fi Alliance licenses this file to you under the Apache License, Version 2.0.
# See the LICENSE and NOTICES files in the project root for more information.

<#
.SYNOPSIS
    Seeds the Review queue (/certification/queue) with demo runs in a local PostgreSQL container.

.DESCRIPTION
    Test databases only. Creates, when missing, a demo environment, tenant, two teams and two
    ODS, then runs eng/testing/sql/cert-demo-review-queue.pgsql.sql against them with the right
    IDs, which adds eight certification runs covering every status.

    Safe to repeat for the base data, but the demo script fails (and writes nothing) when the
    two data stores already have open runs, so remove those runs first.

.PARAMETER Container
    Name of the PostgreSQL container that holds the Admin App database.

.PARAMETER Database
    Admin App database name.

.PARAMETER User
    PostgreSQL user.

.EXAMPLE
    pwsh ./eng/testing/seed-review-queue-demo.ps1
#>
[CmdletBinding()]
param(
    [string]$Container = 'edfiadminapp-postgres',
    [string]$Database = 'sbaa',
    [string]$User = 'postgres'
)

$ErrorActionPreference = 'Stop'

$demoScript = Join-Path $PSScriptRoot 'sql/cert-demo-review-queue.pgsql.sql'
$workDir = Join-Path ([System.IO.Path]::GetTempPath()) "review-queue-demo-$([guid]::NewGuid().ToString('N'))"

function Invoke-PsqlFile {
    param([string]$Sql, [string]$Name, [switch]$Quiet)

    $localPath = Join-Path $workDir $Name
    # psql reads LF and UTF-8 without BOM.
    [System.IO.File]::WriteAllText($localPath, $Sql.Replace("`r`n", "`n"), [System.Text.UTF8Encoding]::new($false))
    docker cp $localPath "${Container}:/tmp/$Name" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "docker cp failed for $Name" }

    $output = docker exec $Container psql -U $User -d $Database -v ON_ERROR_STOP=1 -At -f "/tmp/$Name" 2>&1
    if ($LASTEXITCODE -ne 0) { throw "psql failed for ${Name}:`n$($output -join "`n")" }
    if (-not $Quiet) { $output | ForEach-Object { Write-Host $_ } }
    return $output
}

if (-not (Test-Path $demoScript)) { throw "Demo script not found: $demoScript" }

$running = docker ps --filter "name=^${Container}$" --format '{{.Names}}'
if ($running -ne $Container) {
    throw "Container '$Container' is not running. Start the stack first, or pass -Container."
}

New-Item -ItemType Directory -Path $workDir | Out-Null
try {
    Write-Host "Checking prerequisites in $Database..."
    $catalogs = Invoke-PsqlFile -Quiet -Name 'check.sql' -Sql 'SELECT count(*) FROM cert.catalog_version WHERE "isActive";'
    if ([int]($catalogs | Select-Object -Last 1) -lt 1) {
        throw 'No active certification catalog (cert.catalog_version). Start the API once so migrations and the catalog load run.'
    }

    Write-Host 'Creating base data when missing...'
    $baseSql = @'
INSERT INTO sb_environment (name, "envLabel")
SELECT 'Demo environment', 'demo'
WHERE NOT EXISTS (SELECT 1 FROM sb_environment WHERE name = 'Demo environment');

INSERT INTO edfi_tenant (name, "sbEnvironmentId")
SELECT 'tenant1', e.id FROM sb_environment e
WHERE e.name = 'Demo environment'
  AND NOT EXISTS (SELECT 1 FROM edfi_tenant t WHERE t.name = 'tenant1' AND t."sbEnvironmentId" = e.id);

INSERT INTO team (name)
SELECT v.name FROM (VALUES ('Demo vendor A'), ('Demo vendor B')) v(name)
WHERE NOT EXISTS (SELECT 1 FROM team t WHERE t.name = v.name);

INSERT INTO ods ("edfiTenantId", "dbName", "sbEnvironmentId", "odsInstanceName")
SELECT t.id, v.name, t."sbEnvironmentId", v.name
FROM edfi_tenant t
JOIN sb_environment e ON e.id = t."sbEnvironmentId" AND e.name = 'Demo environment'
CROSS JOIN (VALUES ('EdFi_Ods_Demo_A'), ('EdFi_Ods_Demo_B')) v(name)
WHERE t.name = 'tenant1'
  AND NOT EXISTS (SELECT 1 FROM ods o WHERE o."dbName" = v.name AND o."edfiTenantId" = t.id);

SELECT concat_ws(',',
  (SELECT id FROM team WHERE name = 'Demo vendor A'),
  (SELECT id FROM team WHERE name = 'Demo vendor B'),
  t.id,
  (SELECT id FROM ods WHERE "dbName" = 'EdFi_Ods_Demo_A' AND "edfiTenantId" = t.id),
  (SELECT id FROM ods WHERE "dbName" = 'EdFi_Ods_Demo_B' AND "edfiTenantId" = t.id))
FROM edfi_tenant t
JOIN sb_environment e ON e.id = t."sbEnvironmentId" AND e.name = 'Demo environment'
WHERE t.name = 'tenant1';
'@
    $ids = (Invoke-PsqlFile -Quiet -Name 'base.sql' -Sql $baseSql | Select-Object -Last 1) -split ','
    if ($ids.Count -ne 5) { throw "Could not resolve the demo IDs (got: $($ids -join ','))." }
    $teamA, $teamB, $tenant, $odsA, $odsB = $ids
    Write-Host "  teams $teamA/$teamB, tenant $tenant, ods $odsA/$odsB"

    Write-Host 'Running the review queue demo script...'
    $demoSql = Get-Content -Raw $demoScript
    $values = @{
        team_a_id        = $teamA
        edfi_tenant_a_id = $tenant
        ods_a_id         = $odsA
        team_b_id        = $teamB
        edfi_tenant_b_id = $tenant
        ods_b_id         = $odsB
    }
    foreach ($name in $values.Keys) {
        $pattern = "\d+(\s+AS\s+$name\b)"
        if ($demoSql -notmatch $pattern) { throw "Parameter $name not found in $demoScript" }
        $demoSql = [regex]::Replace($demoSql, $pattern, "$($values[$name])`$1")
    }
    Invoke-PsqlFile -Name 'demo.sql' -Sql $demoSql | Out-Null

    Write-Host ''
    Write-Host 'Done. Open /certification/queue as a global admin with certification:read and certification:review.'
}
finally {
    docker exec $Container rm -f /tmp/check.sql /tmp/base.sql /tmp/demo.sql 2>&1 | Out-Null
    Remove-Item -Recurse -Force $workDir -ErrorAction SilentlyContinue
}
