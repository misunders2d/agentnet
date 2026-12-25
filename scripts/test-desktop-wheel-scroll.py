#!/usr/bin/env python3
"""MEL-931 sustained mousewheel scroll regression in isolated Linux WebKitGTK.

Reproduces the 257-message read DM workload (37 attachment placeholders,
formatted replies, 1428x867 viewport, rail visible, starting at latest with 24
mounted rows) using real GDK smooth-scroll wheel events delivered to a live
WebKit2GTK 4.1 WebView inside an isolated display (xvfb-run/Xvfb or headless
sway; never touches the active desktop or user data).

Checks:
  - in-page wheel control (no prepend boundary)
  - 3 sustained wheel bursts (32 events, 32 ms apart, deltaY ~ -95) crossing
    actual prepends per cold window
  - bounded per-prepend mount size and frame-gap bound (unless --baseline)
  - reading anchor preservation (< 2 px drift across prepend)
  - in-page controls (composer input + button click) responsive after wheeling
  - full reachability to message #1 (257 unique rows, zero gaps/duplicates)
  - optional media decode (--load-media) and concurrent sync (--sync-ms)
"""
import argparse
import http.server
import json
import os
import pathlib
import selectors
import shutil
import signal
import statistics
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zlib

REPO = pathlib.Path(__file__).resolve().parents[1]


def make_png(width=800, height=600, seed=7):
    def chunk(tag, data):
        return (
            struct.pack('>I', len(data))
            + tag
            + data
            + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    for y in range(height):
        raw.append(0)
        r = (y + seed * 17) & 0xFF
        g = ((y * 2) + seed * 31) & 0xFF
        b = (seed * 53) & 0xFF
        raw.extend(bytes([r, g, b]) * width)
    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 1)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', idat) + chunk(b'IEND', b'')


def make_fixture(n_rows=257, png_size=124000):
    conv = 'c' * 64
    me = {
        'person': 'a' * 32,
        'label': 'Aster',
        'address': 'aster/laptop',
        'fingerprint': 'aster-key',
        'state': 'self',
        'devices': [{'address': 'aster/laptop', 'fingerprint': 'aster-key'}],
    }
    peer = {
        'person': 'b' * 32,
        'label': 'Brin',
        'address': 'brin/desktop',
        'fingerprint': 'brin-key',
        'state': 'pinned',
        'devices': [{'address': 'brin/desktop', 'fingerprint': 'brin-key'}],
    }
    messages = []
    base_ms = 1793016000000
    att_indices = {round(i * (n_rows - 1) / 36) for i in range(37)}
    for i in range(n_rows):
        mid = f'{i + 1:032d}'
        mine = i % 2 == 1
        body_parts = [
            f'Message **{i + 1}** covering synthetic scroll workload details with enough words to wrap across multiple lines in the bubble.'
        ]
        if i % 2 == 0:
            body_parts.append(
                f'- Item `{i + 1}a` with *formatted* markdown and [link](https://example.com/{i + 1})\n'
                f'- Item `{i + 1}b` with **bold** and `inline_code` tokens.'
            )
        if i % 4 == 0:
            body_parts.append('```txt\nline1: alpha beta gamma\nline2: delta epsilon zeta\n```')
        msg = {
            'id': mid,
            'lid': mid,
            'dir': 'out' if mine else 'in',
            'from': me['address'] if mine else peer['address'],
            'kind': 'message',
            'body': '\n\n'.join(body_parts),
            'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime((base_ms + i * 180000) / 1000)),
            'state': 'delivered',
            'delivery': 'delivered',
            'unread': False,
            'can': ['react', 'reply', 'edit', 'delete'] if mine else ['react', 'reply'],
            'reactions': (
                [{'emoji': '👍', 'by': [{'id': peer['person'], 'label': peer['label']}], 'mine': False}]
                if i % 9 == 0
                else []
            ),
        }
        if i > 2 and i % 3 == 0:
            msg['quote'] = f'{i - 1:032d}'
            msg['reply_to'] = f'{i - 1:032d}'
        if i in att_indices:
            msg['attachments'] = [
                {
                    'index': 0,
                    'name': f'photo-{i + 1}.png' if i % 2 == 0 else f'report-{i + 1}.pdf',
                    'size': png_size if i % 2 == 0 else 48200,
                    'openable': True,
                }
            ]
        messages.append(msg)
    dm = {
        'id': conv,
        'seq': 1,
        'kind': 'dm',
        'peer': peer,
        'role': 'member',
        'members': [me, peer],
        'frozen': '',
        'agents': [],
        'guests': [],
        'messages': messages,
    }
    overview = {
        'version': 'fixture',
        'seq': 1,
        'me': {'address': me['address'], 'fingerprint': me['fingerprint'], 'responder': 'fixture'},
        'person': me,
        'persons': True,
        'agents': True,
        'groups': True,
        'files': {'max_file': 1048576, 'max_message': 2097152, 'max_count': 8},
        'controls': True,
        'role': 'person',
        'people': [peer],
        'review': [],
        'links': [],
        'reminders': [],
        'threads': [],
        'dms': [
            {
                'id': conv,
                'kind': 'dm',
                'peer': peer,
                'count': len(messages),
                'unread': 0,
                'last_at': messages[-1]['at'],
                'last_id': messages[-1]['id'],
            }
        ],
        'directory': {'current': True, 'members': [me, peer]},
        'quarantine': [],
        'group_invitations': [],
        'unread_total': 0,
        'alert_total': 0,
    }
    return overview, dm


def build_from_source(node_modules):
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='agentnet-wheel-src-'))
    shutil.copytree(REPO / 'internal/ui/web/src', tmp / 'src')
    aliases = {
        'optimistic.mjs': 'static/optimistic.mjs',
        'pictures.mjs': 'static/pictures.mjs',
        'person-topics.mjs': 'skins/shared/person-topics.mjs',
        'reaction-preferences.mjs': 'skins/shared/reaction-preferences.mjs',
        'collective-mentions.mjs': 'skins/shared/collective-mentions.mjs',
        'drive-space.mjs': 'skins/shared/drivespace.mjs',
        'drive-setup.mjs': 'skins/shared/drivespace-setup.mjs',
    }
    for dst, src in aliases.items():
        shutil.copy2(REPO / 'internal/ui' / src, tmp / 'src' / dst)
    os.symlink(node_modules, tmp / 'node_modules')
    out_dir = tmp / 'out'
    out_dir.mkdir()
    subprocess.run(
        [
            str(node_modules / '.bin/esbuild'),
            str(tmp / 'src/main.tsx'),
            '--bundle',
            '--splitting',
            '--format=esm',
            '--platform=browser',
            '--target=es2022',
            '--jsx=automatic',
            '--minify',
            '--define:process.env.NODE_ENV="production"',
            '--outdir=' + str(out_dir),
            '--entry-names=entry',
            '--chunk-names=m/chunks/[name]-[hash]',
            '--out-extension:.js=.mjs',
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    return tmp, out_dir


def find_gi_python():
    candidates = [sys.executable, '/usr/bin/python3']
    for py in candidates:
        if not py or not os.path.exists(py):
            continue
        p = subprocess.run(
            [
                py,
                '-c',
                "import gi; gi.require_version('Gtk','3.0'); gi.require_version('WebKit2','4.1'); from gi.repository import Gtk, Gdk, WebKit2",
            ],
            capture_output=True,
            text=True,
        )
        if p.returncode == 0:
            return py
    raise RuntimeError(
        'PyGObject with Gtk 3.0 and WebKit2 4.1 is required (e.g. /usr/bin/python3 with python3-gi and gir1.2-webkit2-4.1)'
    )


def start_isolated_display(use_display):
    if use_display:
        env = os.environ.copy()
        if env.get('DISPLAY'):
            env['GDK_BACKEND'] = 'x11'
            return None, None, env
        if env.get('WAYLAND_DISPLAY'):
            env['GDK_BACKEND'] = 'wayland'
            return None, None, env
        raise RuntimeError('--use-display set but neither DISPLAY nor WAYLAND_DISPLAY is present')

    clean_env = {
        k: v
        for k, v in os.environ.items()
        if k
        not in (
            'WAYLAND_DISPLAY',
            'DISPLAY',
            'HYPRLAND_INSTANCE_SIGNATURE',
            'DBUS_SESSION_BUS_ADDRESS',
            'XDG_SESSION_TYPE',
            'SWAYSOCK',
        )
    }
    tmp = tempfile.mkdtemp(prefix='agentnet-wheel-disp-')
    clean_env['XDG_RUNTIME_DIR'] = tmp

    xvfb = shutil.which('Xvfb')
    if xvfb:
        rfd, wfd = os.pipe()
        proc = subprocess.Popen(
            [xvfb, '-displayfd', str(wfd), '-screen', '0', '1428x867x24', '-nolisten', 'tcp'],
            env=clean_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            pass_fds=(wfd,),
            start_new_session=True,
        )
        os.close(wfd)
        try:
            with selectors.DefaultSelector() as sel:
                sel.register(rfd, selectors.EVENT_READ)
                if not sel.select(10):
                    raise TimeoutError('Isolated Xvfb did not advertise a display')
                buf = b''
                while not buf.endswith(b'\n'):
                    chunk = os.read(rfd, 64)
                    if not chunk:
                        raise RuntimeError('Isolated Xvfb exited before ready')
                    buf += chunk
            disp = buf.decode().strip()
        finally:
            os.close(rfd)
        run_env = clean_env.copy()
        run_env.update(DISPLAY=':' + disp, GDK_BACKEND='x11')
        return proc, tmp, run_env

    sway = shutil.which('sway')
    if sway:
        cfg = os.path.join(tmp, 'sway.cfg')
        with open(cfg, 'w') as f:
            f.write('output HEADLESS-1 resolution 1428x867 scale 1\ndefault_border none\n')
        sw_env = clean_env.copy()
        sw_env.update(WLR_BACKENDS='headless', WLR_LIBINPUT_NO_DEVICES='1', XDG_SESSION_TYPE='wayland')
        proc = subprocess.Popen(
            [sway, '-c', cfg],
            env=sw_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        wl = None
        for _ in range(100):
            for fn in os.listdir(tmp):
                if fn.startswith('wayland-') and not fn.endswith('.lock'):
                    wl = fn
                    break
            if wl:
                break
            time.sleep(0.05)
        if not wl:
            os.killpg(proc.pid, signal.SIGTERM)
            raise RuntimeError('Isolated headless sway did not open a Wayland socket')
        run_env = sw_env.copy()
        run_env.update(WAYLAND_DISPLAY=wl, GDK_BACKEND='wayland')
        return proc, tmp, run_env

    shutil.rmtree(tmp, ignore_errors=True)
    raise RuntimeError('Neither Xvfb nor sway is installed for an isolated display (or run under xvfb-run with --use-display)')


def stop_isolated_display(proc, tmp):
    if proc is not None:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=2)
            except ProcessLookupError:
                pass
    if tmp:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--windows', type=int, default=1, help='Number of cold WebKitGTK windows (default: 1; use 3 for baseline parity)')
    ap.add_argument('--assets', default=str(REPO / 'internal/ui/static'), help='Static assets root containing skins/comic/')
    ap.add_argument('--from-source', action='store_true', help='Bundle internal/ui/web/src into a temp dir instead of using checked-in entry.mjs')
    ap.add_argument('--node-modules', default=str(REPO / 'internal/ui/web/node_modules'), help='node_modules path for --from-source')
    ap.add_argument('--load-media', action='store_true', help='Resolve attachment placeholders with synthetic 800x600 PNGs')
    ap.add_argument('--sync-ms', type=int, default=0, help='Optional background SSE push interval in ms')
    ap.add_argument('--use-display', action='store_true', help='Use caller DISPLAY/WAYLAND_DISPLAY (e.g. under xvfb-run)')
    ap.add_argument('--baseline', action='store_true', help='Report measurements without enforcing MEL-931 fix bounds')
    ap.add_argument('--max-boundary-gap-ms', type=float, default=95.0, help='Maximum allowed frame gap across prepend boundaries (ms)')
    ap.add_argument('--max-median-gap-ms', type=float, default=70.0, help='Maximum allowed median frame gap across prepend boundaries (ms)')
    args = ap.parse_args()

    gi_py = find_gi_python()
    static_root = pathlib.Path(args.assets).resolve()
    src_tmp, bundle_override = (None, None)
    if args.from_source:
        nm = pathlib.Path(args.node_modules).resolve()
        if not (nm / '.bin/esbuild').exists():
            raise RuntimeError(f'esbuild not found under {nm}; pass --node-modules or omit --from-source')
        src_tmp, bundle_override = build_from_source(nm)

    png_bytes = make_png(800, 600, 7)
    overview, dm = make_fixture(257, png_size=len(png_bytes))

    boot_js = f"""
const seed = {json.dumps({'overview': overview, 'dm': dm})};
const loadMedia = {str(args.load_media).lower()};
const syncEveryMs = {args.sync_ms};
let openCb = null;
const changeCbs = new Set();
const pageErrors = [];
window.addEventListener('error', e => pageErrors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', e => pageErrors.push(String(e.reason)));
const stats = {{ apiCalls: 0, fileCalls: 0, fileResolved: 0, syncPushes: 0, mutatingCalls: 0 }};
let pngBuf = null;
const host = {{
  platform: 'daemon',
  workspace: {{ id: 'mel931-webkitgtk', state: 'enrolled' }},
  onOpen(fn) {{ openCb = fn; return () => {{}}; }},
  listen(fn) {{ changeCbs.add(fn); return () => changeCbs.delete(fn); }},
  async api(p, b) {{
    stats.apiCalls++;
    if (['/api/dm/send', '/api/dm/agent/ask', '/api/act'].includes(p)) stats.mutatingCalls++;
    if (p.startsWith('/api/overview')) return structuredClone(seed.overview);
    if (p.startsWith('/api/dm?')) return structuredClone(seed.dm);
    if (p.startsWith('/api/agents')) return {{ agents: [], sessions: [] }};
    if (p.startsWith('/api/typing/status')) return {{ send: false, scopes: [] }};
    if (p.includes('/topics')) return {{ topics: [], placements: [] }};
    if (p.startsWith('/api/teams')) return {{ status: 'available', current: true, tags: true, teams: [] }};
    return {{}};
  }},
  async file() {{
    stats.fileCalls++;
    if (!loadMedia) return new Promise(() => {{}});
    if (!pngBuf) pngBuf = new Uint8Array(await (await fetch('/sample.png')).arrayBuffer());
    await new Promise(r => setTimeout(r, 10));
    stats.fileResolved++;
    return {{ bytes: pngBuf.slice(), type: 'image/png' }};
  }},
}};
const base = '/assets/skins/comic/';
const manifest = await (await fetch(base + 'skin.json')).json();
if (manifest.document) {{
  const css = new CSSStyleSheet();
  css.replaceSync((await (await fetch(base + manifest.document)).text()).replaceAll('url(m/', 'url(' + base + 'm/'));
  document.adoptedStyleSheets = [css];
}}
const shadow = document.querySelector('#skin').attachShadow({{ mode: 'open' }});
const css = new CSSStyleSheet();
css.replaceSync(await (await fetch(base + manifest.style)).text());
shadow.adoptedStyleSheets = [css];
const skinRoot = document.createElement('div');
skinRoot.className = 'skin-root';
shadow.append(skinRoot);
const mod = await import(base + manifest.entry);
await mod.mount(skinRoot, host);
openCb(seed.dm.id, 'conversation');

let syncTimer = null;
window.__wk = {{
  ready() {{
    const tl = shadow.querySelector('[data-part="timeline"]');
    return !!tl && tl.querySelectorAll('[data-mid]').length > 0;
  }},
  info() {{
    const tl = shadow.querySelector('[data-part="timeline"]');
    const box = tl.parentElement;
    const rows = [...tl.querySelectorAll('[data-mid]')];
    const rail = shadow.querySelector('[data-part="message-rail"]');
    return {{
      mounted: rows.length,
      scrollTop: +box.scrollTop.toFixed(1),
      scrollHeight: box.scrollHeight,
      clientHeight: box.clientHeight,
      railVisible: !!rail && getComputedStyle(rail).display !== 'none',
      overflowAnchor: CSS.supports('overflow-anchor', 'auto'),
    }};
  }},
  startSync() {{
    if (!syncEveryMs || syncTimer) return;
    let seq = 1;
    syncTimer = setInterval(() => {{
      seq++;
      seed.overview.seq = seq;
      seed.dm.seq = seq;
      stats.syncPushes++;
      for (const fn of changeCbs) fn({{ type: 'change', seq }});
    }}, syncEveryMs);
  }},
  stopSync() {{ if (syncTimer) {{ clearInterval(syncTimer); syncTimer = null; }} }},
  setup(px) {{
    const box = shadow.querySelector('[data-part="timeline"]').parentElement;
    box.scrollTop = px;
    box.dispatchEvent(new Event('scroll'));
    return box.scrollTop;
  }},
  startTrace() {{
    const tl = shadow.querySelector('[data-part="timeline"]');
    const box = tl.parentElement;
    const frames = [], wheels = [], mounts = [];
    let running = true, lastCount = tl.querySelectorAll('[data-mid]').length;
    const mo = new MutationObserver(() => {{
      const c = tl.querySelectorAll('[data-mid]').length;
      if (c !== lastCount) {{
        mounts.push({{ from: lastCount, to: c, delta: c - lastCount, scrollTop: +box.scrollTop.toFixed(1) }});
        lastCount = c;
      }}
    }});
    mo.observe(tl, {{ childList: true }});
    const onWheel = e => wheels.push({{ t: performance.now(), dy: +e.deltaY.toFixed(1), trusted: e.isTrusted }});
    box.addEventListener('wheel', onWheel, {{ passive: true }});
    const raf = t => {{ if (!running) return; frames.push(t); requestAnimationFrame(raf); }};
    requestAnimationFrame(raf);
    window.__stop = () => {{
      running = false;
      mo.disconnect();
      box.removeEventListener('wheel', onWheel);
      const gaps = [];
      for (let i = 1; i < frames.length; i++) gaps.push(+(frames[i] - frames[i - 1]).toFixed(1));
      const wGaps = [];
      for (let i = 1; i < wheels.length; i++) wGaps.push(+(wheels[i].t - wheels[i - 1].t).toFixed(1));
      const ids = [...tl.querySelectorAll('[data-mid]')].map(r => r.dataset.mid);
      return {{
        maxGap: Math.max(...gaps, 0),
        p95Gap: gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)] : 0,
        maxWheelGap: Math.max(...wGaps, 0),
        wheelCount: wheels.length,
        wheelTrusted: wheels.filter(w => w.trusted).length,
        medianDeltaY: wheels.length ? wheels[Math.floor(wheels.length / 2)].dy : 0,
        mounts,
        mounted: ids.length,
        dupes: ids.length - new Set(ids).size,
        scrollTop: +box.scrollTop.toFixed(1),
      }};
    }};
  }},
  async checkAnchor() {{
    const tl = shadow.querySelector('[data-part="timeline"]');
    const box = tl.parentElement;
    box.scrollTop = 500;
    box.dispatchEvent(new Event('scroll'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const beforeCount = tl.querySelectorAll('[data-mid]').length;
    box.scrollTop = 200;
    const br = box.getBoundingClientRect();
    const anchor = [...tl.querySelectorAll('[data-mid]')].find(r => {{
      const rr = r.getBoundingClientRect();
      return rr.bottom > br.top && rr.top < br.bottom;
    }});
    const beforeTop = anchor.getBoundingClientRect().top;
    box.dispatchEvent(new Event('scroll'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const afterCount = tl.querySelectorAll('[data-mid]').length;
    const drift = +Math.abs(anchor.getBoundingClientRect().top - beforeTop).toFixed(2);
    return {{ beforeCount, afterCount, drift, anchorId: anchor.dataset.mid }};
  }},
  async checkControls() {{
    const ta = shadow.querySelector('form[aria-label="Write a message"] textarea');
    const t0 = performance.now();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, 'Draft stays responsive');
    ta.dispatchEvent(new Event('input', {{ bubbles: true, composed: true }}));
    await new Promise(r => requestAnimationFrame(r));
    const composerMs = +(performance.now() - t0).toFixed(1);
    const latestBtn = [...shadow.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Latest' || / new$/.test(b.getAttribute('aria-label') || ''));
    let latestMs = null;
    if (latestBtn) {{
      const t1 = performance.now();
      latestBtn.click();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      latestMs = +(performance.now() - t1).toFixed(1);
    }}
    return {{ draft: ta.value, composerMs, latestMs }};
  }},
  async reachAll() {{
    const tl = shadow.querySelector('[data-part="timeline"]');
    const box = tl.parentElement;
    let steps = 0;
    while (tl.querySelectorAll('[data-mid]').length < 257 && steps < 40) {{
      const before = tl.querySelectorAll('[data-mid]').length;
      box.scrollTop = 10;
      box.dispatchEvent(new Event('scroll'));
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      if (tl.querySelectorAll('[data-mid]').length <= before) break;
      steps++;
    }}
    const ids = [...tl.querySelectorAll('[data-mid]')].map(r => r.dataset.mid);
    return {{
      count: ids.length,
      unique: new Set(ids).size,
      first: ids[0] || null,
      last: ids.at(-1) || null,
      steps,
      pageErrors,
      stats: {{ ...stats }},
    }};
  }},
}};
"""

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            p = self.path.split('?')[0]
            if p == '/':
                self.send_response(200)
                self.send_header('Content-Type', 'text/html')
                self.end_headers()
                self.wfile.write(
                    b'<!doctype html><meta charset="utf-8"><style>html,body,#skin{margin:0;width:100%;height:100%}</style><div id="skin"></div><script type="module" src="/boot.mjs"></script>'
                )
                return
            if p == '/boot.mjs':
                self.send_response(200)
                self.send_header('Content-Type', 'text/javascript')
                self.end_headers()
                self.wfile.write(boot_js.encode())
                return
            if p == '/sample.png':
                self.send_response(200)
                self.send_header('Content-Type', 'image/png')
                self.end_headers()
                self.wfile.write(png_bytes)
                return
            if p.startswith('/assets/'):
                rel = p[len('/assets/') :]
                cand = (
                    (bundle_override / rel[len('skins/comic/') :])
                    if (bundle_override and rel.startswith('skins/comic/'))
                    else (static_root / rel)
                )
                if not cand.is_file():
                    cand = static_root / rel
                if cand.is_file():
                    ct = (
                        'text/javascript'
                        if cand.suffix == '.mjs'
                        else 'text/css'
                        if cand.suffix == '.css'
                        else 'application/json'
                        if cand.suffix == '.json'
                        else 'font/woff2'
                        if cand.suffix == '.woff2'
                        else 'application/octet-stream'
                    )
                    self.send_response(200)
                    self.send_header('Content-Type', ct)
                    self.end_headers()
                    self.wfile.write(cand.read_bytes())
                    return
            self.send_response(404)
            self.end_headers()

        def log_message(self, *a):
            pass

    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    port = srv.server_address[1]
    windows = []
    try:
        for _ in range(args.windows):
            disp_proc, disp_tmp, run_env = start_isolated_display(args.use_display)
            try:
                child = f"""
import gi, json, time
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, Gdk, WebKit2, GLib

win = Gtk.Window()
win.set_default_size(1428, 867)
wv = WebKit2.WebView.new_with_context(WebKit2.WebContext.new_ephemeral())
win.add(wv)
win.show_all()

def js(expr, cb):
    wv.call_async_javascript_function(
        expr, -1, None, None, None, None,
        lambda v, r, _: cb(v.call_async_javascript_function_finish(r).to_string()), None
    )

def send_wheel(dy):
    ev = Gdk.Event.new(Gdk.EventType.SCROLL)
    ev.window = wv.get_window()
    ev.send_event = True
    ev.time = int(time.monotonic() * 1000) & 0xFFFFFFFF
    ev.x = 714.0
    ev.y = 433.0
    ev.direction = Gdk.ScrollDirection.SMOOTH
    ev.delta_x = 0.0
    ev.delta_y = dy
    ev.state = Gdk.ModifierType(0)
    seat = Gdk.Display.get_default().get_default_seat()
    if seat:
        ev.set_device(seat.get_pointer())
    wv.event(ev)

rep = {{'webkitVersion': f'{{WebKit2.get_major_version()}}.{{WebKit2.get_minor_version()}}.{{WebKit2.get_micro_version()}}', 'boundaries': []}}

def wait_ready():
    js('return String(window.__wk && window.__wk.ready());',
       lambda v: GLib.timeout_add(250, start) if v == 'true' else GLib.timeout_add(100, wait_ready))

def burst(px, n, dy, cb):
    def after_s(_):
        def after_st(_):
            c = [0]
            def tick():
                if c[0] >= n:
                    GLib.timeout_add(150, fin)
                    return False
                send_wheel(dy)
                c[0] += 1
                return True
            GLib.timeout_add(32, tick)
        js('window.__wk.startTrace(); return "ok";', after_st)
    def fin():
        js('return JSON.stringify(window.__stop());', lambda v: cb(json.loads(v)))
        return False
    js('return String(window.__wk.setup(' + str(px) + '));', after_s)

def start():
    def on_info(v):
        rep['initial'] = json.loads(v)
        js('window.__wk.startSync(); return "ok";', lambda _: None)
        sh = rep['initial']['scrollHeight']
        ch = rep['initial']['clientHeight']
        ctrl_start = max(1800, sh - ch - 20)
        burst(ctrl_start, 14, -1.05, on_ctrl)
    js('return JSON.stringify(window.__wk.info());', on_info)

def on_ctrl(res):
    rep['in_page'] = res
    burst(500, 32, -1.05, lambda r1: (
        rep['boundaries'].append(r1),
        burst(500, 32, -1.05, lambda r2: (
            rep['boundaries'].append(r2),
            burst(500, 32, -1.05, lambda r3: (
                rep['boundaries'].append(r3),
                check_anchor()
            ))
        ))
    ))

def check_anchor():
    js('return window.__wk.checkAnchor().then(r => JSON.stringify(r));',
       lambda v: (rep.__setitem__('anchor', json.loads(v)), check_controls()))

def check_controls():
    js('return window.__wk.checkControls().then(r => JSON.stringify(r));',
       lambda v: (rep.__setitem__('controls', json.loads(v)), reach_all()))

def reach_all():
    js('return window.__wk.reachAll().then(r => JSON.stringify(r));',
       lambda v: (rep.__setitem__('reach', json.loads(v)), js('window.__wk.stopSync(); return "ok";', lambda _: (print(json.dumps(rep), flush=True), Gtk.main_quit()))))

wv.connect('load-changed', lambda v, e: GLib.timeout_add(150, wait_ready) if e == WebKit2.LoadEvent.FINISHED else None)
wv.load_uri('http://127.0.0.1:{port}/')
GLib.timeout_add(30000, lambda: (print(json.dumps({{'error': 'timeout'}}), flush=True), Gtk.main_quit()))
Gtk.main()
"""
                p = subprocess.run([gi_py, '-c', child], env=run_env, capture_output=True, text=True, timeout=35)
                if p.returncode != 0 or not p.stdout.strip():
                    raise RuntimeError(f'WebKitGTK child failed (rc={p.returncode}): {p.stderr[:500]}')
                rep = json.loads(p.stdout.strip().splitlines()[-1])
                if 'error' in rep:
                    raise RuntimeError(f"WebKitGTK fixture error: {rep['error']}")
                windows.append(rep)
            finally:
                stop_isolated_display(disp_proc, disp_tmp)
    finally:
        srv.shutdown()
        if src_tmp:
            shutil.rmtree(src_tmp, ignore_errors=True)

    in_page_gaps = [w['in_page']['maxGap'] for w in windows]
    boundary_gaps = [b['maxGap'] for w in windows for b in w['boundaries']]
    summary = {
        'kind': 'webkitgtk-sustained-wheel-regression',
        'webkitVersion': windows[0]['webkitVersion'],
        'windows': len(windows),
        'baselineMode': args.baseline,
        'inPageMaxGapMedianMs': round(statistics.median(in_page_gaps), 1),
        'inPageMaxGapMaxMs': round(max(in_page_gaps), 1),
        'boundaryMaxGapMedianMs': round(statistics.median(boundary_gaps), 1),
        'boundaryMaxGapMaxMs': round(max(boundary_gaps), 1),
        'boundaryGapsMs': boundary_gaps,
        'runs': windows,
    }
    print(json.dumps(summary, indent=2), flush=True)

    for i, w in enumerate(windows):
        assert w['initial']['mounted'] == 24, f'win {i}: expected 24 initial rows'
        assert w['initial']['railVisible'] is True, f'win {i}: message rail must be visible at 1428x867'
        assert w['in_page']['mounts'] == [], f'win {i}: in-page control must not trigger prepend'
        assert w['in_page']['wheelTrusted'] == 14, f'win {i}: in-page wheel events must be trusted GDK input'
        assert w['reach']['pageErrors'] == [], f"win {i}: page errors: {w['reach']['pageErrors']}"
        assert w['reach']['stats']['mutatingCalls'] == 0, f'win {i}: fixture must never send messages'
        assert w['reach']['count'] == 257 and w['reach']['unique'] == 257, f"win {i}: reachAll={w['reach']}"
        assert w['reach']['first'] == f'{1:032d}' and w['reach']['last'] == f'{257:032d}', f"win {i}: range={w['reach']}"
        assert w['controls']['draft'] == 'Draft stays responsive', f"win {i}: composer control blocked"
        assert w['controls']['composerMs'] < 1000, f"win {i}: composer response took {w['controls']['composerMs']}ms"
        if not args.baseline:
            for j, b in enumerate(w['boundaries']):
                assert b['wheelTrusted'] == 32, f'win {i} b{j}: expected 32 trusted wheel events'
                assert b['dupes'] == 0, f'win {i} b{j}: duplicate rows mounted'
                assert len(b['mounts']) >= 1, f'win {i} b{j}: burst did not cross a prepend boundary'
                for m in b['mounts']:
                    assert m['delta'] <= 24, f"win {i} b{j}: scroll prepend mounted {m['delta']} rows at once"
            assert w['anchor']['afterCount'] > w['anchor']['beforeCount'], f'win {i}: anchor check did not prepend'
            assert w['anchor']['drift'] < 2.0, f"win {i}: anchor drifted {w['anchor']['drift']}px"

    if not args.baseline:
        assert summary['boundaryMaxGapMedianMs'] <= args.max_median_gap_ms, (
            f"median boundary max frame gap {summary['boundaryMaxGapMedianMs']}ms > {args.max_median_gap_ms}ms"
        )
        assert summary['boundaryMaxGapMaxMs'] <= args.max_boundary_gap_ms, (
            f"max boundary frame gap {summary['boundaryMaxGapMaxMs']}ms > {args.max_boundary_gap_ms}ms"
        )
        print('WebKitGTK sustained wheel regression PASS', flush=True)
    else:
        print('WebKitGTK sustained wheel baseline measurement COMPLETE', flush=True)


if __name__ == '__main__':
    main()
