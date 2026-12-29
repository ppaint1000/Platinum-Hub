// The two scripts for the office server (Windows Server 2008 R2, so
// PowerShell 2.0). Setup is run once on the server as an administrator:
//   iex (New-Object Net.WebClient).DownloadString('<hub>/api/cron/server-files/setup')
// It finds the folder behind T:, makes the key, saves the collector and
// schedules it hourly. The collector only ever ADDS files: it never changes,
// replaces or deletes anything already in the folder.
export const serverSetupScript = (hub: string) => `$ErrorActionPreference = 'Stop'
$home2 = 'C:\\PlatinumHub'
if (-not (Test-Path $home2)) { New-Item -ItemType Directory $home2 | Out-Null }
$t = Get-WmiObject Win32_LogicalDisk -Filter "DeviceID='T:'"
if (-not $t) { throw 'There is no T: drive here.' }
$root = 'T:'
if ($t.ProviderName) {
  $share = $t.ProviderName.Split('\\')[3]
  $s = Get-WmiObject Win32_Share | Where-Object { $_.Name -eq $share }
  if (-not $s) { throw 'T: is not on this computer - run this on the server itself.' }
  $root = $s.Path
}
$target = $root.TrimEnd('\\') + '\\Platinum Painters\\1 Time Sheets'
if (-not (Test-Path $target)) { throw "Can't find $target" }
[IO.File]::WriteAllText("$home2\\folder.txt", $target)
if (-not (Test-Path "$home2\\key.txt")) {
  $b = New-Object byte[] 32
  (New-Object Security.Cryptography.RNGCryptoServiceProvider).GetBytes($b)
  [IO.File]::WriteAllText("$home2\\key.txt", ([BitConverter]::ToString($b) -replace '-', ''))
}
$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
icacls $home2 /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' "$($me):(OI)(CI)F" | Out-Null
$collector = @'
${collector(hub)}
'@
[IO.File]::WriteAllText("$home2\\collect.ps1", $collector)
schtasks /create /f /tn "Platinum Hub timesheets" /sc hourly /ru SYSTEM /tr "powershell -NoProfile -ExecutionPolicy Bypass -File $home2\\collect.ps1" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The hourly task could not be created.' }
Write-Host "Saving to: $target"
powershell -NoProfile -ExecutionPolicy Bypass -File "$home2\\collect.ps1"
`

const collector = (hub: string) => `$ErrorActionPreference = 'Stop'
$here = 'C:\\PlatinumHub'
function Say($m) { Write-Host $m; Add-Content "$here\\log.txt" ((Get-Date -Format 'yyyy-MM-dd HH:mm') + '  ' + $m) }
try {
  [Net.ServicePointManager]::SecurityProtocol = [Enum]::ToObject([Net.SecurityProtocolType], 3072)
  $target = [IO.File]::ReadAllText("$here\\folder.txt")
  if (-not (Test-Path $target)) { throw "Can't find $target" }
  if ((Test-Path "$here\\log.txt") -and (Get-Item "$here\\log.txt").Length -gt 500kb) { Move-Item "$here\\log.txt" "$here\\log-old.txt" -Force }
  $done = @{}
  if (Test-Path "$here\\done.txt") { Get-Content "$here\\done.txt" | ForEach-Object { $done[$_] = 1 } }
  $web = New-Object Net.WebClient
  $web.Encoding = [Text.Encoding]::UTF8
  $web.Headers.Add('x-server-key', [IO.File]::ReadAllText("$here\\key.txt"))
  $web.Headers.Add('x-server-name', $env:COMPUTERNAME)
  $lines = $web.DownloadString('${hub}/api/cron/server-files') -split "\`n"
  if ($lines[0] -ne 'OK') { Say $lines[0]; exit }
  $saved = 0
  foreach ($line in $lines[1..$lines.Length]) {
    if (-not $line) { continue }
    $id, $folder, $name, $url = $line -split "\`t"
    if ($done[$id]) { continue }
    if ($folder -notmatch '^Week ending \\d\\d-\\d\\d-\\d{4}$') { continue }
    if ($name -match '[\\\\/:*?"<>|]' -or $name -notmatch '\\.(jpe?g|png|gif|webp|hei[cf]|pdf)$') { continue }
    if ($url -notmatch '^https://') { continue }
    $dir = Join-Path $target $folder
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory $dir | Out-Null }
    $tmp = "$here\\download.tmp"
    (New-Object Net.WebClient).DownloadFile($url, $tmp)
    $stem = [IO.Path]::GetFileNameWithoutExtension($name); $ext = [IO.Path]::GetExtension($name)
    $to = Join-Path $dir $name; $n = 2; $same = $false
    while (Test-Path -LiteralPath $to) {
      if ((Get-Item -LiteralPath $to).Length -eq (Get-Item $tmp).Length) { $same = $true; break }
      $to = Join-Path $dir "$stem ($n)$ext"; $n++
    }
    if ($same) { Remove-Item $tmp } else { [IO.File]::Copy($tmp, $to); Remove-Item $tmp; $saved++; Say "Saved $folder\\$name" }
    Add-Content "$here\\done.txt" $id
  }
  Say "Checked the Hub: $saved new."
} catch { Say ('Problem: ' + $_.Exception.Message) }`
