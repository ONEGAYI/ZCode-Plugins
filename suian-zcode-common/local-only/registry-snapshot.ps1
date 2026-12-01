# 注册表快照与写回（K33）：同用户隔离验收前后，备份、核对并恢复当前用户的 ZCode 协议与右键菜单注册。
# 快照（-Out）：在预先限定的子树内全量导出键、值名（含默认值）、类型与原始数据，不按内容筛选；
#   -Needle 只在摘要里统计匹配项，用于定位关注项，不影响快照内容，也不作为恢复判据。
# 写回（-Apply <diff.json>）：全量差异不区分改动归属，所以没有 -Allow <allowlist.json> 时只预览、不写任何值；
#   带名单时只处理名单内（人工确认属于副本，键路径与值名分字段匹配）的"改动"项，写回前核对当前值仍等于事后快照记录，否则跳过并报告；
#   名单外的改动只报告，新增与删除的值只计数报告，都不自动处理。差异文件必须带显式且为空的 incomplete 数组，
#   旧版差异或字段缺失一律拒绝写回。比较逻辑见 registry-diff.mjs。
param(
  [string]$Out,
  [string[]]$Root = @(),
  [string]$Apply,
  [string]$Allow,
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
# REG_QWORD 记为有符号 Int64 的十进制字符串：JSON 数字经 JSON.parse 读成 Number 后，2^53 以上的相邻值无法区分。
# 注意 PowerShell 的注册表 provider 把最高位置位的 QWORD 返回成 UInt64，本脚本统一走 .NET GetValue。
function Read-Value($key, [string]$name) {
  $kind = $key.GetValueKind($name)
  $raw = $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $data = $raw
  if ($kind -eq [Microsoft.Win32.RegistryValueKind]::QWord) { $data = ([long]$raw).ToString([System.Globalization.CultureInfo]::InvariantCulture) }
  elseif ($raw -is [System.Array]) {
    $items = New-Object System.Collections.Generic.List[object]
    foreach ($item in $raw) { if ($item -is [byte]) { $items.Add([int]$item) } else { $items.Add([string]$item) } }
    $data = $items.ToArray()
  }
  return [ordered]@{ type = $kind.ToString(); data = $data }
}

# 采集：键路径进 keys（没有任何值的空键也在内），值进 values。读取失败不再吞掉：记入 errors，并让快照的
# complete 为 false，这样的快照不能用来宣称"无差异"。达到深度上限而仍有子键的键记入 truncated，
# 它是两次快照一致的限定范围声明，只记录，不算不完整。
function Collect($key, [string]$path, [int]$depth, [int]$maxDepth, $state) {
  $state.keys.Add($path)
  try {
    foreach ($name in $key.GetValueNames()) {
      $value = Read-Value $key $name
      $state.values.Add([ordered]@{ key = $path; name = $name; type = $value.type; data = $value.data })
    }
  } catch { $state.errors.Add([ordered]@{ key = $path; reason = $_.Exception.Message }) }
  if ($depth -ge $maxDepth) {
    try { if ($key.SubKeyCount -gt 0) { $state.truncated.Add($path) } } catch { }
    return
  }
  $subNames = @()
  try { $subNames = $key.GetSubKeyNames() } catch { $state.errors.Add([ordered]@{ key = $path; reason = $_.Exception.Message }); return }
  foreach ($subName in $subNames) {
    $childPath = $path + '\' + $subName
    try {
      $child = $key.OpenSubKey($subName, $false)
      if ($child) { Collect $child $childPath ($depth + 1) $maxDepth $state; $child.Close() }
      else { $state.errors.Add([ordered]@{ key = $childPath; reason = 'OpenSubKey returned null' }) }
    } catch { $state.errors.Add([ordered]@{ key = $childPath; reason = $_.Exception.Message }) }
  }
}

function Convert-ToRegistryData($kind, $data) {
  switch ($kind) {
    'Binary' { return , ([byte[]]@($data)) }
    'MultiString' { return , ([string[]]@($data)) }
    'DWord' { return [int]$data }
    'QWord' { return [long]::Parse([string]$data, [System.Globalization.CultureInfo]::InvariantCulture) }
    default { return [string]$data }
  }
}

function Json-Compact($value) { return (ConvertTo-Json -InputObject $value -Depth 6 -Compress) }

if ($Out) {
  $roots = Resolve-Roots $Root
  $state = [ordered]@{
    keys = (New-Object 'System.Collections.Generic.List[string]'); values = (New-Object System.Collections.Generic.List[object])
    errors = (New-Object System.Collections.Generic.List[object]); truncated = (New-Object 'System.Collections.Generic.List[string]')
  }
  $rootInfo = New-Object System.Collections.Generic.List[object]
  foreach ($r in $roots) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($r.sub, $false)
    if (-not $key) { $rootInfo.Add([ordered]@{ sub = $r.sub; depth = $r.depth; exists = $false; values = 0; keys = 0; errors = 0 }); continue }
    $countBefore = $state.values.Count
    Collect $key ('HKEY_CURRENT_USER\' + $r.sub) 0 $r.depth $state
    $key.Close()
    $rootInfo.Add([ordered]@{ sub = $r.sub; depth = $r.depth; exists = $true; values = ($state.values.Count - $countBefore) })
  }
  $snapshot = [ordered]@{
    formatVersion = 1; kind = 'local-only-registry-snapshot'; hive = 'HKCU'
    takenAt = (Get-Date).ToUniversalTime().ToString('o'); roots = $rootInfo.ToArray()
    complete = ($state.errors.Count -eq 0); keys = $state.keys.ToArray(); errors = $state.errors.ToArray(); truncated = $state.truncated.ToArray()
    values = $state.values.ToArray()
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
  [Console]::Out.WriteLine((Json-Compact ([ordered]@{ complete = $snapshot.complete; values = $snapshot.values.Count; keys = $snapshot.keys.Count; errors = $snapshot.errors; truncated = $state.truncated.Count; roots = $snapshot.roots; needles = $needles })))
  exit 0
}

if ($Apply) {
  $diff = Get-Content -LiteralPath $Apply -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($diff.formatVersion -ne 1 -or $diff.kind -ne 'local-only-registry-diff') { throw '差异文件格式不受支持：需要 registry-diff.mjs --out 的产出' }
  # incomplete 必须是显式数组且为空：旧版比较器产出的差异没有这个字段，字段缺失、null 或其它类型都说明无法确认
  # 采集完整；任一份快照采集不完整时，"没有出现在改动里"不能说明值未被改动。两种情况都在打开任何键之前拒绝。
  $incompleteProp = $diff.PSObject.Properties['incomplete']
  if (-not $incompleteProp -or -not ($incompleteProp.Value -is [System.Array])) { throw '差异文件没有显式的 incomplete 数组（旧版差异、字段缺失或 null），拒绝写回：请用当前 registry-diff.mjs 重新生成' }
  if ($incompleteProp.Value.Count -gt 0) { throw ('差异基于不完整的快照，拒绝写回（' + (@($incompleteProp.Value | ForEach-Object { [string]$_.snapshot }) -join ', ') + '）') }
  # 全量差异不区分改动归属：别的程序在两次采集之间更新自己已有的值，也会出现在改动里，且同样能通过
  # "当前值仍等于事后快照"的核对。因此只有人工确认过的名单才能写回；没有名单时只预览，不写任何值。
  $allowSet = $null
  if ($Allow) {
    $allowDoc = Get-Content -LiteralPath $Allow -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($allowDoc.formatVersion -ne 1 -or $allowDoc.kind -ne 'local-only-registry-allowlist' -or @($allowDoc.entries).Count -eq 0) {
      throw '名单文件格式不受支持：需要 { formatVersion: 1, kind: local-only-registry-allowlist, entries: [{ key, name }] }'
    }
    # 键路径与值名是两个独立字段，按"键路径 → 值名集合"两级匹配：两者都合法地可以含有 |，
    # 拼接后的字符串不能唯一代表原来的二元组。两级都不区分大小写，默认值的值名是空字符串。
    $allowSet = New-Object 'System.Collections.Generic.Dictionary[string,System.Collections.Generic.HashSet[string]]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in @($allowDoc.entries)) {
      $entryKey = [string]$entry.key
      $names = $null
      if (-not $allowSet.TryGetValue($entryKey, [ref]$names)) {
        $names = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
        $allowSet.Add($entryKey, $names)
      }
      [void]$names.Add([string]$entry.name)
    }
  }
  $writable = $null -ne $allowSet
  $applied = New-Object System.Collections.Generic.List[object]
  $previewed = New-Object System.Collections.Generic.List[object]
  $skipped = New-Object System.Collections.Generic.List[object]
  $notAllowed = New-Object System.Collections.Generic.List[object]
  foreach ($change in @($diff.changed)) {
    $record = [ordered]@{ key = [string]$change.key; name = [string]$change.name }
    if ($allowSet) {
      $allowedNames = $null
      if (-not ($allowSet.TryGetValue($record.key, [ref]$allowedNames) -and $allowedNames.Contains($record.name))) {
        $record.reason = 'not_in_allowlist'; $notAllowed.Add($record); continue
      }
    }
    $wantedName = ([string]$change.name).ToLowerInvariant()
    $subKey = ([string]$change.key) -replace '^HKEY_CURRENT_USER\\', ''
    $regKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($subKey, $writable)
    if (-not $regKey) { $record.reason = 'key_missing'; $skipped.Add($record); continue }
    $actualName = $null
    foreach ($valueName in $regKey.GetValueNames()) { if ($valueName.ToLowerInvariant() -eq $wantedName) { $actualName = $valueName; break } }
    if ($null -eq $actualName) { $record.reason = 'value_missing'; $skipped.Add($record); $regKey.Close(); continue }
    # 写回前核对：当前值必须仍等于事后快照记录，否则视为被其它进程改过，不覆盖。
    # 值数据是严格数据，用序数比较：PowerShell 的 -ne 对字符串默认忽略大小写，
    # 会把只改了大小写的合法编辑判成"未改动"（键与值名才按不区分大小写匹配）。
    $current = Read-Value $regKey $actualName
    $currentJson = Json-Compact ([ordered]@{ type = $current.type; data = $current.data })
    $afterJson = Json-Compact ([ordered]@{ type = [string]$change.after.type; data = $change.after.data })
    if (-not [string]::Equals($currentJson, $afterJson, [System.StringComparison]::Ordinal)) { $record.reason = 'value_changed_since_snapshot'; $skipped.Add($record); $regKey.Close(); continue }
    if (-not $writable) { $previewed.Add($record); $regKey.Close(); continue }
    $kind = [Microsoft.Win32.RegistryValueKind]([string]$change.before.type)
    $regKey.SetValue($actualName, (Convert-ToRegistryData $kind $change.before.data), $kind)
    $regKey.Close()
    $applied.Add($record)
  }
  $mode = 'preview'
  if ($writable) { $mode = 'apply' }
  $report = [ordered]@{
    formatVersion = 1; kind = 'local-only-registry-apply'; mode = $mode
    applied = $applied.ToArray(); previewed = $previewed.ToArray(); skipped = $skipped.ToArray(); notAllowed = $notAllowed.ToArray()
    reported = [ordered]@{ added = @($diff.added).Count; removed = @($diff.removed).Count }
  }
  [Console]::Out.WriteLine((Json-Compact $report))
  exit 0
}

[Console]::Error.WriteLine('用法：registry-snapshot.ps1 -Out <snapshot.json> [-Root <HKCU 子路径[:深度]>...] [-Needle <子串>...] | -Apply <diff.json> [-Allow <allowlist.json>]（无名单只预览）')
exit 2
