try {
  $root = if ($env:CC_PROJECT_ROOT) { $env:CC_PROJECT_ROOT } else { '.' }
  $mem  = Join-Path $root '.claude\memory'
  # BUG-116: a link is not a memory directory. Test-Path follows one, so read its own attributes.
  $item = Get-Item -LiteralPath $mem -Force -ErrorAction SilentlyContinue
  if ($item -and ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) { exit 0 }
  if ((Test-Path $mem) -and -not (Test-Path $mem -PathType Container)) { exit 0 }
  New-Item -ItemType Directory -Force $mem -ErrorAction SilentlyContinue | Out-Null
  if (-not (Test-Path $mem -PathType Container)) { exit 0 }

  $target = Join-Path $mem 'turn-count.txt'
  # BUG-116: a fixed temporary name can be planted as a link; CreateNew opens a fresh file or fails.
  $tmp    = Join-Path $mem ('turn-count.' + [guid]::NewGuid().ToString('N') + '.tmp')
  $enc    = [System.Text.UTF8Encoding]::new($false)
  $bytes  = $enc.GetBytes("0`n")
  $stream = [System.IO.File]::Open($tmp, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
  try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
  try {
    # PowerShell turns a bare $null into "" for a string argument, which Replace rejects.
    [System.IO.File]::Replace($tmp, $target, [NullString]::Value)
  } catch [System.IO.FileNotFoundException] {
    try {
      [System.IO.File]::Move($tmp, $target)
    } catch {
      Remove-Item $tmp -Force -ErrorAction SilentlyContinue
      exit 0
    }
  }

  ""
  "[PKG] Conversation compacted. Context counter reset to 0."
  $projMd = Join-Path $root '.claude\memory\project.md'
  if (Test-Path $projMd) {
    $lastMatch = Select-String '## Checkpoint' $projMd | Select-Object -Last 1
    if ($lastMatch) { "   Last checkpoint: $($lastMatch.Line)" } else { "   No checkpoints recorded yet in project.md." }
  } else { "   No project.md found." }
  ""
  "   [TIP] If this session had important decisions, run /checkpoint before continuing."

  $cond = Join-Path $root '.conductor'
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $cond 'session-id')
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $cond 'session-id.*.tmp')
  Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $cond 'resume-validate.*.tmp.json')

  ""
} catch {
  if ($tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
  exit 0
}
