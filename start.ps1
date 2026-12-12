# Starts the backend and the frontend, each in its own window. Press Ctrl+C in a window to stop that server.

# A second copy would fail on 8080, and Next.js would move to 3001, which the backend does not accept requests from.
$busy = Get-NetTCPConnection -State Listen -LocalPort 8080, 3000 -ErrorAction SilentlyContinue
if ($busy) {
    $ports = ($busy.LocalPort | Sort-Object -Unique) -join ', '
    Write-Host "Port $ports is already in use. Stop the running server first."
    exit 1
}

Start-Process powershell -WorkingDirectory "$PSScriptRoot\backend" -ArgumentList '-NoExit', '-Command', 'go run ./cmd/server'
Start-Process powershell -WorkingDirectory "$PSScriptRoot\frontend" -ArgumentList '-NoExit', '-Command', 'npm run dev'

Write-Host 'Starting. Shop: http://localhost:3000   Admin: http://localhost:3000/admin/login'
