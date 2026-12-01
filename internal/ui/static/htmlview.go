package static

import (
	"io"
	"net/http"
)

// The HTML file viewer's shell (web/src/features/Message.files.html.tsx).
// A received .html file is untrusted: the page frames this fixed shell, the
// shell takes the file's text once from its parent (postMessage) and writes
// it into its own document. The file then runs under the shell's response
// policy, not the page's: an iframe made from blob: or srcdoc inherits the
// page's policy, which blocks the inline styles and scripts most reports use.
//
// The policy always carries sandbox without allow-same-origin, so the shell
// is an opaque origin even when opened as a top-level page: it never reaches
// the app's cookies, storage, service worker or native bridges. It has no
// secret, needs no session and answers the same on the daemon and the relay.
//
// Offline (HTMLViewPath) lets nothing leave: only inline code and data:/blob:
// URLs. Online (HTMLViewOnlinePath), opened only by the person's explicit
// "Load online content", also allows https:. The frame's own navigations
// (location=, meta refresh, form submission) are held by the page's
// frame-src, which allows only this origin and the YouTube player: the frame
// shows the engine's blocked page and no request leaves. The Navigation API
// cannot hold them first: its events are disabled in an opaque origin. A
// clicked link is offered to the person by the page, never followed.
//
// The policies avoid the tokens other wrappers rewrite in the page policy
// ("frame-src ", "connect-src 'self'", "script-src 'self'", "style-src
// 'self'"; google_policy.go, workspaces_origins.go, setup.go): default-src
// and child-src cover frames, so those rewrites leave the shell unchanged.
const (
	HTMLViewPath       = "/html-view"
	HTMLViewOnlinePath = "/html-view-online"
)

// The script needs 'unsafe-inline' for the file's own inline code; a hash or
// nonce in the same script-src would switch 'unsafe-inline' off, so the
// bootstrap is allowed by it too.
const htmlViewSandbox = "sandbox allow-scripts allow-forms"

func htmlViewPolicy(online bool) string {
	src := "data: blob:"
	form := "'none'"
	if online {
		src += " https:"
		form = "https:"
	}
	return htmlViewSandbox + "; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' " + src + "; style-src 'unsafe-inline' " + src +
		"; img-src " + src + "; font-src " + src + "; media-src " + src + "; connect-src " + src + "; child-src " + src +
		"; form-action " + form + "; frame-ancestors 'self'"
}

// HTMLViewPolicy is the shell's Content-Security-Policy, offline or online.
func HTMLViewPolicy(online bool) string { return htmlViewPolicy(online) }

// htmlViewBoot runs once in the shell. It takes the first message from its
// parent that carries html, writes it, then turns link clicks and Escape
// into requests the page decides on: a link the person clicked (a trusted
// click, not one the file's script made) is offered, never opened from
// here. Same-document (fragment) links still scroll.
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

const htmlViewShell = `<!doctype html><html><head><meta charset="utf-8"><title>File</title><script>` + htmlViewBoot + `</script></head><body></body></html>`

// HTMLViewShell is the shell document's bytes.
func HTMLViewShell() []byte { return []byte(htmlViewShell) }

// ServeHTMLView answers r when it asks for the shell and reports whether it
// did. It sets every header itself, replacing whatever a caller set for its
// own pages (frame-ancestors 'none', X-Frame-Options DENY).
func ServeHTMLView(w http.ResponseWriter, r *http.Request) bool {
	online := r.URL.Path == HTMLViewOnlinePath
	if !online && r.URL.Path != HTMLViewPath {
		return false
	}
	h := w.Header()
	h.Del("X-Frame-Options")
	h.Set("Content-Security-Policy", htmlViewPolicy(online))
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
		_, _ = io.WriteString(w, htmlViewShell)
	}
	return true
}
