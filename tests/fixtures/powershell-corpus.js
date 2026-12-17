// FEAT-090 (#504): the PowerShell corpus for the Codex shell scan, the counterpart of the
// Unix rows in guard3-corpus.js. `ids` is the exact pattern list a deny row produces.
// No row names an existing file, so read detection never decides a row here.
export const PS_CORPUS = [
  // PS1: a content reader with a wildcard, -Filter or -Include
  { label: 'Get-Content with a glob', command: 'Get-Content *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'gc alias with a glob', command: 'gc *.ts', verdict: 'deny', ids: ['PS1'] },
  { label: 'type alias with a glob', command: 'type *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'quoted wildcard still expands in -Path', command: "Get-Content -Path 'src\\*.cs'", verdict: 'deny', ids: ['PS1'] },
  { label: 'colon-bound -Path with a glob', command: 'Get-Content -Path:*.md', verdict: 'deny', ids: ['PS1'] },
  { label: 'Get-Content -Filter', command: 'Get-Content -Path . -Filter *.log', verdict: 'deny', ids: ['PS1'] },
  { label: 'Get-Content -Include', command: 'Get-Content . -Include *.json', verdict: 'deny', ids: ['PS1'] },
  { label: 'upper-case cmdlet name', command: 'GET-CONTENT *.txt', verdict: 'deny', ids: ['PS1'] },
  { label: 'glob read after a statement', command: 'Set-Location src; gc *.ps1', verdict: 'deny', ids: ['PS1'] },
  { label: 'glob read with a bound still reads every file', command: 'Get-Content *.log -TotalCount 5', verdict: 'deny', ids: ['PS1'] },
  { label: 'cat with a PowerShell parameter and a glob', command: 'cat *.log -Raw', verdict: 'deny', ids: ['PS1'] },
  { label: 'call operator', command: "& 'Get-Content' *.log", verdict: 'deny', ids: ['PS1'] },
  // PS2: a listing piped into a content reader
  { label: 'recursive listing piped into Get-Content', command: 'Get-ChildItem -Recurse | Get-Content', verdict: 'deny', ids: ['PS2'] },
  { label: 'gci piped into gc', command: 'gci -r -Filter *.js | gc', verdict: 'deny', ids: ['PS2'] },
  { label: 'listing piped into ForEach-Object Get-Content', command: 'Get-ChildItem -Recurse | ForEach-Object { Get-Content $_ }', verdict: 'deny', ids: ['PS2'] },
  { label: 'listing piped into % gc', command: 'gci src | % { gc $_.FullName }', verdict: 'deny', ids: ['PS2'] },
  { label: 'ls with a PowerShell parameter piped into cat', command: 'ls -Recurse | cat', verdict: 'deny', ids: ['PS2'] },
  { label: 'listing, filter, then reader', command: 'Get-ChildItem -Recurse | Where-Object { $_.Length -lt 1000 } | Get-Content', verdict: 'deny', ids: ['PS2'] },
  // PS3: a content reader given a listing
  { label: 'Get-Content of a listing', command: 'Get-Content (Get-ChildItem -Recurse -Filter *.js)', verdict: 'deny', ids: ['PS3'] },
  { label: 'gc of a $() listing', command: 'gc $(gci -r)', verdict: 'deny', ids: ['PS3'] },
  { label: 'Get-Content -Path of a listing', command: 'Get-Content -Path (Get-ChildItem src).FullName', verdict: 'deny', ids: ['PS3'] },
  // PS4, PS5: what cannot be scanned
  { label: 'encoded command', command: 'powershell -EncodedCommand ZQBjAGgAbwAgAGgAaQA=', verdict: 'deny', ids: ['PS4'] },
  { label: 'encoded command, short flag', command: 'pwsh -NoProfile -enc ZQBjAGgAbwA=', verdict: 'deny', ids: ['PS4'] },
  { label: 'shells nested past the limit', command: "bash -c \"sh -c 'bash -c \\\"sh -c ls\\\"'\"", verdict: 'deny', ids: ['PS5'] },
  // Nested shells
  { label: 'powershell -Command with a glob read', command: 'powershell -Command "Get-Content *.log"', verdict: 'deny', ids: ['PS1'] },
  { label: 'pwsh -c with a listing pipe', command: "pwsh -NoProfile -c 'Get-ChildItem -Recurse | Get-Content'", verdict: 'deny', ids: ['PS2'] },
  { label: 'powershell.exe with flags before -Command', command: 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "gc *.txt"', verdict: 'deny', ids: ['PS1'] },
  { label: 'cat glob inside a PowerShell script', command: 'powershell -Command "cat *.log"', verdict: 'deny', ids: ['PS1'] },
  { label: 'cmd /c type glob', command: 'cmd /c type *.log', verdict: 'deny', ids: ['PS1'] },
  // Allowed: bounded and targeted forms
  { label: 'one file', command: 'Get-Content README.md', verdict: 'allow' },
  { label: 'one file with -TotalCount', command: 'Get-Content big.txt -TotalCount 100', verdict: 'allow' },
  { label: 'one file with -Tail', command: 'Get-Content -Path big.txt -Tail 20', verdict: 'allow' },
  { label: 'one file piped into Select-Object', command: 'Get-Content big.txt | Select-Object -First 50', verdict: 'allow' },
  { label: '-LiteralPath with brackets', command: "Get-Content -LiteralPath 'file[1].txt'", verdict: 'allow' },
  { label: 'listing by name only', command: 'Get-ChildItem -Recurse -Name', verdict: 'allow' },
  { label: 'listing piped into Select-String', command: 'Get-ChildItem -Recurse -Filter *.cs | Select-String -Pattern TODO', verdict: 'allow' },
  { label: 'Select-String over a glob', command: 'Select-String -Pattern Guard -Path *.md', verdict: 'allow' },
  { label: 'line count of one file', command: '(Get-Content big.txt).Count', verdict: 'allow' },
  { label: 'Test-Path', command: 'Test-Path node_modules', verdict: 'allow' },
  { label: 'Unix ls piped into cat prints names only', command: 'ls | cat', verdict: 'allow' },
  { label: 'Unix cat glob is left to Guard 3', command: 'cat *.log', verdict: 'allow' },
  { label: 'quoted glob in an echo', command: "echo '*.log'", verdict: 'allow' },
  { label: 'glob in a comment', command: 'Get-Content README.md # not *.log', verdict: 'allow' },
  { label: 'glob in a block comment', command: '<# gc *.log #> Get-Content README.md', verdict: 'allow' },
  { label: 'powershell -File', command: 'powershell -File build.ps1', verdict: 'allow' },
  { label: 'pwsh with a script path', command: 'pwsh ./build.ps1', verdict: 'allow' },
  { label: 'variable path', command: 'Get-Content $file', verdict: 'allow' },
  { label: 'assignment from a single file', command: '$c = Get-Content big.txt', verdict: 'allow' },
];
