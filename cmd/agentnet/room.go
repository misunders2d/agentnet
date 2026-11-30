package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"github.com/misunders2d/agentnet/internal/client"
	"github.com/misunders2d/agentnet/internal/protocol"
)

func runRoom(ctx context.Context, a *client.Agent, args []string, out io.Writer) error {
	if len(args) == 0 {
		return errors.New("usage: room ask | room wait | room file | room organize | room react | room send | room topics")
	}
	if args[0] == "file" {
		if len(args) != 4 {
			return errors.New("usage: room file MESSAGE_LID AUTHOR_KEY SHA256")
		}
		cause := os.Getenv(client.AgentRequestEnv)
		const needsRun = "room file belongs to the current admitted native agent request"
		if !inRun() || receiverRun() || cause == "" {
			return errors.New(needsRun)
		}
		attempt, err := strconv.Atoi(os.Getenv(client.AgentAttemptEnv))
		if id, n, warm := a.RunCause(cause); warm {
			cause, attempt, err = id, n, nil
		}
		if err != nil || cause == "" || attempt < 1 {
			return errors.New(needsRun)
		}
		r, err := a.OpenRunFile(ctx, cause, attempt, protocol.GrantRef{LID: args[1], Fingerprint: args[2]}, args[3])
		if err != nil {
			return err
		}
		defer r.Close()
		_, err = io.Copy(out, r)
		return err
	}
	if args[0] == "organize" {
		if err := receiverGuard(a, "room organize", "topic organization", ""); err != nil {
			return err
		}
		cause := os.Getenv(client.AgentRequestEnv)
		attempt, err := strconv.Atoi(os.Getenv(client.AgentAttemptEnv))
		if id, n, warm := a.RunCause(cause); warm { // a warm session's current turn
			cause, attempt, err = id, n, nil
		}
		if err != nil || cause == "" {
			return errors.New("topic organization belongs to the current admitted native agent request")
		}
		fs := flag.NewFlagSet("room organize", flag.ContinueOnError)
		topic := fs.String("topic", "", "active destination topic")
		fresh := fs.Bool("new", false, "create a topic for this selection")
		title := fs.String("title", "", "local title for the new topic")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if len(fs.Args()) == 0 || !*fresh && *topic == "" {
			return errors.New("usage: room organize --topic ID | --new [--title TITLE] MESSAGE_LID...")
		}
		main := *topic == "main"
		if main {
			*topic = ""
		}
		sent, err := a.OrganizeAgentTopic(ctx, cause, attempt, client.TopicOrganizationRequest{IDs: fs.Args(), Topic: *topic, New: *fresh, Title: *title, Main: main})
		if err != nil {
			return err
		}
		fmt.Fprintln(out, sent.LID, sent.State)
		if link, e := a.OrganizationLink(sent); e == nil {
			fmt.Fprintln(out, link)
		} else {
			fmt.Fprintln(out, "Destination link unavailable; the move remains stored.")
		}
		return nil
	}
	if args[0] == "react" {
		if err := receiverGuard(a, "room react", "an agent reaction", ""); err != nil {
			return err
		}
		fs := flag.NewFlagSet("room react", flag.ContinueOnError)
		pid := fs.String("pid", "", "this host's current agent participation")
		message := fs.String("message", "", "exact ordinary message logical ID")
		key := fs.String("key", "", "original message author fingerprint")
		remove := fs.Bool("remove", false, "remove this agent's reaction")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *pid == "" || *message == "" || *key == "" || len(fs.Args()) != 1 {
			return errors.New("usage: room react --pid PID --message LID --key AUTHOR_KEY [--remove] EMOJI")
		}
		part, err := a.Participation(*pid)
		if err != nil {
			return err
		}
		sent, err := a.SendAgentReaction(ctx, *pid, client.ControlRef{Conv: part.Conv, ID: *message, Fingerprint: *key}, fs.Args()[0], *remove)
		if err != nil {
			return err
		}
		fmt.Fprintln(out, sent.ID, sent.State)
		return nil
	}
	if args[0] == "send" {
		if err := receiverGuard(a, "room send", "a proactive message", ""); err != nil {
			return err
		}
		fs := flag.NewFlagSet("room send", flag.ContinueOnError)
		pid := fs.String("pid", "", "your active participation PID from the run roster")
		topic := fs.String("topic", "", "existing topic ID (find with room topics --pid PID); defaults to the running request's topic, otherwise the invited topic or Main")
		var files []client.OutgoingFile
		fs.Func("file", "attach a file (repeatable)", func(path string) error { files = append(files, client.OutgoingFile{Path: path}); return nil })
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *pid == "" || len(fs.Args()) == 0 && len(files) == 0 {
			return errors.New("usage: room send --pid PID [--topic ID] [--file PATH]... [TEXT]")
		}
		cause, attempt, err := roomAgentRun(a)
		if err != nil {
			return err
		}
		body := strings.Join(fs.Args(), " ")
		var sent client.ConvSent
		if cause == "" {
			sent, err = a.SendAgentMessage(ctx, *pid, *topic, body, files...)
		} else {
			var destination *string
			fs.Visit(func(f *flag.Flag) {
				if f.Name == "topic" {
					destination = topic
				}
			})
			sent, err = a.SendAgentMessageForRun(ctx, *pid, cause, attempt, destination, body, files...)
		}
		if err != nil {
			return err
		}
		fmt.Fprintln(out, sent.ID, sent.State)
		if sent.Detail != "" {
			fmt.Fprintln(out, sent.Detail)
		}
		if sent.Note != "" {
			fmt.Fprintln(out, sent.Note)
		}
		return nil
	}
	if args[0] == "topics" {
		if err := receiverGuard(a, "room topics", "outside its reply context", ""); err != nil {
			return err
		}
		fs := flag.NewFlagSet("room topics", flag.ContinueOnError)
		pid := fs.String("pid", "", "your own participation PID from the run prompt")
		asJSON := fs.Bool("json", false, "output JSON")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *pid == "" || fs.NArg() != 0 {
			return errors.New("usage: room topics --pid PID [--json]")
		}
		cause, attempt, err := roomAgentRun(a)
		if err != nil {
			return err
		}
		if cause == "" {
			return errors.New("room topics belongs to a running agent request")
		}
		topics, err := a.RoomTopics(*pid, cause, attempt)
		if err != nil {
			return err
		}
		if *asJSON {
			return json.NewEncoder(out).Encode(topics)
		}
		for _, topic := range topics {
			fmt.Fprintf(out, "%s\t%s\t%q\n", topic.ID, topic.State, topic.Title)
		}
		return nil
	}
	cause := os.Getenv(client.RoomRequestEnv)
	if id, _, warm := a.RunCause(cause); warm { // a warm session's current turn
		cause = id
	}
	if cause == "" {
		return errors.New("room asks and waits belong to a running group agent request")
	}
	ref := ""
	switch args[0] {
	case "ask":
		fs := flag.NewFlagSet("room ask", flag.ContinueOnError)
		pid := fs.String("pid", "", "other group agent's exact roster PID")
		kind := fs.String("kind", "question", "task to delegate work, question to ask for information")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *pid == "" || len(fs.Args()) == 0 {
			return errors.New("choose --pid and write a question or task")
		}
		sent, err := a.SendRoomAsk(ctx, cause, *pid, *kind, strings.Join(fs.Args(), " "))
		if err != nil {
			return err
		}
		ref = sent.LID
		fmt.Fprintln(out, "request", ref, "stored; waiting for its correlated reply")
	case "wait":
		if len(args) != 2 {
			return errors.New("usage: room wait REQUEST_ID")
		}
		ref = args[1]
	default:
		return errors.New("usage: room ask | room wait")
	}
	// Existing local daemon wakes only; no timer or extra Hub stream.
	reply, err := a.AwaitRoomReply(ctx, cause, ref)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "reply %s from agent participation %s\n%s\n", reply.ReplyTo, reply.PID, reply.Body)
	return nil
}

func roomAgentRun(a *client.Agent) (string, int, error) {
	cause := os.Getenv(client.AgentRequestEnv)
	if !inRun() || cause == "" {
		return "", 0, nil
	}
	if id, attempt, warm := a.RunCause(cause); warm {
		if id == "" {
			return "", 0, client.ErrNoWarmTurn
		}
		return id, attempt, nil
	}
	attempt, err := strconv.Atoi(os.Getenv(client.AgentAttemptEnv))
	if err != nil || attempt < 1 {
		return "", 0, errors.New("room command requires the current agent request attempt")
	}
	return cause, attempt, nil
}
