param([switch]$PrepareOnly)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$serviceName = 'Workspace'
$serviceDirectory = Join-Path $projectRoot '.local\windows-service'
$wrapperPath = Join-Path $serviceDirectory 'Workspace.exe'
$logDirectory = Join-Path $serviceDirectory 'logs'
$wrapperHash = 'B5066B7BBDFBA1293E5D15CDA3CAAEA88FBEAB35BD5B38C41C913D492AADFC4F'

if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
    throw 'Workspace is already installed. Use Restart-Service Workspace from an administrator PowerShell.'
}
if (-not $PrepareOnly) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Open PowerShell as Administrator and run this script again.'
    }
}

$sourceNode = (Get-Command node.exe -ErrorAction Stop).Source
$sourceNpm = Join-Path (Split-Path -Parent $sourceNode) 'node_modules\npm'
foreach ($requiredPath in @((Join-Path $sourceNpm 'bin\npm-cli.js'), (Join-Path $projectRoot '.env'), (Join-Path $projectRoot 'node_modules'))) {
    if (-not (Test-Path -LiteralPath $requiredPath)) {
        throw "Missing $requiredPath. Install dependencies and configure .env before installing the service."
    }
}

New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
# Keep the runtime outside user profiles so services work with NVM installations.
$nodeDirectory = Join-Path $serviceDirectory 'runtime'
$nodePath = Join-Path $nodeDirectory 'node.exe'
$runtimeNpm = Join-Path $nodeDirectory 'node_modules\npm'
$npmPath = Join-Path $runtimeNpm 'bin\npm-cli.js'
New-Item -ItemType Directory -Path $runtimeNpm -Force | Out-Null
Copy-Item -LiteralPath $sourceNode -Destination $nodePath -Force
Copy-Item -Path (Join-Path $sourceNpm '*') -Destination $runtimeNpm -Recurse -Force
foreach ($shim in @('npm', 'npm.cmd', 'npx', 'npx.cmd')) {
    Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $sourceNode) $shim) -Destination (Join-Path $nodeDirectory $shim) -Force
}
if (-not (Test-Path -LiteralPath $wrapperPath)) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW.NET461.exe' -OutFile $wrapperPath
}
if ((Get-FileHash -LiteralPath $wrapperPath -Algorithm SHA256).Hash -ne $wrapperHash) {
    throw 'WinSW checksum does not match the pinned official 2.12.0 release. The service was not installed.'
}

function Escape-Xml([string]$Value) { [Security.SecurityElement]::Escape($Value) }
$configuration = @"
<service>
  <id>Workspace</id>
  <name>Workspace</name>
  <description>Workspace candidate management application. Builds changed source and applies database migrations on startup.</description>
  <executable>$(Escape-Xml $nodePath)</executable>
  <arguments>&quot;$(Escape-Xml $npmPath)&quot; start</arguments>
  <workingdirectory>$(Escape-Xml $projectRoot)</workingdirectory>
  <env name="PATH" value="$(Escape-Xml $nodeDirectory);%PATH%" />
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <serviceaccount>
    <domain>NT AUTHORITY</domain>
    <user>LocalService</user>
  </serviceaccount>
  <logpath>$(Escape-Xml $logDirectory)</logpath>
  <log mode="roll" />
  <stoptimeout>20 sec</stoptimeout>
  <onfailure action="restart" delay="15 sec" />
  <resetfailure>1 hour</resetfailure>
</service>
"@
[IO.File]::WriteAllText((Join-Path $serviceDirectory 'Workspace.xml'), $configuration, (New-Object Text.UTF8Encoding($false)))
if ($PrepareOnly) {
    Write-Output "Prepared service configuration: $serviceDirectory\Workspace.xml"
    return
}

# Give the low-privilege service account access to its own logs.
& icacls.exe $logDirectory /grant '*S-1-5-19:(OI)(CI)(M)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant LocalService access to the log directory.' }
# The dedicated runtime needs read and execute access only.
& icacls.exe $nodeDirectory /grant '*S-1-5-19:(OI)(CI)(RX)' | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not grant LocalService read and execute access to Node.js.' }
& $wrapperPath install
if ($LASTEXITCODE -ne 0) { throw 'WinSW could not install the Workspace service.' }
Write-Output 'Installed Workspace. Stop any standalone instance, then run Start-Service Workspace.'
