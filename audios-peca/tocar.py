"""Controle de áudios da peça: o celular aperta o botão, o computador toca.

Uso: coloque os áudios na pasta "audios" (ao lado deste arquivo) e rode:
    python tocar.py
Depois:
  1. No COMPUTADOR, abra http://localhost:8000/pc e clique em "Ativar som".
  2. No CELULAR (mesmo Wi-Fi), abra o endereço que aparecer na tela.
"""
import http.server
import json
import mimetypes
import queue
import socket
import threading
import urllib.parse
from pathlib import Path

PORTA = 8000
PASTA = Path(__file__).resolve().with_name("audios")
EXTENSOES = {".mp3", ".wav", ".m4a", ".ogg", ".aac", ".flac", ".opus"}

pcs = []  # uma fila por página /pc aberta
trava = threading.Lock()


def lista_audios():
    return sorted(p.name for p in PASTA.iterdir() if p.suffix.lower() in EXTENSOES)


def enviar(msg):
    with trava:
        for q in pcs:
            q.put(msg)
        return len(pcs)


PAGINA_CELULAR = """<!doctype html><html lang="pt-br"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>Controle</title><style>
body{margin:0;font-family:sans-serif;background:#111;color:#fff;padding:10px}
#aviso{padding:8px;text-align:center;border-radius:8px;margin-bottom:10px;background:#333}
#aviso.erro{background:#b00}
.grade{display:grid;grid-template-columns:1fr 1fr;gap:10px}
button{font-size:20px;padding:22px 8px;border:0;border-radius:12px;background:#2a5bd7;color:#fff}
button.ultimo{background:#1a9c3e}
#parar{width:100%;margin-top:14px;background:#c0392b;font-size:24px}
</style></head><body>
<div id="aviso">Toque um botão</div>
<div class="grade" id="grade"></div>
<button id="parar">■ PARAR</button>
<script>
const audios = __AUDIOS__;
const grade = document.getElementById('grade'), aviso = document.getElementById('aviso');
async function mandar(url, botao){
  try{
    const r = await (await fetch(url)).json();
    if(r.pcs === 0){ aviso.textContent='⚠ Computador não está ouvindo! Abra /pc nele.'; aviso.className='erro'; return; }
    aviso.className='';
    aviso.textContent = botao ? 'Tocando: ' + botao.textContent : 'Parado';
    document.querySelectorAll('.ultimo').forEach(b=>b.classList.remove('ultimo'));
    if(botao) botao.classList.add('ultimo');
  }catch(e){ aviso.textContent='⚠ Sem conexão com o computador'; aviso.className='erro'; }
}
audios.forEach((nome,i)=>{
  const b = document.createElement('button');
  b.textContent = (i+1) + '. ' + nome.replace(/\\.[^.]+$/,'');
  b.onclick = ()=>mandar('/tocar?nome='+encodeURIComponent(nome), b);
  grade.appendChild(b);
});
document.getElementById('parar').onclick = ()=>mandar('/parar', null);
</script></body></html>"""

PAGINA_PC = """<!doctype html><html lang="pt-br"><head><meta charset="utf-8">
<title>Tocador da peça</title><style>
body{font-family:sans-serif;background:#111;color:#fff;text-align:center;padding-top:15vh}
#ativar{font-size:32px;padding:30px 50px;border-radius:14px;border:0;background:#1a9c3e;color:#fff}
#status{font-size:28px;margin-top:30px} #conexao{color:#aaa;margin-top:20px}
</style></head><body>
<button id="ativar">▶ Ativar som</button>
<div id="status"></div><div id="conexao"></div>
<script>
const nomes = __AUDIOS__, players = {};
nomes.forEach(n=>{ const a = new Audio('/audio/'+encodeURIComponent(n)); a.preload='auto'; players[n]=a; });
const status = document.getElementById('status'), conexao = document.getElementById('conexao');
let atual = null;
function parar(){ if(atual){ atual.pause(); atual.currentTime = 0; atual = null; } status.textContent='Parado'; }
document.getElementById('ativar').onclick = function(){
  this.remove();  // o navegador só deixa tocar som depois de um clique na página
  status.textContent = 'Pronto. Aguardando o celular...';
  const ev = new EventSource('/eventos');
  ev.onopen = ()=>conexao.textContent='● Conectado';
  ev.onerror = ()=>conexao.textContent='○ Reconectando...';
  ev.onmessage = e=>{
    const m = JSON.parse(e.data);
    parar();
    if(m.acao==='tocar'){
      atual = players[m.nome]; atual.play();
      status.textContent = '🔊 ' + m.nome;
      atual.onended = ()=>{ status.textContent='Terminou: '+m.nome; };
    }
  };
};
</script></body></html>"""


class Servidor(http.server.BaseHTTPRequestHandler):
    def responder(self, corpo, tipo="text/html; charset=utf-8", codigo=200):
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corpo)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        caminho, args = url.path, urllib.parse.parse_qs(url.query)
        audios = lista_audios()

        if caminho in ("/", "/pc"):
            html = PAGINA_PC if caminho == "/pc" else PAGINA_CELULAR
            self.responder(html.replace("__AUDIOS__", json.dumps(audios)).encode())
        elif caminho == "/tocar":
            nome = args.get("nome", [""])[0]
            if nome not in audios:
                return self.responder(b"{}", "application/json", 404)
            n = enviar(json.dumps({"acao": "tocar", "nome": nome}))
            self.responder(json.dumps({"pcs": n}).encode(), "application/json")
        elif caminho == "/parar":
            n = enviar(json.dumps({"acao": "parar"}))
            self.responder(json.dumps({"pcs": n}).encode(), "application/json")
        elif caminho.startswith("/audio/"):
            nome = urllib.parse.unquote(caminho[len("/audio/"):])
            if nome not in audios:  # só serve arquivos da pasta, nada mais
                return self.responder(b"", codigo=404)
            tipo = mimetypes.guess_type(nome)[0] or "application/octet-stream"
            self.responder((PASTA / nome).read_bytes(), tipo)
        elif caminho == "/eventos":
            self.eventos()
        else:
            self.responder(b"", codigo=404)

    def eventos(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        fila = queue.Queue()
        with trava:
            pcs.append(fila)
        try:
            while True:
                try:
                    msg = "data: " + fila.get(timeout=2) + "\n\n"
                except queue.Empty:
                    msg = ": ping\n\n"  # mantém a conexão viva e detecta página fechada
                self.wfile.write(msg.encode())
                self.wfile.flush()
        except OSError:
            pass
        finally:
            with trava:
                pcs.remove(fila)

    def log_message(self, *_):
        pass


def ip_local():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # não envia nada, só descobre a placa de rede usada
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    PASTA.mkdir(exist_ok=True)
    audios = lista_audios()
    print(f"{len(audios)} áudio(s) encontrados em {PASTA}:")
    for i, n in enumerate(audios, 1):
        print(f"  {i:2}. {n}")
    print(f"\nNo COMPUTADOR abra:  http://localhost:{PORTA}/pc   (e clique em 'Ativar som')")
    print(f"No CELULAR abra:     http://{ip_local()}:{PORTA}\n")
    print("Deixe esta janela aberta durante a peça. Ctrl+C para sair.")
    servidor = http.server.ThreadingHTTPServer(("0.0.0.0", PORTA), Servidor)
    servidor.daemon_threads = True
    servidor.serve_forever()
