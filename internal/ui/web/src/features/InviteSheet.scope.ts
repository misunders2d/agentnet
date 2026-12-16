import type { T } from "../api";
import { personName } from "../model";
import { personRoots, personTopicEntries } from "../person-topics.mjs";
import type { Route } from "./InviteSheet.candidates";

export interface InviteScopeCopy {
  topicName: string;
  topicDescription: string;
  chatLabel: string;
  chatDescription: string;
  hasMultipleRoots: boolean;
  isSecondaryRoot: boolean;
}

/** Resolve the visible topic name and scope wording for InviteSheet using the
 *  exact same rules as PersonTopics / personTopicEntries, without altering
 *  the bound conversation or topic target. */
export function inviteScopeCopy(
  t: T.DMThread | null,
  o: T.Overview | null,
  selectedTopic: string,
  mainRoot: string,
): InviteScopeCopy {
  const roots = t && o ? personRoots(o, t) : [];
  const isPersonDM = !!t && !!mainRoot && roots.length > 0;
  const isSecondaryRoot = isPersonDM && t.id !== mainRoot;
  const hasMultipleRoots = isPersonDM && roots.length > 1;
  const peerLabel = t ? personName(t.peer) : "";

  const rootEntry = t && isSecondaryRoot
    ? personTopicEntries(roots, { [t.id]: t }, mainRoot).find((e) => e.conv === t.id && e.topic === "")
    : undefined;

  let topicName: string;
  if (selectedTopic) {
    topicName = t?.topics?.find((x) => x.id === selectedTopic)?.title || "Selected topic";
  } else if (isSecondaryRoot && t) {
    topicName = rootEntry?.title || t.main_topic?.title || "Main flow";
  } else {
    topicName = t?.main_topic?.renamed && t.main_topic.title ? t.main_topic.title : "Main flow";
  }

  if (!hasMultipleRoots) {
    return {
      topicName,
      topicDescription: "Chosen history and future messages stay within this topic, even if it is renamed.",
      chatLabel: "Whole chat",
      chatDescription: "They can take part across this chat’s topics.",
      hasMultipleRoots: false,
      isSecondaryRoot: false,
    };
  }

  const convName = isSecondaryRoot
    ? rootEntry?.title || t?.main_topic?.title || topicName
    : t?.main_topic?.renamed && t.main_topic.title ? t.main_topic.title : "Main flow";

  return {
    topicName,
    topicDescription: "Chosen history and future messages stay within this topic of this conversation, even if it is renamed.",
    chatLabel: "Whole conversation",
    chatDescription: isSecondaryRoot
      ? "They can take part across all topics in this conversation (“" + convName + "”), not other conversations with " + peerLabel + "."
      : "They can take part across all topics in this conversation, not other conversations with " + peerLabel + ".",
    hasMultipleRoots: true,
    isSecondaryRoot,
  };
}

export function inviteAfterText(
  scopeCopy: InviteScopeCopy,
  topic: string | undefined,
  route: Route | null,
  t: T.DMThread | null,
): string {
  if (topic !== undefined) {
    return route === "agent"
      ? "While active, it sees new messages in “" + scopeCopy.topicName + "” and runs only when explicitly asked. Other topics stay outside this invitation."
      : "Then only new messages and requests in “" + scopeCopy.topicName + "” while here. Other topics stay outside this invitation.";
  }
  if (scopeCopy.hasMultipleRoots && t) {
    const peerLabel = personName(t.peer);
    return route === "agent"
      ? "While active, it sees new messages in this conversation and runs only when explicitly asked; other conversations with " + peerLabel + " stay outside this invitation."
      : "Then new messages in this conversation while they’re here; other conversations with " + peerLabel + " stay outside this invitation.";
  }
  return route === "agent"
    ? t?.kind === "group"
      ? "Then new group turns while it is a member; its owner decides what runs."
      : "While active, it sees new messages in this chat and runs only when explicitly asked."
    : route === "group"
      ? "Then everything new: they become a member."
      : "Then new messages while they’re here.";
}
