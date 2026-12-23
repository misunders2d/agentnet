package client

import (
	"regexp"
	"strings"
	"unicode/utf16"
)

// This is presentation grammar, matching skins/shared/collective-mentions.mjs
// and model.ts. It neither resolves recipients nor grants any authority.
var previewMention = regexp.MustCompile(`\[@([^\[\]\r\n]{1,80})\]\((agentnet:[^\s()]+)\)`)

// BodyPreview makes complete canonical mention labels readable before bounding
// a message's first line. Literal names must use their existing plain clipping.
func BodyPreview(body string) string {
	line, _, _ := strings.Cut(MaskSpoilers(body), "\n")
	return firstLine(mentionWords(line))
}

func mentionWords(text string) string {
	return previewMention.ReplaceAllStringFunc(text, func(anchor string) string {
		parts := previewMention.FindStringSubmatch(anchor)
		units := 0
		for _, r := range parts[1] {
			units += utf16.RuneLen(r)
		}
		if units > 80 || !previewMentionTarget(parts[2]) {
			return anchor
		}
		return "@" + parts[1]
	})
}

const forwardTime = `\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z`

var (
	// A reply's own quote, as web/src/reply-quote.mjs writes it.
	noticeQuote = regexp.MustCompile(`\A(?:> .+\n)+> \[\]\(agentnet:quote/v1/[A-Za-z0-9_-]{1,64}/(?:0|[1-9]\d{0,6})/[1-9]\d{0,3}\)(?:\n\n|\z)`)
	// The first message of a forward, as contributionText and transferQuoteText write it.
	noticeForward = regexp.MustCompile(`\AShared by \S+ at ` + forwardTime + ` · quoted (?:context|topic snapshot) from another chat\.\n\nOriginal speakers [^\n]+\n\n[^\n]+ — ` + forwardTime + `\n\n((?:> [^\n]*\n)+)\n\[Open source message\]\(agentnet:message/[0-9a-f]{32}(?:\?conv=[0-9a-f]{64})?\)\n`)
	// Whole-line media, as web/src/features/media-pack.mjs writes it.
	noticePack  = regexp.MustCompile(`(?m)^([^\x00-\x7F]\S*) \[(GIF|Sticker) · ([^·\[\]\n]+) · an1/[a-z0-9-]+\]$`)
	noticeKlipy = regexp.MustCompile(`(?m)^(🎞️|🏷️) \[(GIF|Sticker) · KLIPY · ([a-zA-Z0-9][a-zA-Z0-9_-]{0,127})\]$`)
	klipySuffix = regexp.MustCompile(`-(?:-[a-zA-Z0-9_-]{9}|[a-zA-Z0-9_]{10})$`)
	klipyDashes = regexp.MustCompile(`[-_]+`)
	// Inline formatting around words. Code comes first and stays literal.
	noticeMarks = regexp.MustCompile("`([^`\\n]+)`" + `|\[([^\[\]\n]+)\]\(https?://[^\s()]+\)|\*\*(\S|\S.*?\S)\*\*|~~(\S|\S.*?\S)~~|\^\^(\S|\S.*?\S)\^\^`)
)

// noticeWords is a message body as a notification says it: what the chat list
// shows for the same message, never the text's own codes. A line that is not
// exactly one of them stays as typed.
func noticeWords(body string) string {
	body = noticeQuote.ReplaceAllString(body, "")
	forwarded := ""
	if first := noticeForward.FindStringSubmatch(body); first != nil {
		forwarded = "Forwarded: "
		body = strings.ReplaceAll(strings.TrimPrefix(first[1], "> "), "\n> ", "\n")
		// Hidden text is hidden first: its opening mark may stand in the quote.
		body = noticeQuote.ReplaceAllString(MaskSpoilers(strings.TrimSuffix(body, "\n")), "")
	}
	text := MaskSpoilers(body)
	text = noticeKlipy.ReplaceAllStringFunc(text, func(line string) string {
		parts := noticeKlipy.FindStringSubmatch(line)
		if (parts[1] == "🎞️") != (parts[2] == "GIF") {
			return line
		}
		// The provider's tracking suffix is no part of the name.
		name := parts[3]
		if suffix := klipySuffix.FindString(name); strings.HasPrefix(suffix, "--") || strings.ContainsAny(suffix, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789") {
			name = strings.TrimSuffix(name, suffix)
		}
		return mediaWords(parts[1], klipyDashes.ReplaceAllString(name, " "), parts[2])
	})
	text = noticePack.ReplaceAllStringFunc(text, func(line string) string {
		parts := noticePack.FindStringSubmatch(line)
		return mediaWords(parts[1], parts[3], parts[2])
	})
	return forwarded + plainMarks(mentionWords(text))
}

func mediaWords(emoji, name, kind string) string {
	if kind == "Sticker" {
		kind = "sticker"
	}
	return emoji + " " + name + " " + kind
}

func plainMarks(text string) string {
	return noticeMarks.ReplaceAllStringFunc(text, func(marked string) string {
		parts := noticeMarks.FindStringSubmatch(marked)
		if parts[1] != "" {
			return parts[1]
		}
		return plainMarks(parts[2] + parts[3] + parts[4] + parts[5])
	})
}

func previewMentionTarget(href string) bool {
	const collective = "agentnet:collective/v1/"
	if payload, ok := strings.CutPrefix(href, collective); ok {
		if len(payload) == 0 || len(payload) > 280000 {
			return false
		}
		refs := strings.Split(payload, ",")
		if len(refs) > 4096 {
			return false
		}
		for _, ref := range refs {
			if len(ref) < 3 || ref[1] != '.' || !strings.ContainsRune("pga", rune(ref[0])) || !previewMentionID(ref[2:]) {
				return false
			}
		}
		return true
	}
	for _, kind := range []string{"person", "guest", "agent"} {
		if id, ok := strings.CutPrefix(href, "agentnet:"+kind+"/"); ok {
			return previewMentionID(id)
		}
	}
	return false
}

func previewMentionID(id string) bool {
	if len(id) == 0 || len(id) > 64 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}
