#!/usr/bin/env python3
"""The packaged Linux app prepares, previews and plays a video without its page
dying; run inside private Xvfb + D-Bus, with ffmpeg for the synthetic clip.

The real AppImage content runs through its own AppRun: its shell, WebKit and
media libraries. Only the bundled backend is replaced, by one that opens a test
page. The page uses the built Comic video module. The clip has one sound
channel: WebKitGTK 2.50 then copies decoded sound in the way that killed the
page (linux.rs, SLICE_ALLOCATOR). Preparing comes first, before anything else on
the page has used media.
"""

import argparse
import functools
import http.server
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
STEPS = ("prepared", "previewed", "played", "done")
PAGE = """<!doctype html><title>AgentNet media check</title><script type="module">
const say = m => fetch("/say?" + encodeURIComponent(m), {method: "POST", cache: "no-store"});
const until = (v, name) => new Promise((ok, no) => { v["on" + name] = ok; v.onerror = () => no(Error("video error " + v.error?.message)); });
setInterval(() => say("alive"), 250);
try {
  const file = new File([await (await fetch("/clip.mp4")).blob()], "clip.mp4", {type: "video/mp4"});
  const {compressVideo} = await import("%s");
  const small = await compressVideo(file, new AbortController().signal, () => {});
  if (small === file || small.size >= file.size * .8) throw Error("not smaller: " + file.size + " -> " + small.size);
  await say("prepared");
  for (const [step, source] of [["previewed", file], ["played", small]]) {
    const v = document.createElement("video");
    v.muted = true; v.preload = "metadata"; v.src = URL.createObjectURL(source);
    document.body.append(v);
    await until(v, "loadeddata");
    if (step === "played") { const end = until(v, "ended"); await v.play(); await end; }
    await say(step);
  }
  await say("done");
} catch (e) { await say("failed: " + e); }
</script>"""


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, page, clip, said, **kwargs):
        self.page, self.clip, self.said = page, clip, said
        super().__init__(*args, **kwargs)

    extensions_map = {".mjs": "text/javascript", ".mp4": "video/mp4", "": "application/octet-stream"}

    def log_message(self, *_):
        pass

    def reply(self, body, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            self.reply(self.page, "text/html")
        elif self.path == "/clip.mp4":
            self.reply(self.clip.read_bytes(), "video/mp4")
        else:
            super().do_GET()

    def do_POST(self):
        self.said(unquote(self.path.partition("?")[2]))
        self.reply(b"ok", "text/plain")


def check(appdir):
    video = next((ROOT / "internal/ui/static/skins/comic/m/chunks").glob("Composer.video-*.mjs"))
    comic = ROOT / "internal/ui/static/skins/comic"
    with tempfile.TemporaryDirectory(prefix="agentnet-appimage-media-") as fixture:
        root = Path(fixture)
        clip = root / "clip.mp4"
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x480:rate=30,noise=alls=20:allf=t",
                        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100", "-t", "3", "-c:v", "libx264", "-preset", "ultrafast",
                        "-b:v", "6M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "1", str(clip)], check=True, timeout=60)
        # A copy of the tree by links; WebKit finds its helpers from there.
        app = root / "app"
        shutil.copytree(appdir, app, copy_function=os.link if os.stat(appdir).st_dev == os.stat(root).st_dev else shutil.copy2, symlinks=True)
        steps, last = [], [0.0]

        def said(message):
            last[0] = time.monotonic()
            if message != "alive":
                print(message, flush=True)
                steps.append(message)

        page = (PAGE % ("/" + str(video.relative_to(comic)))).encode()
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(
            Handler, directory=str(comic), page=page, clip=clip, said=said))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        backend = app / "usr/bin/agentnet"
        backend.unlink()
        event = json.dumps({"event": "page", "mode": "daemon", "url": "http://127.0.0.1:%d/" % server.server_port})
        backend.write_text("#!/bin/sh\necho '" + event + "'\nwhile read -r line; do [ \"$line\" = quit ] && exit; done\n")
        backend.chmod(0o755)
        for name in ("home", "config", "data", "cache", "runtime"):
            (root / name).mkdir(mode=0o700)
        env = {k: v for k, v in os.environ.items() if k in ("DISPLAY", "XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "LANG", "LC_ALL", "PATH")}
        # APPDIR as the AppImage runtime sets it: without it, AppRun would name
        # the build machine's media plugins.
        env.update(APPDIR=str(app), HOME=str(root / "home"), XDG_CONFIG_HOME=str(root / "config"), XDG_DATA_HOME=str(root / "data"),
                   XDG_CACHE_HOME=str(root / "cache"), XDG_RUNTIME_DIR=str(root / "runtime"), AGENTNET_HOME=str(root / "home/agentnet"),
                   GDK_BACKEND="x11")
        with (root / "app.log").open("wb") as log:
            process = subprocess.Popen([str(app / "AppRun")], env=env, stdout=log, stderr=log, start_new_session=True)
        try:
            started = time.monotonic()
            while time.monotonic() - started < 60:
                if steps and (steps[-1] == "done" or steps[-1].startswith("failed")):
                    break
                if last[0] and time.monotonic() - last[0] > 8:
                    steps.append("the page died")
                    break
                time.sleep(.1)
        finally:
            for sig in (signal.SIGTERM, signal.SIGKILL):
                try:
                    os.killpg(process.pid, sig)
                    process.wait(timeout=5)
                    time.sleep(.5)
                except (ProcessLookupError, subprocess.TimeoutExpired):
                    pass
            server.shutdown()
        if tuple(steps) != STEPS:
            text = (root / "app.log").read_text(errors="replace")
            print("\n".join(line for line in text.splitlines() if "portal" not in line and "dbus" not in line)[-3000:])
            raise SystemExit("FAIL: " + (", ".join(steps) or "the page never opened"))
    print("PASS: the packaged app prepared, previewed and played a video in one living page")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidate", type=Path, default=ROOT / "desktop/out/AgentNet-linux-x86_64.AppImage",
                        help="the AppImage, or its extracted squashfs-root")
    candidate = parser.parse_args().candidate.resolve()
    if candidate.is_dir():
        return check(candidate)
    with tempfile.TemporaryDirectory(prefix="agentnet-appimage-extract-") as extract:
        subprocess.run([str(candidate), "--appimage-extract"], cwd=extract, stdout=subprocess.DEVNULL, timeout=90, check=True)
        check(Path(extract) / "squashfs-root")


if __name__ == "__main__":
    main()
