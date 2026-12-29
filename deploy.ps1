<#
  Build, install and launch tvSpritz on the TV stick over Wi-Fi ADB.
  Usage:  .\deploy.ps1 -Ip 192.168.1.50 [-NoBuild]
#>
param(
    [Parameter(Mandatory = $true)][string]$Ip,
    [int]$Port = 5555,
    [switch]$NoBuild
)
$ErrorActionPreference = 'Stop'
# accept the address as shown on the TV (http://<ip>:8080); adb uses its own port
$Ip = $Ip -replace '^https?://', '' -replace '[:/].*$', ''
if (-not $env:JAVA_HOME) {
    $jdk = Get-ChildItem "$env:LOCALAPPDATA\jdk17", 'C:\Program Files\Microsoft' -Directory -Filter 'jdk-17*' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($jdk) { $env:JAVA_HOME = $jdk.FullName }
}
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'

if (-not $NoBuild) {
    & "$PSScriptRoot\gradlew.bat" -p $PSScriptRoot assembleDebug
    if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
}
$apk = Join-Path $PSScriptRoot 'app\build\outputs\apk\debug\app-debug.apk'
$target = "${Ip}:${Port}"
& $adb connect $target
& $adb -s $target install -r $apk
if ($LASTEXITCODE -ne 0) { throw 'Install failed (accept the debugging prompt on the TV, then retry)' }
& $adb -s $target shell am start -n com.tvspritz/.MainActivity
Write-Host ""
# 8080 may be taken by another app on the stick, so ask which port it settled on
Start-Sleep -Seconds 4
$prefs = (& $adb -s $target shell run-as com.tvspritz cat shared_prefs/tvspritz.xml) -join ' '
if ($prefs -match 'name="port" value="(\d+)"') {
    Write-Host "Done. On the iPad open:  http://${Ip}:$($Matches[1])" -ForegroundColor Green
} else {
    Write-Host "Installed. On the iPad open the address shown on the TV." -ForegroundColor Yellow
}
