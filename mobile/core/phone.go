package core

import (
	"context"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/ui"
)

func (p *phoneProvider) NotificationLanding(id, conv, direction string) (client.NativeNotification, error) {
	return p.session.a.NotificationLanding(id, conv, direction)
}

// phoneProvider retains the existing native provider and its authorization
// checks while refusing operations that configure execution on this phone.
type phoneProvider struct {
	*ui.Live
	available   func() bool
	wakeChanged func()
	address     string
	session     *Session
}

func phoneUnsupported() error {
	return ui.Refuse("This Android device cannot run or configure local assistants. Use your linked agent computer.")
}
func (p *phoneProvider) Act(x ui.Action) (string, error) {
	switch x.Do {
	case ui.DoAccept, ui.DoAcceptAlways, ui.DoApprove, ui.DoGrantTasks, ui.DoContinue, ui.DoCancel:
		return "", phoneUnsupported()
	}
	// Only the resulting current state can clear a native notice. A successful
	// stale read may leave deliberate unread or a pending decision intact.
	return p.Live.Act(x)
}
func (p *phoneProvider) SetResponder(ui.ResponderChange) (string, error) {
	return "", phoneUnsupported()
}
func (p *phoneProvider) ChangeAgent(context.Context, ui.AgentCatalogChange) (ui.AgentCatalogChangeResult, error) {
	return ui.AgentCatalogChangeResult{}, phoneUnsupported()
}
func (p *phoneProvider) CreateFolder(string, string) (ui.FolderView, error) {
	return ui.FolderView{}, phoneUnsupported()
}
func (p *phoneProvider) Folders(string) (ui.FoldersView, error) {
	return ui.FoldersView{}, phoneUnsupported()
}
func (p *phoneProvider) AssistantSetup(context.Context, ui.AssistantSetupRequest) (ui.AssistantSetupView, error) {
	return ui.AssistantSetupView{Local: false, Harnesses: []ui.AssistantSetupHarness{}, Note: "Set up assistants on your linked agent computer."}, nil
}
func (p *phoneProvider) Overview() (ui.Overview, error) {
	v, e := p.Live.Overview()
	p.linkDiagnostics(&v)
	v.ReplyReceivers = false
	if v.Notify != nil {
		ok := p.available != nil && p.available()
		v.Notify.Available = ok
		v.Notify.Native = ok
	}
	return v, e
}
func (p *phoneProvider) Send(d ui.Draft) (ui.Sent, error) {
	if d.ReplyReceiver != nil && d.ReplyReceiver.Kind != "human" && (d.ReplyReceiver.Host == nil || d.ReplyReceiver.Host.Address == p.address) {
		return ui.Sent{}, phoneUnsupported()
	}
	return p.Live.Send(d)
}
func (p *phoneProvider) SendDM(d ui.DMDraft) (ui.Sent, error) {
	if d.ReplyReceiver != nil && d.ReplyReceiver.Kind != "human" && (d.ReplyReceiver.Host == nil || d.ReplyReceiver.Host.Address == p.address) {
		return ui.Sent{}, phoneUnsupported()
	}
	return p.Live.SendDM(d)
}

func (p *phoneProvider) NotifyEnable() (string, error) {
	if p.available == nil || !p.available() {
		return "", ui.Refuse("Native notifications are unavailable on this device.")
	}
	return p.afterAlerts(p.Live.NotifyEnable())
}

func (p *phoneProvider) NotifyDisable() (string, error) {
	return p.afterAlerts(p.Live.NotifyDisable())
}

func (p *phoneProvider) afterAlerts(note string, err error) (string, error) {
	if err == nil && p.wakeChanged != nil {
		p.wakeChanged()
	}
	return note, err
}

func (p *phoneProvider) TopicOverview() (ui.Overview, error) {
	v, e := p.Live.TopicOverview()
	p.linkDiagnostics(&v)
	if v.Notify != nil {
		ok := p.available != nil && p.available()
		v.Notify.Available = ok
		v.Notify.Native = ok
	}
	return v, e
}
func (p *phoneProvider) AskAgent(d ui.AgentAsk) (ui.Sent, error) {
	if d.ReplyReceiver != nil && d.ReplyReceiver.Kind != "human" && (d.ReplyReceiver.Host == nil || d.ReplyReceiver.Host.Address == p.address) {
		return ui.Sent{}, phoneUnsupported()
	}
	return p.Live.AskAgent(d)
}

// Terminal transport errors must not leave a phone claiming it is waiting
// on an active stream. This adds diagnostics only, never changes link state.
func (p *phoneProvider) linkDiagnostics(v *ui.Overview) {
	if p.session == nil {
		return
	}
	p.session.mu.Lock()
	failure := p.session.lastError
	p.session.mu.Unlock()
	v.TransportError = failure
	if v.Link == nil || v.Link.State != "pending" {
		return
	}
	if failure != "" {
		if v.Link.Detail != "" {
			v.Link.Detail += " "
		}
		v.Link.Detail += "The connection stopped: " + failure
	}
}
