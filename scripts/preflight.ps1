#Requires -Version 7.0
<#
.SYNOPSIS
    Cross-platform PowerShell 7 preflight for the Contoso Copilot x IQ Evaluation Accelerator.
.DESCRIPTION
    Separates offline tool/schema/hygiene checks from optional read-only cloud checks (-CheckCloud).
    Never prints secrets or tokens and never opens private MSAL token caches.
#>
[CmdletBinding()]
param(
    [switch]$CheckCloud,
    [switch]$EnvOnly,
    [string]$ExpectedTenantId = "",
    [string]$ExpectedWorkspace = "",
    [string]$EnvDir = "env",
    [string]$AgentId = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Results = [System.Collections.Generic.List[object]]::new()
$FailedRequired = 0

function Add-Check {
    param(
        [string]$Name,
        [string]$Scope,
        [ValidateSet("PASS", "WARN", "FAIL", "SKIP")][string]$Status,
        [string]$Detail,
        [bool]$Required = $true
    )
    $Results.Add([pscustomobject]@{
        Check  = $Name
        Scope  = $Scope
        Status = $Status
        Detail = $Detail
    })
    if ($Required -and $Status -eq "FAIL") {
        $script:FailedRequired++
    }
}

function Read-DotEnvKeys {
    param([string]$FilePath)
    $map = @{}
    if (-not (Test-Path -LiteralPath $FilePath -PathType Leaf)) {
        return $map
    }
    foreach ($rawLine in (Get-Content -LiteralPath $FilePath -Encoding utf8)) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith("#")) { continue }
        if ($line.StartsWith("export ")) { $line = $line.Substring(7).TrimStart() }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }
        $key = $line.Substring(0, $idx).Trim()
        $val = $line.Substring($idx + 1).Trim()
        if ($val.Length -ge 2 -and (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'")))) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        $map[$key] = $val
    }
    return $map
}

function Resolve-RunevalsBinary {
    $cmd = Get-Command runevals -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Resolve-PythonBinary {
    $venvWin = Join-Path $RepoRoot ".venv\Scripts\python.exe"
    $venvPosix = Join-Path $RepoRoot ".venv/bin/python"
    if (Test-Path -LiteralPath $venvWin -PathType Leaf) { return $venvWin }
    if (Test-Path -LiteralPath $venvPosix -PathType Leaf) { return $venvPosix }
    foreach ($cand in @("python3", "python")) {
        $cmd = Get-Command $cand -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    return $null
}

# --- 1. Offline Tool, Schema & Hygiene Checks ---

if (-not $EnvOnly) {
# Node.js
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Add-Check -Name "Node.js" -Scope "offline" -Status "FAIL" -Detail "node not found on PATH (install Node.js >= 20; 24.15+ recommended)"
} else {
    $nodeVerRaw = (& $nodeCmd.Source -v 2>&1 | Out-String).Trim()
    if ($nodeVerRaw -match '^v?(\d+)\.(\d+)\.(\d+)') {
        $major = [int]$Matches[1]
        if ($major -ge 20) {
            $note = if ($major -lt 24) { " (24.15+ recommended)" } else { "" }
            Add-Check -Name "Node.js" -Scope "offline" -Status "PASS" -Detail "$nodeVerRaw$note"
        } else {
            Add-Check -Name "Node.js" -Scope "offline" -Status "FAIL" -Detail "$nodeVerRaw is unsupported; require Node.js >= 20"
        }
    } else {
        Add-Check -Name "Node.js" -Scope "offline" -Status "FAIL" -Detail "Unable to parse version from: $nodeVerRaw"
    }
}

# Evaluations CLI v2 (runevals --version, fail unless major == 2)
$runevalsBin = Resolve-RunevalsBinary
if (-not $runevalsBin) {
    Add-Check -Name "runevals CLI v2" -Scope "offline" -Status "FAIL" -Detail "runevals not found on PATH. Install: npm install -g @microsoft/m365-copilot-eval@preview"
} else {
    $rvOut = (& $runevalsBin --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        Add-Check -Name "runevals CLI v2" -Scope "offline" -Status "FAIL" -Detail "runevals --version exited $LASTEXITCODE"
    } elseif ($rvOut -match 'v?(\d+)\.(\d+)\.(\d+)(?:-[A-Za-z0-9._-]+)?') {
        $rvMajor = [int]$Matches[1]
        $rvFull = $Matches[0].TrimStart("v")
        if ($rvMajor -eq 2) {
            Add-Check -Name "runevals CLI v2" -Scope "offline" -Status "PASS" -Detail "v$rvFull ($runevalsBin)"
        } else {
            Add-Check -Name "runevals CLI v2" -Scope "offline" -Status "FAIL" -Detail "Found v$rvFull (major=$rvMajor); major version 2 is required (@microsoft/m365-copilot-eval@preview)"
        }
    } else {
        Add-Check -Name "runevals CLI v2" -Scope "offline" -Status "FAIL" -Detail "Could not parse SemVer from runevals --version output: $rvOut"
    }
}

# EULA acceptance (read-only check on eula-acceptance.json; never touches token_cache.bin)
$eulaPath = Join-Path ([Environment]::GetFolderPath("UserProfile")) ".m365-copilot-agent-evals\eula-acceptance.json"
if (Test-Path -LiteralPath $eulaPath -PathType Leaf) {
    try {
        $eulaObj = Get-Content -LiteralPath $eulaPath -Raw -Encoding utf8 | ConvertFrom-Json -AsHashtable
        if ($eulaObj -and $eulaObj.Count -gt 0) {
            Add-Check -Name "CLI EULA" -Scope "offline" -Status "PASS" -Detail "Accepted ($eulaPath)"
        } else {
            Add-Check -Name "CLI EULA" -Scope "offline" -Status "FAIL" -Detail "Empty EULA file; run: runevals accept-eula"
        }
    } catch {
        Add-Check -Name "CLI EULA" -Scope "offline" -Status "FAIL" -Detail "Malformed EULA JSON; run: runevals accept-eula"
    }
} else {
    Add-Check -Name "CLI EULA" -Scope "offline" -Status "FAIL" -Detail "Not accepted ($eulaPath missing); run: runevals accept-eula"
}

# Python & jsonschema
$pythonBin = Resolve-PythonBinary
if (-not $pythonBin) {
    Add-Check -Name "Python 3.11+" -Scope "offline" -Status "FAIL" -Detail "python / python3 not found on PATH or .venv"
} else {
    $pyVer = (& $pythonBin --version 2>&1 | Out-String).Trim()
    if ($pyVer -match 'Python\s+(\d+)\.(\d+)') {
        $pyMaj = [int]$Matches[1]
        $pyMin = [int]$Matches[2]
        if (($pyMaj -gt 3) -or ($pyMaj -eq 3 -and $pyMin -ge 11)) {
            Add-Check -Name "Python 3.11+" -Scope "offline" -Status "PASS" -Detail "$pyVer ($pythonBin)"
        } else {
            Add-Check -Name "Python 3.11+" -Scope "offline" -Status "FAIL" -Detail "$pyVer is older than 3.11"
        }
    } else {
        Add-Check -Name "Python 3.11+" -Scope "offline" -Status "WARN" -Detail "Unrecognized output: $pyVer" -Required $false
    }
    $null = & $pythonBin -c "import jsonschema" 2>&1
    if ($LASTEXITCODE -eq 0) {
        Add-Check -Name "Python jsonschema" -Scope "offline" -Status "PASS" -Detail "Installed"
    } else {
        Add-Check -Name "Python jsonschema" -Scope "offline" -Status "WARN" -Detail "Not installed in $pythonBin (install: pip install jsonschema)" -Required $false
    }
}

# Local eval datasets & pinned schema
$schemaPath = Join-Path $RepoRoot "scripts\schemas\eval-document-v2.1.0.schema.json"
if (Test-Path -LiteralPath $schemaPath -PathType Leaf) {
    Add-Check -Name "Pinned v2.1.0 Schema" -Scope "offline" -Status "PASS" -Detail "scripts/schemas/eval-document-v2.1.0.schema.json"
} else {
    Add-Check -Name "Pinned v2.1.0 Schema" -Scope "offline" -Status "FAIL" -Detail "Missing $schemaPath"
}

$goldenPath = Join-Path $RepoRoot "evals\golden_questions.csv"
$evalJsons = @(Get-ChildItem -Path (Join-Path $RepoRoot "evals") -Filter "*.json" -File -ErrorAction SilentlyContinue)
if ((Test-Path -LiteralPath $goldenPath -PathType Leaf) -and $evalJsons.Count -gt 0) {
    Add-Check -Name "Local Eval Datasets" -Scope "offline" -Status "PASS" -Detail "golden_questions.csv + $($evalJsons.Count) eval JSON file(s)"
} else {
    Add-Check -Name "Local Eval Datasets" -Scope "offline" -Status "FAIL" -Detail "Missing evals/golden_questions.csv or evals/*.json"
}
} # end if (-not $EnvOnly)

# Chat environment isolation check: inherited process env + all auto-loaded dotenv layers for Chat
$envRoot = if ([System.IO.Path]::IsPathRooted($EnvDir)) { $EnvDir } else { Join-Path $RepoRoot $EnvDir }
$agentKeys = @("M365_AGENT_ID", "AGENT_ID", "M365_TITLE_ID")

$chatDotEnvFiles = @(
    @{ Label = "$EnvDir/.env.chat"; Path = (Join-Path $envRoot ".env.chat") },
    @{ Label = "$EnvDir/.env.chat.user"; Path = (Join-Path $envRoot ".env.chat.user") },
    @{ Label = "$EnvDir/.env.local"; Path = (Join-Path $envRoot ".env.local") },
    @{ Label = "$EnvDir/.env.local.user"; Path = (Join-Path $envRoot ".env.local.user") },
    @{ Label = ".env"; Path = (Join-Path $RepoRoot ".env") },
    @{ Label = ".env.local"; Path = (Join-Path $RepoRoot ".env.local") },
    @{ Label = ".env.local.user"; Path = (Join-Path $RepoRoot ".env.local.user") }
)
$chatLeakKeys = [System.Collections.Generic.List[string]]::new()
foreach ($k in $agentKeys) {
    $envVal = [Environment]::GetEnvironmentVariable($k)
    if (-not [string]::IsNullOrWhiteSpace($envVal)) {
        $chatLeakKeys.Add("process-env:$k")
    }
}
foreach ($entry in $chatDotEnvFiles) {
    $vars = Read-DotEnvKeys -FilePath $entry.Path
    foreach ($k in $agentKeys) {
        if ($vars.ContainsKey($k) -and -not [string]::IsNullOrWhiteSpace($vars[$k])) {
            $chatLeakKeys.Add("$($entry.Label):$k")
        }
    }
}
if ($chatLeakKeys.Count -gt 0) {
    Add-Check -Name "Chat Env Isolation" -Scope "offline" -Status "FAIL" -Detail "Remove agent ID keys (M365_AGENT_ID/AGENT_ID/M365_TITLE_ID) from the shell environment and all auto-loaded Chat dotenv layers: $($chatLeakKeys -join ', ')"
} else {
    Add-Check -Name "Chat Env Isolation" -Scope "offline" -Status "PASS" -Detail "No inherited or auto-loaded M365_AGENT_ID/AGENT_ID/M365_TITLE_ID for Chat (agent-only .env.agent stays isolated)"
}

# Agent ID resolution check (isolated agent-only env or explicit -AgentId): resolve BEFORE checking blanks/placeholders and reject conflicts
$agentEnvFiles = @(
    (Join-Path $envRoot ".env.agent"),
    (Join-Path $envRoot ".env.agent.user")
)
$hasAgentEnvFile = @($agentEnvFiles | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }).Count -gt 0
$explicitAgentId = ($AgentId ?? "").Trim()
if ($hasAgentEnvFile -or $explicitAgentId) {
    $resolvedIds = [System.Collections.Generic.List[string]]::new()
    foreach ($af in $agentEnvFiles) {
        $aVars = Read-DotEnvKeys -FilePath $af
        foreach ($k in $agentKeys) {
            if ($aVars.ContainsKey($k) -and -not [string]::IsNullOrWhiteSpace($aVars[$k])) {
                $v = $aVars[$k].Trim()
                if (-not $resolvedIds.Contains($v)) { $resolvedIds.Add($v) }
            }
        }
    }
    if ($explicitAgentId -and (-not $resolvedIds.Contains($explicitAgentId))) {
        $resolvedIds.Add($explicitAgentId)
    }
    if ($resolvedIds.Count -eq 0) {
        Add-Check -Name "Agent ID Config" -Scope "offline" -Status "FAIL" -Detail "Agent env file exists in $EnvDir but defines no M365_AGENT_ID (and -AgentId was empty)"
    } elseif ($resolvedIds.Count -gt 1) {
        Add-Check -Name "Agent ID Config" -Scope "offline" -Status "FAIL" -Detail "Conflicting agent IDs found across -AgentId and $EnvDir/.env.agent{,.user}; resolve to one deployed ID"
    } else {
        $effectiveId = $resolvedIds[0]
        if ($effectiveId -match '<|>' -or $effectiveId -match 'your-agent|placeholder') {
            Add-Check -Name "Agent ID Config" -Scope "offline" -Status "FAIL" -Detail "Unresolved placeholder agent ID in $EnvDir/.env.agent or -AgentId; set your deployed agent ID"
        } else {
            Add-Check -Name "Agent ID Config" -Scope "offline" -Status "PASS" -Detail "Resolved non-placeholder deployed agent ID from isolated agent config"
        }
    }
} else {
    Add-Check -Name "Agent ID Config" -Scope "offline" -Status "SKIP" -Detail "No $EnvDir/.env.agent or -AgentId provided (create from env/.env.agent.example before agent runs)" -Required $false
}

# --- 2. Optional Read-Only Cloud Checks (-CheckCloud) ---

if ($CheckCloud) {
    # Fabric CLI auth status
    $fabCmd = Get-Command fab -ErrorAction SilentlyContinue
    if (-not $fabCmd) {
        Add-Check -Name "Fabric CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "fab not found on PATH (install: pip install ms-fabric-cli)"
    } else {
        $null = & $fabCmd.Source auth status 2>&1
        if ($LASTEXITCODE -eq 0) {
            Add-Check -Name "Fabric CLI Auth" -Scope "cloud" -Status "PASS" -Detail "Authenticated (`fab auth status`)"
            if ($ExpectedWorkspace) {
                $wsPath = if ($ExpectedWorkspace.EndsWith(".Workspace")) { $ExpectedWorkspace } else { "$ExpectedWorkspace.Workspace" }
                $null = & $fabCmd.Source exists $wsPath 2>&1
                if ($LASTEXITCODE -eq 0) {
                    Add-Check -Name "Fabric Workspace" -Scope "cloud" -Status "PASS" -Detail "Accessible: $wsPath"
                } else {
                    Add-Check -Name "Fabric Workspace" -Scope "cloud" -Status "FAIL" -Detail "Not found or no access: $wsPath"
                }
            }
        } else {
            Add-Check -Name "Fabric CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "Not authenticated; run: fab auth login"
        }
    }

    # Azure CLI account (read-only metadata; never prints tokens or keys)
    $azCmd = Get-Command az -ErrorAction SilentlyContinue
    if (-not $azCmd) {
        Add-Check -Name "Azure CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "az not found on PATH"
    } else {
        $azRaw = (& $azCmd.Source account show --query "{name:name, tenantId:tenantId, state:state}" -o json 2>&1 | Out-String).Trim()
        if ($LASTEXITCODE -ne 0) {
            Add-Check -Name "Azure CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "Not signed in; run: az login"
        } else {
            try {
                $azInfo = $azRaw | ConvertFrom-Json
                if ($ExpectedTenantId -and ($azInfo.tenantId -ne $ExpectedTenantId)) {
                    Add-Check -Name "Azure CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "Active tenant differs from -ExpectedTenantId (state=$($azInfo.state))"
                } else {
                    Add-Check -Name "Azure CLI Auth" -Scope "cloud" -Status "PASS" -Detail "Signed in (state=$($azInfo.state))"
                }
            } catch {
                Add-Check -Name "Azure CLI Auth" -Scope "cloud" -Status "FAIL" -Detail "Failed to parse az account show JSON"
            }
        }
    }

    # Foundry endpoint config presence (host only, never prints keys/secrets)
    $foundryVars = @{}
    foreach ($fname in @(".env.dev", ".env.agent", ".env.chat")) {
        $parsed = Read-DotEnvKeys -FilePath (Join-Path $envRoot $fname)
        foreach ($kv in $parsed.GetEnumerator()) {
            if (-not [string]::IsNullOrWhiteSpace($kv.Value)) {
                $foundryVars[$kv.Key] = $kv.Value
            }
        }
    }
    $projEp = if ($env:AZURE_AI_PROJECT_ENDPOINT) { $env:AZURE_AI_PROJECT_ENDPOINT } elseif ($foundryVars.ContainsKey("AZURE_AI_PROJECT_ENDPOINT")) { $foundryVars["AZURE_AI_PROJECT_ENDPOINT"] } else { "" }
    if ($projEp -and ($projEp -notmatch '<|>')) {
        try {
            $uri = [System.Uri]$projEp
            Add-Check -Name "Foundry Endpoint Config" -Scope "cloud" -Status "PASS" -Detail "Configured (host=$($uri.Host))"
        } catch {
            Add-Check -Name "Foundry Endpoint Config" -Scope "cloud" -Status "WARN" -Detail "AZURE_AI_PROJECT_ENDPOINT is not a valid URI" -Required $false
        }
    } else {
        Add-Check -Name "Foundry Endpoint Config" -Scope "cloud" -Status "WARN" -Detail "AZURE_AI_PROJECT_ENDPOINT not configured (required only for --judge-backend azure)" -Required $false
    }
} else {
    Add-Check -Name "Cloud Checks" -Scope "cloud" -Status "SKIP" -Detail "Re-run with -CheckCloud to verify fab auth, az account, workspace, and Foundry config" -Required $false
}

$Results | Format-Table -AutoSize

if ($FailedRequired -gt 0) {
    Write-Error "Preflight failed with $FailedRequired required check failure(s)."
    exit 1
}

Write-Output "Preflight succeeded (0 required failures)."
exit 0
