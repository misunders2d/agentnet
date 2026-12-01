package static

import (
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net/http"
)

// The HTML file viewer (web/src/features/Message.files.html.tsx). A received
// .html file is untrusted and never runs in the app page. The page frames a
// fixed same-origin frame document (HTMLFramePath); that frames the shell
// (HTMLViewPath), which takes the file's text once and writes it into its own
// document. The file then runs under the shell's response policy, not the
// page's: an iframe made from blob: or srcdoc inherits the page's policy,
// which blocks the inline styles and scripts most reports use.
//
// The shell's policy always carries sandbox without allow-same-origin, so it
// is an opaque origin even when opened as a top-level page: it never reaches
// the app's cookies, storage, service worker or native bridges. Offline
// (HTMLViewPath) runs none of the file's scripts: script-src allows only the
// shell's own bootstrap, by hash, so the file's inline scripts, event
// handler attributes and javascript: URLs are refused, and so are nested
// srcdoc, data: and blob: frames, which inherit the policy. Inline styles and
// data:/blob: URLs still render. Without scripts nothing can signal out:
// WebRTC, which no policy governs, needs a script. Online
// (HTMLViewOnlinePath), opened only by the person's explicit "Load online
// content", runs the file's scripts and also allows https: subresources and
// wss: sockets. Neither allows https: frames.
//
// The frame document exists for one reason: the engine checks a frame's own
// navigations (location=, meta refresh, form submission) against its parent's
// frame policy, before the desktop's navigation handler ever sees them
// (desktop/src-tauri allow_navigation opens outside URLs in the system
// browser). The page's frame-src also allows the YouTube player (and Google
// sign-in on a relay), so the shell's parent must not be the page: the frame
// document's child-src allows only this origin. A held navigation shows the
// engine's blocked page and no request leaves. (The Navigation API cannot
// hold them: its events are disabled in an opaque origin.) The frame
// document relays the text in and the shell's two requests out: a clicked
// link, which the page only offers, and Escape.
//
// Both documents are secret-free, need no session and answer the same on the
// daemon and the relay. Their policies avoid the tokens other wrappers
// rewrite in the page policy ("frame-src ", "connect-src 'self'",
// "script-src 'self'", "style-src 'self'"; google_policy.go,
// workspaces_origins.go, setup.go): child-src and default-src cover frames.
const (
	HTMLFramePath       = "/html-frame"
	HTMLFrameOnlinePath = "/html-frame-online"
	HTMLViewPath        = "/html-view"
	HTMLViewOnlinePath  = "/html-view-online"
)

// allow-scripts is for the shell's bootstrap; offline, script-src lets
// nothing else run. Online, script-src needs 'unsafe-inline' for the file's
// own inline code; a hash or nonce in the same script-src would switch
// 'unsafe-inline' off, so the bootstrap is allowed by it too.
const htmlViewSandbox = "sandbox allow-scripts allow-forms"

func htmlViewPolicy(online bool) string {
	script, src, connect, form := "'sha256-"+htmlViewBootHash+"'", "data: blob:", "data: blob:", "'none'"
	if online {
		// https: does not cover secure sockets (CSP scheme matching).
		script, src, connect, form = "'unsafe-inline' 'unsafe-eval' data: blob: https:", "data: blob: https:", "data: blob: https: wss:", "https:"
	}
	return htmlViewSandbox + "; default-src 'none'; script-src " + script + "; style-src 'unsafe-inline' " + src +
		"; img-src " + src + "; font-src " + src + "; media-src " + src + "; connect-src " + connect + "; child-src data: blob:" +
		"; form-action " + form + "; frame-ancestors 'self'"
}

// HTMLViewPolicy is the shell's Content-Security-Policy, offline or online.
func HTMLViewPolicy(online bool) string { return htmlViewPolicy(online) }

// htmlViewBoot runs once in the shell. It takes the first message from its
// parent (the frame document) that carries html, writes it, then turns link
// clicks and Escape into requests the page decides on: a link the person
// clicked (a trusted click, not one the file's script made) is offered,
// never opened from here. Same-document (fragment) links still scroll.
const htmlViewBoot = `(()=>{"use strict";
const P=parent;if(P===window)return;
const say=m=>{try{P.postMessage(m,"*")}catch(_){}};
const away=u=>{try{const d=new URL(u,location.href);return /^https?:$/.test(d.protocol)&&d.origin!==location.origin?d.href:""}catch(_){return ""}};
let done=false;
const take=e=>{
 if(done||e.source!==P||!e.data||typeof e.data.html!=="string")return;
 done=true;removeEventListener("message",take);
 document.open();document.write(e.data.html);document.close();
 addEventListener("click",c=>{
  const a=c.target&&c.target.closest?c.target.closest("a[href],area[href]"):null;
  if(!a)return;
  const href=a.href&&a.href.baseVal!==undefined?a.href.baseVal:a.href;
  let d;try{d=new URL(href,location.href)}catch(_){return}
  if(d.origin===location.origin&&d.pathname===location.pathname&&d.search===location.search)return;
  c.preventDefault();
  const u=c.isTrusted?away(d.href):"";if(u)say({agentnetHtmlView:"open",url:u});
 },true);
 addEventListener("keydown",k=>{if(k.key==="Escape")say({agentnetHtmlView:"close"})},true);
};
addEventListener("message",take);
})();`

var htmlViewBootHash = func() string { s := sha256.Sum256([]byte(htmlViewBoot)); return base64.StdEncoding.EncodeToString(s[:]) }()

const htmlViewShell = `<!doctype html><html><head><meta charset="utf-8"><title>File</title><script>` + htmlViewBoot + `</script></head><body></body></html>`

// HTMLViewShell is the shell document's bytes.
func HTMLViewShell() []byte { return []byte(htmlViewShell) }

// htmlFrameBoot runs in the frame document, which is this origin's own code.
// It frames the shell (offline or online, by its own path), passes on the
// text its parent page posts (once, after the shell's first load) and
// forwards only the shell's two request shapes back to the page.
const htmlFrameBoot = `(()=>{"use strict";
if(parent===window)return;
const own=location.origin,online=location.pathname===` + `"` + HTMLFrameOnlinePath + `"` + `;
const b=document.body,f=document.createElement("iframe");
document.documentElement.style.height="100%";b.style.height="100%";b.style.margin="0";
f.style.border="0";f.style.display="block";f.style.width="100%";f.style.height="100%";f.style.background="#fff";
f.setAttribute("sandbox","allow-scripts allow-forms");f.referrerPolicy="no-referrer";f.title="File";
f.src=online?"` + HTMLViewOnlinePath + `":"` + HTMLViewPath + `";
let html=null,ready=false,sent=false;
const give=()=>{if(sent||!ready||html===null||!f.contentWindow)return;sent=true;f.contentWindow.postMessage({html},"*");html=null};
f.addEventListener("load",()=>{if(!ready){ready=true;give()}});
addEventListener("message",e=>{
 const d=e.data;
 if(e.source===parent&&e.origin===own){if(d&&typeof d.html==="string"&&html===null&&!sent){html=d.html;give()}return}
 if(e.source!==f.contentWindow||!d)return;
 if(d.agentnetHtmlView==="close")parent.postMessage({agentnetHtmlView:"close"},own);
 else if(d.agentnetHtmlView==="open"&&typeof d.url==="string"&&d.url.length<=4096)parent.postMessage({agentnetHtmlView:"open",url:d.url},own);
});
b.append(f);
})();`

const htmlFrame = `<!doctype html><html><head><meta charset="utf-8"><title>File</title></head><body><script>` + htmlFrameBoot + `</script></body></html>`

var htmlFrameHash = func() string { s := sha256.Sum256([]byte(htmlFrameBoot)); return base64.StdEncoding.EncodeToString(s[:]) }()

// The frame document runs only its own script (by hash) and frames only this
// origin: the shell.
func htmlFramePolicy() string {
	return "default-src 'none'; script-src 'sha256-" + htmlFrameHash + "'; child-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
}

// HTMLFramePolicy is the frame document's Content-Security-Policy.
func HTMLFramePolicy() string { return htmlFramePolicy() }

// HTMLFrame is the frame document's bytes.
func HTMLFrame() []byte { return []byte(htmlFrame) }

// ServeHTMLView answers r when it asks for the frame document or the shell
// and reports whether it did. It sets every header itself, replacing what a
// caller set for its own pages (frame-ancestors 'none', X-Frame-Options DENY).
func ServeHTMLView(w http.ResponseWriter, r *http.Request) bool {
	var policy, body string
	switch r.URL.Path {
	case HTMLViewPath, HTMLViewOnlinePath:
		policy, body = htmlViewPolicy(r.URL.Path == HTMLViewOnlinePath), htmlViewShell
	case HTMLFramePath, HTMLFrameOnlinePath:
		policy, body = htmlFramePolicy(), htmlFrame
	default:
		return false
	}
	h := w.Header()
	h.Del("X-Frame-Options")
	h.Set("Content-Security-Policy", policy)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-DNS-Prefetch-Control", "off")
	h.Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		h.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return true
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	if r.Method == http.MethodGet {
		_, _ = io.WriteString(w, body)
	}
	return true
}
