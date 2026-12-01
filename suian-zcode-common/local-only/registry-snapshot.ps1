# 注册表快照与写回（K33）：同用户隔离验收前后，备份、核对并恢复当前用户的 ZCode 协议与右键菜单注册。
# 快照（-Out）：在预先限定的子树内全量导出键、值名（含默认值）、类型与原始数据，不按内容筛选；
#   -Needle 只在摘要里统计匹配项，用于定位关注项，不影响快照内容，也不作为恢复判据。
# 写回（-Apply <diff.json>）：只处理差异文件中的"改动"项，写回前核对当前值仍等于事后快照记录，
#   否则跳过并报告；新增与删除的值只计数报告，不自动删除或重建。比较逻辑见 registry-diff.mjs。
param(
  [string]$Out,
  [string[]]$Root = @(),
  [string]$Apply,
  [string[]]$Needle = @()
)
$ErrorActionPreference = 'Stop'
trap { [Console]::Error.WriteLine('registry-snapshot: ' + $_.Exception.Message + ' (line ' + $_.InvocationInfo.ScriptLineNumber + ')'); exit 1 }

# 副本会改写的注册项所在子树；深度限制覆盖协议命令（zcode\shell\open\command）与右键菜单的 command 子键。
$defaultRoots = @(
  @{ sub = 'Software\Classes\zcode'; depth = 6 },
  @{ sub = 'Software\Classes\Directory\shell'; depth = 5 },
  @{ sub = 'Software\Classes\Directory\Background\shell'; depth = 5 },
  @{ sub = 'Software\Classes\Directory\LibraryFolder\Background\shell'; depth = 5 },
  @{ sub = 'Software\Classes\Drive\shell'; depth = 5 },
  @{ sub = 'Software\Classes\*\shell'; depth = 5 },
  @{ sub = 'Software\Classes\Applications'; depth = 4 },
  @{ sub = 'Software\Classes\CLSID'; depth = 4 },
  @{ sub = 'Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache'; depth = 1 },
  @{ sub = 'Software\RegisteredApplications'; depth = 2 },
  @{ sub = 'Software\Clients'; depth = 6 },
  @{ sub = 'Software\Microsoft\Windows\CurrentVersion\App Paths'; depth = 2 },
  @{ sub = 'Software\Microsoft\Windows\CurrentVersion\Uninstall'; depth = 2 }
)

function Resolve-Roots([string[]]$specs) {
  $list = New-Object System.Collections.Generic.List[object]
  if ($specs.Count -eq 0) { foreach ($r in $defaultRoots) { $list.Add($r) }; return $list.ToArray() }
  foreach ($spec in $specs) {
    if ($spec -match '^(.*):(\d+)$') { $list.Add(@{ sub = $Matches[1].TrimEnd('\'); depth = [int]$Matches[2] }) }
    else { $list.Add(@{ sub = $spec.TrimEnd('\'); depth = 6 }) }
  }
  return $list.ToArray()
}

# 原始数据：不展开环境变量；二进制与多字符串转成 JSON 数组，其余保持字符串或数字。
function Read-Value($key, [string]$name) {
  $kind = $key.GetValueKind($name)
  $raw = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $data = $raw
  if ($raw -is [System.Array]) {
    $items = New-Object System.Collections.Generic.List[object]
    foreach ($item in $raw) { if ($item -is [byte]) { $items.Add([int]$item) } else { $items.Add([string]$item) } }
    $data = $items.ToArray()
  }
  return [ordered]@{ type = $kind.ToString(); data = $data }
}

function Collect($key, [string]$path, [int]$depth, [int]$maxDepth, $acc) {
  foreach ($name in $key.GetValueNames()) {
    $value = Read-Value $key $name
    $acc.Add([ordered]@{ key = $path; name = $name; type = $value.type; data = $value.data })
  }
  if ($depth -ge $maxDepth) { return }
  foreach ($subName in $key.GetSubKeyNames()) {
    try {
      $child = $key.OpenSubKey($subName, $false)
      if ($child) { Collect $child ($path + '\' + $subName) ($depth + 1) $maxDepth $acc; $child.Close() }
    } catch { }
  }
}

function Convert-ToRegistryData($kind, $data) {
  switch ($kind) {
    'Binary' { return , ([byte[]]@($data)) }
    'MultiString' { return , ([string[]]@($data)) }
    'DWord' { return [int]$data }
    'QWord' { return [long]$data }
    default { return [string]$data }
  }
}

function Json-Compact($value) { return (ConvertTo-Json -InputObject $value -Depth 6 -Compress) }

if ($Out) {
  $roots = Resolve-Roots $Root
  $values = New-Object System.Collections.Generic.List[object]
  $rootInfo = New-Object System.Collections.Generic.List[object]
  foreach ($r in $roots) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($r.sub, $false)
    if (-not $key) { $rootInfo.Add([ordered]@{ sub = $r.sub; depth = $r.depth; exists = $false; values = 0 }); continue }
    $countBefore = $values.Count
    Collect $key ('HKEY_CURRENT_USER\' + $r.sub) 0 $r.depth $values
    $key.Close()
    $rootInfo.Add([ordered]@{ sub = $r.sub; depth = $r.depth; exists = $true; values = ($values.Count - $countBefore) })
  }
  $snapshot = [ordered]@{
    formatVersion = 1; kind = 'local-only-registry-snapshot'; hive = 'HKCU'
    takenAt = (Get-Date).ToUniversalTime().ToString('o'); roots = $rootInfo.ToArray(); values = $values.ToArray()
  }
  [System.IO.File]::WriteAllText($Out, (ConvertTo-Json -InputObject $snapshot -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  $needles = [ordered]@{}
  # 循环变量不能与带 [string[]] 约束的参数 $Needle 同名（PowerShell 变量名不区分大小写）：
  # 否则每次赋值都被约束转回单元素数组，统计字典的键会变成数组而无法序列化。
  foreach ($term in $Needle) {
    $hits = 0
    foreach ($item in $snapshot.values) { if ($item.data -is [string] -and $item.data.Contains($term)) { $hits++ } }
    $needles[$term] = $hits
  }
  [Console]::Out.WriteLine((Json-Compact ([ordered]@{ values = $snapshot.values.Count; roots = $snapshot.roots; needles = $needles })))
  exit 0
}

if ($Apply) {
  $diff = Get-Content -LiteralPath $Apply -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($diff.formatVersion -ne 1 -or $diff.kind -ne 'local-only-registry-diff') { throw '差异文件格式不受支持：需要 registry-diff.mjs --out 的产出' }
  $applied = New-Object System.Collections.Generic.List[object]
  $skipped = New-Object System.Collections.Generic.List[object]
  foreach ($change in @($diff.changed)) {
    $record = [ordered]@{ key = [string]$change.key; name = [string]$change.name }
    $wantedName = ([string]$change.name).ToLowerInvariant()
    $subKey = ([string]$change.key) -replace '^HKEY_CURRENT_USER\\', ''
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subKey, $true)
    if (-not $key) { $record.reason = 'key_missing'; $skipped.Add($record); continue }
    $actualName = $null
    foreach ($name in $key.GetValueNames()) { if ($name.ToLowerInvariant() -eq $wantedName) { $actualName = $name; break } }
    if ($null -eq $actualName) { $record.reason = 'value_missing'; $skipped.Add($record); $key.Close(); continue }
    # 写回前核对：当前值必须仍等于事后快照记录，否则视为被其它进程改过，不覆盖。
    $current = Read-Value $key $actualName
    $currentJson = Json-Compact ([ordered]@{ type = $current.type; data = $current.data })
    $afterJson = Json-Compact ([ordered]@{ type = [string]$change.after.type; data = $change.after.data })
    if ($currentJson -ne $afterJson) { $record.reason = 'value_changed_since_snapshot'; $skipped.Add($record); $key.Close(); continue }
    $kind = [Microsoft.Win32.RegistryValueKind]([string]$change.before.type)
    $key.SetValue($actualName, (Convert-ToRegistryData $kind $change.before.data), $kind)
    $key.Close()
    $applied.Add($record)
  }
  $report = [ordered]@{
    formatVersion = 1; kind = 'local-only-registry-apply'; applied = $applied.ToArray(); skipped = $skipped.ToArray()
    reported = [ordered]@{ added = @($diff.added).Count; removed = @($diff.removed).Count }
  }
  [Console]::Out.WriteLine((Json-Compact $report))
  exit 0
}

[Console]::Error.WriteLine('用法：registry-snapshot.ps1 -Out <snapshot.json> [-Root <HKCU 子路径[:深度]>...] [-Needle <子串>...] | -Apply <diff.json>')
exit 2
