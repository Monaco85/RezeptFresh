# Startet den Server fürs Heimnetz (Handy). Braucht API_TOKEN in .env.
Set-Location $PSScriptRoot
if (-not (Select-String -Path .env -Pattern '^API_TOKEN=.+' -Quiet)) { Write-Error "API_TOKEN in .env fehlt"; exit 1 }
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.PrefixOrigin -in 'Dhcp','Manual' -and $_.IPAddress -notlike '169.*' } | Select-Object -First 1).IPAddress
Write-Host "Server-Adresse fürs Handy: http://${ip}:8000"
.\.venv\Scripts\python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --env-file .env
