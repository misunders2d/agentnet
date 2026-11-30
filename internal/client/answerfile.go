package client

import (
	"errors"
	"os"
	"unicode/utf8"

	"github.com/misunders2d/agentnet/internal/envelope"
)

const (
	answerFileName = "answer.md"
	answerFileNote = "The full answer is attached as answer.md."
	answerHeadSize = 16 << 10
)

// sendAnswer keeps a reply inline whenever its complete envelope fits. Only a
// size error before the outbox transaction may retry with the full text as a
// file. The normal send path spools it and commits it with the same reply and
// job claim. Once stored, ownership and retry belong to the outbox.
func (a *Agent) sendAnswer(text, status string, send func(string, []OutgoingFile) (stored bool, err error)) error {
	if len(text) < envelope.MaxCiphertext {
		stored, err := send(text, nil)
		if stored || !errors.Is(err, envelope.ErrMessageTooLarge) {
			return err
		}
	}
	// Confirming a proposal uses its exact inline body as the task.
	if status == envelope.StatusProposal {
		return envelope.ErrMessageTooLarge
	}

	f, err := os.CreateTemp(a.home, outFilePrefix+"*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.WriteString(text)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	files := []OutgoingFile{{Path: f.Name(), Name: answerFileName}}
	for n := min(answerHeadSize, len(text)); ; n /= 2 {
		for n > 0 && n < len(text) && !utf8.RuneStart(text[n]) {
			n--
		}
		body := answerFileNote
		if n > 0 {
			body = text[:n] + "\n\n" + body
		}
		stored, err := send(body, files)
		if stored || n == 0 || !errors.Is(err, envelope.ErrMessageTooLarge) {
			return err
		}
	}
}
