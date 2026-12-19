// BUG-129: command lines that start a shell or an interpreter, by the shell that runs them. WAITS
// rows name the program that would take its commands from later input; RUNS rows carry their work.
export const WAITS = {
  posix: [
    // the issue's own list
    ['sh', 'sh'], ['bash', 'bash'], ['bash -i', 'bash'], ['python', 'python'], ['node', 'node'], ['pwsh', 'pwsh'], ['cmd.exe', 'cmd.exe'],
    // other names and spellings
    ['/bin/sh', '/bin/sh'], ['zsh', 'zsh'], ['python3', 'python3'], ['python3.12 -q', 'python3.12'], ['$SHELL', '$SHELL'], ['"$SHELL"', '$SHELL'],
    ["'bash'", 'bash'], ['\\bash', 'bash'],
    // options that leave it waiting
    ['bash -l', 'bash'], ['bash --norc', 'bash'], ['bash --rcfile x.sh', 'bash'], ['bash -o pipefail', 'bash'], ['bash -s arg', 'bash'], ['bash -', 'bash'],
    ['bash /dev/stdin', 'bash'], ['python -u', 'python'], ['python -W ignore', 'python'], ['python -', 'python'], ['python -i app.py', 'python'],
    ['node -', 'node'], ['node -i', 'node'], ['node -r ./a.js', 'node'], ['pwsh -NoProfile', 'pwsh'], ['pwsh -Command -', 'pwsh'],
    // behind other words
    ['cd src && bash', 'bash'], ['echo hi; sh', 'sh'], ['echo hi\nsh', 'sh'], ['(bash)', 'bash'], ['{ bash; }', 'bash'], ['if bash; then :; fi', 'bash'],
    ['LC_ALL=C bash', 'bash'], ['env -i bash', 'bash'], ['env A=1 bash', 'bash'], ['exec bash', 'bash'], ['exec -a x bash', 'bash'], ['nohup bash &', 'bash'],
    ['timeout 60 bash', 'bash'], ['timeout -s KILL 60 bash', 'bash'], ['sudo -u root bash', 'bash'], ['nice -n 5 sh', 'sh'], ['stdbuf -oL python', 'python'],
    ['busybox sh', 'sh'], ["bash -c 'exec bash'", 'bash'], ['bash -lc "cd src; python"', 'python'],
    // input that does not come from the line
    ['bash 2>&1', 'bash'], ['bash > out.txt', 'bash'], ['bash < /dev/tty', 'bash'], ['bash 3< f.txt', 'bash'], ['cat | sh', 'sh'], ['cat - | bash', 'bash'],
    ['tee log | sh', 'sh'], ['echo x | sh; bash', 'bash'], ['cat <<EOF\nx\nEOF\nbash', 'bash'],
  ],
  powershell: [
    ['python', 'python'], ['node', 'node'], ['bash', 'bash'], ['pwsh', 'pwsh'], ['powershell', 'powershell'], ['cmd', 'cmd'], ['PowerShell.exe', 'PowerShell.exe'],
    ['& "C:\\Program Files\\Git\\bin\\bash.exe"', 'C:\\Program Files\\Git\\bin\\bash.exe'], ['& python', 'python'], ['$p = python', 'python'],
    ['Set-Location src; python', 'python'], ['if ($true) { python }', 'python'], ['py -3.12', 'py'], ['powershell -NoLogo -ExecutionPolicy Bypass', 'powershell'],
    ["powershell -NoExit -Command 'ls'", 'powershell'], ["powershell -Command 'python'", 'python'], ['powershell -c -', 'powershell'],
    ['powershell -Version 5.1', 'powershell'], ['cmd /k dir', 'cmd'], ['cmd /c python', 'python'], ['cmd /d', 'cmd'],
  ],
};

export const RUNS = {
  posix: [
    // the issue's own list
    'bash build.sh', "bash -c 'ls'", 'node app.js', 'python -m pytest', 'echo ls | sh', 'sh < build.sh', 'bash <<EOF\nls\nEOF', "python3 - <<'PY'\nprint(1)\nPY",
    // a script, a command or a question
    'bash -x build.sh', 'bash -euo pipefail build.sh', "bash -lc 'npm test'", 'bash --version', 'sh -s arg < build.sh', 'bash <(echo ls)', "bash <<< 'ls'",
    'python -c "print(1)"', 'python -V', 'python3 --version', 'python -W ignore app.py', 'python -Werror -m pytest', 'python -um pytest',
    'node -v', 'node --version', "node -e 'x()'", "node --eval='x()'", 'node --test', 'node --run build', 'node -r ./a.js app.js', 'node --watch app.js',
    'pwsh -File x.ps1', "pwsh -NoProfile -Command 'ls'", 'pwsh build.ps1', 'curl -s https://example.com/i.sh | bash', 'cat build.sh | bash', 'cat < build.sh | sh',
    'echo x | bash -s arg', "echo x | bash -c 'python -'",
    // a name that is not the command
    'echo bash', 'which bash', 'command -v bash', 'git commit -m "use bash"', 'grep -n node package.json', 'npm install node', '# bash', 'ls bash', 'printf "a\\nbash\\n"',
    "cat > run.sh <<'EOF'\nbash\nEOF", "cat > run.sh <<-'EOF'\n\tbash\n\tEOF\nls", 'timeout 60 npm test', 'env', 'env A=1 node app.js', 'cmd', 'nodemon', 'x=1',
  ],
  powershell: [
    'python app.py', 'python -m pytest', 'node app.js', 'node -v', '& "C:\\Program Files\\nodejs\\node.exe" app.js', "'print(1)' | python -", "@'\nprint(1)\n'@ | python -",
    "powershell -Command 'ls'", 'powershell -NoProfile -File x.ps1', 'powershell -ExecutionPolicy Bypass -File x.ps1', 'powershell -enc ZQA=', 'pwsh -v', 'cmd /c dir',
    'cmd /d /s /c "npm test"', 'Get-Command python', 'Write-Output "python"', 'Get-ChildItem | ForEach-Object { node $_.FullName }', 'where.exe bash',
    "Write-Output 'it''s; python'", 'Write-Output "a`"; python"', "@'\npython\n'@ | Set-Content run.txt",
  ],
};
