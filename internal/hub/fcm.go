package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"time"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

type wakeState int

type wakeResult struct {
	state wakeState
	wait  time.Duration
}

type androidSender func(context.Context, string) wakeResult

const (
	wakeComplete wakeState = iota
	wakeGone
	wakeRetry
	wakeRejected
)

func newFCMSender(project string, fixture http.RoundTripper) (androidSender, error) {
	if !regexp.MustCompile(`^[a-z][a-z0-9-]{4,28}[a-z0-9]$`).MatchString(project) {
		return nil, errors.New("invalid AGENTNET_FCM_PROJECT")
	}
	client := newPushClient()
	if fixture != nil {
		client.Transport = fixture
		return fcmSender(project, client), nil
	}
	ctx := context.WithValue(context.Background(), oauth2.HTTPClient, &http.Client{Timeout: pushTimeout})
	src, err := google.DefaultTokenSource(ctx, "https://www.googleapis.com/auth/firebase.messaging")
	if err != nil {
		return nil, errors.New("FCM requires Application Default Credentials")
	}
	client.Transport = &oauth2.Transport{Source: src, Base: client.Transport}
	return fcmSender(project, client), nil
}

// No notification block: only the verified local inbox may display anything.
// A fixed target and constant data, independent of message/envelope fields.
// Never propagate provider errors, which may echo credentials or the token.
func fcmSender(project string, client *http.Client) androidSender {
	url := "https://fcm.googleapis.com/v1/projects/" + project + "/messages:send"
	return func(ctx context.Context, token string) wakeResult {
		body, _ := json.Marshal(map[string]any{"message": map[string]any{
			"token": token, "data": map[string]string{"wake": "1"},
			"android": map[string]string{"priority": "HIGH", "collapse_key": "sync", "ttl": "300s"},
		}})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
		if err != nil {
			return wakeResult{state: wakeRejected}
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return wakeResult{state: wakeRetry}
		}
		defer resp.Body.Close()
		var failure struct {
			Error struct {
				Details []struct {
					Type string `json:"@type"`
					Code string `json:"errorCode"`
				}
			}
		}
		switch {
		case resp.StatusCode == http.StatusOK:
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4<<10))
			return wakeResult{state: wakeComplete}
		case resp.StatusCode == http.StatusNotFound:
			if json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&failure) == nil {
				for _, d := range failure.Error.Details {
					if d.Type == "type.googleapis.com/google.firebase.fcm.v1.FcmError" && d.Code == "UNREGISTERED" {
						return wakeResult{state: wakeGone}
					}
				}
			}
		case resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests:
			return wakeResult{state: wakeRetry, wait: pushRetryAfter(resp.Header)}
		}
		return wakeResult{state: wakeRejected}
	}
}
