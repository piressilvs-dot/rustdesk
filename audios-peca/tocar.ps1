# Controle de audios da peca: o celular aperta o botao, o computador toca.
# Inicie pelo INICIAR.bat (ele pede permissao de administrador para liberar a rede).
$ErrorActionPreference = 'Stop'
$Porta = 8000
$Pasta = Join-Path $PSScriptRoot 'audios'
$Tipos = @{ '.mp3'='audio/mpeg'; '.wav'='audio/wav'; '.m4a'='audio/mp4'; '.aac'='audio/aac'
            '.ogg'='audio/ogg'; '.opus'='audio/ogg'; '.flac'='audio/flac' }
New-Item -ItemType Directory -Force $Pasta | Out-Null

if ($env:OS -eq 'Windows_NT') {
    $eu = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    if (-not $eu.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        # o celular so consegue acessar o PC se o programa rodar como administrador
        Start-Process powershell -Verb RunAs -ArgumentList "-NoExit -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
        exit
    }
    netsh advfirewall firewall delete rule name="Audios da peca" | Out-Null
    netsh advfirewall firewall add rule name="Audios da peca" dir=in action=allow protocol=TCP localport=$Porta | Out-Null
}

function Lista { @(Get-ChildItem -File $Pasta | Where-Object { $Tipos.ContainsKey($_.Extension.ToLower()) } | Sort-Object Name | ForEach-Object Name) }

function Responder($res, [byte[]]$corpo, $tipo = 'application/json; charset=utf-8', $codigo = 200) {
    $res.StatusCode = $codigo
    $res.ContentType = $tipo
    $res.Headers.Add('Cache-Control', 'no-store')
    $res.ContentLength64 = $corpo.Length
    $res.OutputStream.Write($corpo, 0, $corpo.Length)
}

function Texto($s) { [Text.Encoding]::UTF8.GetBytes($s) }

function IpLocal {
    $s = New-Object Net.Sockets.Socket([Net.Sockets.AddressFamily]::InterNetwork, [Net.Sockets.SocketType]::Dgram, [Net.Sockets.ProtocolType]::Udp)
    try { $s.Connect('10.255.255.255', 1); $s.LocalEndPoint.Address.ToString() } catch { '127.0.0.1' } finally { $s.Close() }
}

$seq = 0; $acao = 'parar'; $tocando = ''; $ultimoPc = [datetime]::MinValue
$ArqVolumes = Join-Path $Pasta 'volumes.json'  # guarda os faders entre um uso e outro
$volumes = @{}
if (Test-Path $ArqVolumes) { (Get-Content -Raw -Encoding UTF8 $ArqVolumes | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $volumes[$_.Name] = [int]$_.Value } }

$servidor = New-Object Net.HttpListener
$servidor.Prefixes.Add("http://+:$Porta/")
$servidor.Start()

$ip = IpLocal
Write-Host ''
Write-Host "$((Lista).Count) audio(s) na pasta $Pasta"
Write-Host ''
Write-Host "No CELULAR abra:     http://${ip}:$Porta" -ForegroundColor Green
Write-Host "No COMPUTADOR abra:  http://localhost:$Porta/pc  (ja vai abrir sozinho)" -ForegroundColor Green
Write-Host ''
Write-Host 'Deixe esta janela aberta durante a peca. Para sair, feche a janela.'
if ($env:OS -eq 'Windows_NT') { Start-Process "http://localhost:$Porta/pc" }

while ($servidor.IsListening) {
    $ctx = $servidor.GetContext()
    $req = $ctx.Request; $res = $ctx.Response
    try {
        $caminho = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
        $nome = $req.QueryString['nome']
        $audios = @(Lista)

        if ($caminho -eq '/' -or $caminho -eq '/pc') {
            $arquivo = if ($caminho -eq '/pc') { 'pc.html' } else { 'celular.html' }
            Responder $res ([IO.File]::ReadAllBytes((Join-Path $PSScriptRoot $arquivo))) 'text/html; charset=utf-8'
        }
        elseif ('/tocar', '/parar', '/pausar', '/continuar', '/volume', '/estado' -contains $caminho) {
            if ($caminho -eq '/tocar') {
                if ($audios -notcontains $nome) { Responder $res (Texto '{}') -codigo 404; continue }
                $seq++; $acao = 'tocar'; $tocando = $nome
            }
            elseif ($caminho -eq '/parar') { $seq++; $acao = 'parar'; $tocando = '' }
            elseif ($caminho -eq '/pausar' -and $acao -ne 'parar' -and $acao -ne 'pausar') { $seq++; $acao = 'pausar' }
            elseif ($caminho -eq '/continuar' -and $acao -eq 'pausar') { $seq++; $acao = 'continuar' }
            elseif ($caminho -eq '/volume' -and $audios -contains $nome) {
                $volumes[$nome] = [Math]::Max(0, [Math]::Min(100, [int]$req.QueryString['v']))
                ConvertTo-Json -Compress -InputObject $volumes | Set-Content -Encoding UTF8 $ArqVolumes
            }
            if ($req.QueryString['pc']) { $ultimoPc = Get-Date }
            $pcOn = ((Get-Date) - $ultimoPc).TotalSeconds -lt 3
            $json = ConvertTo-Json -Compress -InputObject @{ seq = $seq; acao = $acao; nome = $tocando; audios = [object[]]$audios; volumes = $volumes; pc = $pcOn }
            Responder $res (Texto $json)
        }
        elseif ($caminho.StartsWith('/audio/')) {
            $nome = $caminho.Substring(7)
            if ($audios -notcontains $nome) { Responder $res (Texto '{}') -codigo 404; continue }  # so serve arquivos da pasta
            $ext = [IO.Path]::GetExtension($nome).ToLower()
            Responder $res ([IO.File]::ReadAllBytes((Join-Path $Pasta $nome))) $Tipos[$ext]
        }
        elseif ($caminho -eq '/enviar' -and $req.HttpMethod -eq 'POST') {
            $nome = [IO.Path]::GetFileName($nome)  # impede gravar fora da pasta
            if (-not $nome -or -not $Tipos.ContainsKey([IO.Path]::GetExtension($nome).ToLower())) {
                Responder $res (Texto '{"erro":"tipo de arquivo nao aceito"}') -codigo 400; continue
            }
            $tmp = Join-Path $Pasta ".$nome.parcial"
            $f = [IO.File]::Create($tmp)
            try { $req.InputStream.CopyTo($f) } finally { $f.Close() }
            Move-Item -Force $tmp (Join-Path $Pasta $nome)
            Write-Host "Recebido: $nome"
            Responder $res (Texto '{}')
        }
        else { Responder $res (Texto '{}') -codigo 404 }
    }
    catch { Write-Host "Erro: $_" -ForegroundColor Red; try { $res.StatusCode = 500 } catch {} }
    finally { try { $res.Close() } catch {} }
}
