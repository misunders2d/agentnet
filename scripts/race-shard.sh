#!/bin/bash
# One shard of the race suite, for CI's parallel race jobs. "others" runs all
# non-client packages, splitting cmd/agentnet in two and internal/ui in three
# sequential partitions so each invocation keeps the existing 600-second bound.
# "ui-0"/"ui-1"/"ui-2" rerun those UI partitions. CI runs "others" as two
# parallel jobs: "others-0" (the other packages and both cmd partitions) and
# "others-1" (the three UI partitions); together they are exactly "others". "client-K" is every COUNT-th
# client test starting at K (0-based). cmd-0/cmd-1 select CLI partitions.
# UI always uses three partitions and cmd always two; COUNT is
# client-only. The full others and client shards run every test once, with each
# race invocation bounded at 600 seconds per package.
# CI runs client-0 … client-27 with COUNT 28 (owner-approved November 30, 2026;
# 24 from November 9 outgrew the 600-second bound with v0.11.15).
# Usage: scripts/race-shard.sh others|others-0|others-1|client-K|cmd-0|cmd-1|ui-0|ui-1|ui-2 [COUNT]
set -euo pipefail
cd "$(dirname "$0")/.."
shard=${1:-}
count=${2:-28}
if ! [[ "$count" =~ ^[1-9][0-9]*$ ]] ||
   ! [[ "$shard" =~ ^others(-[01])?$ || "$shard" =~ ^(client|cmd|ui)-[0-9]+$ ]]; then
	echo 'usage: race-shard.sh others|others-0|others-1|client-K|cmd-0|cmd-1|ui-0|ui-1|ui-2 [positive client COUNT]' >&2
	exit 2
fi

run_partition() {
	local package=$1 k=$2 n=$3 label=$4 tests
	# Balance measured parent costs with literal fixture moves.
	# Keep every test and the 600-second bound for the selected count.
	tests=$(go test -list '.*' "$package" | awk -v k="$k" -v n="$n" -v client="$([[ $package = ./internal/client ]] && echo 1 || echo 0)" -v ui="$([[ $package = ./internal/ui ]] && echo 1 || echo 0)" '
		/^Test/ {
			part=i++%n
			if (client && n==24) {
				if ($0=="TestTopicTransferWholeSnapshotCapacityAndRetry") part=0
				if ($0=="TestGroupHistoryWitnessGuestDerivedParent") part=12
				if ($0=="TestGroupInteractionVisitorLargeCurrentContext") part=16
				if ($0=="TestTopicGuestInvitesOwnAgent") part=20
				if ($0=="TestDMLiveAgentContext") part=3
				if ($0=="TestNativeCursorRetriesUnavailableFile") part=22
				if ($0=="TestP6AgentQuestionTaskCorrelationAndOrigin") part=21
				if ($0=="TestGroupHistoryWitnessMissingOriginalCiphertext") part=5
				if ($0=="TestWorkerStartupTimingAndLaunchFailure") part=23
				if ($0=="TestNativeCursorSuppliesDeferredParentAttachments") part=2
				if ($0=="TestRoomReciprocalRootQuestions") part=19
				if ($0=="TestRoomBusyAncestorCallback") part=7
				if ($0=="TestGroupParticipationHistoryInvalidUpgradeRecovery") part=21
				if ($0=="TestOwnPersonTasksDirectAndGroup") part=11
				if ($0=="TestConversationResourcesDoNotConsumeSelectedHistorySlots") part=13
				if ($0=="TestGroupParticipationHistoryLinkedRestartReorder") part=1
				if ($0=="TestHistoryWindowOfflineReceiptRestartAndCompletion") part=18
				if ($0=="TestReadSyncOlderReaderRestartAndKeyFence") part=3
				if ($0=="TestProactiveAgentMessageAdmission") part=8
				if ($0=="TestSharedTopicExactGuestLiveAndHistorical") part=9
				if ($0=="TestGroupGuestPublicJourney") part=5
				if ($0=="TestP6FixLocalAndNestedHarnessUseRealCLI") part=16
				if ($0=="TestProposalRefusesAgentHostAndRemovedPhone") part=4
				if ($0=="TestGroupParticipationHistoryDismissedLinkedRestartReorder") part=9
				if ($0=="TestEachHarnessResumesInAgentConversation") part=14
				if ($0=="TestQueuedBurstDrainsInBatches") part=17
				if ($0=="TestP6FixAnswerAudienceAndStoredReply") part=17
				if ($0=="TestReceiveBacklogInPages") part=16
				if ($0=="TestStrictSteerRefusalQueuesNextTurn") part=4
				if ($0=="TestConversationResourcesNewMember") part=6
				if ($0=="TestReceiverRemoteGroupNamedNativeMemberVisitor") part=22
				if ($0=="TestHistoryArchiveImportedTailRemainsBounded") part=10
			}
			if (client && n==28) {
				if ($0=="TestOwnPersonTasksDirectAndGroup") part=0
				if ($0=="TestTopicTransferThousandRowsUsesBoundedApply") part=25
				if ($0=="TestGroupHistoryWitnessGuestDerivedParent") part=24
				if ($0=="TestGroupReplyReceiverMemberAndVisitorPIDNative") part=17
				if ($0=="TestTopicGuestInvitesOwnAgent") part=12
				if ($0=="TestReceiverRemoteGroupNamedNativeMemberVisitor") part=21
				if ($0=="TestBackToBackRemoteAsksReachOneNativeRun") part=13
				if ($0=="TestNativeCursorRetriesUnavailableFile") part=17
				if ($0=="TestProactiveAgentMessageAdmission") part=12
			}
			if (client && n==12) {
				if ($0=="TestGroupInteractionNamedMemberAndVisitor") part=1
				if ($0=="TestGroupParticipationHistoryAfterHostReadmission") part=8
				if ($0=="TestGroupReplyReceiverMemberAndVisitorPIDNative") part=11
				if ($0=="TestOwnPersonTasksDirectAndGroup") part=4
				if ($0=="TestGroupParticipationFilesLateLinkedRequestAndNamedOutput") part=0
				if ($0=="TestGroupHistoryWitnessRetiredTaskDevice") part=4
				if ($0=="TestRoomReciprocalRootQuestions") part=11
				if ($0=="TestHistoryArchiveImportedTailRemainsBounded") part=8
				if ($0=="TestHistoryBacklogLateInteractiveTurn") part=8
				if ($0=="TestP6AgentQuestionTaskCorrelationAndOrigin") part=3
				if ($0=="TestRoomBusyAncestorCallback") part=4
				if ($0=="TestReceiverRemoteGroupNamedNativeMemberVisitor") part=7
				if ($0=="TestParticipationTopicMovedHistoryInvite") part=2
				if ($0=="TestProactiveAgentMessageAdmission") part=2
				if ($0=="TestDMLiveAgentContext") part=0
				if ($0=="TestGroupParticipationHistoryDismissedLinkedRestartReorder") part=10
				if ($0=="TestGroupGuestPublicJourney") part=3
				if ($0=="TestGroupHistoryWitnessGuestDerivedParent") part=0
				if ($0=="TestNativeCursorRetriesUnavailableFile") part=10
				if ($0=="TestNativeActivityWatcherCoalescesLatestWithoutOutputWrites") part=9
				if ($0=="TestHistoryCatchupGroupParticipation") part=5
				if ($0=="TestAssistantReactionGuestAudience") part=7
				if ($0=="TestAssistantReactionGroupLinkedHistory") part=4
				if ($0=="TestP6FixOutsideAdmissionAndRemovalRights") part=9
				if ($0=="TestSharedTopicCurrentAuthorityFences") part=11
				if ($0=="TestHistoryCatchupDuplicateForeignDismissal") part=8
			}
			if (ui && n==3) {
				if ($0=="TestMEL736OneBrowserParity") part=0
				if ($0=="TestMEL736OneRendered") part=0
				if ($0=="TestBrowserEngineBacklogCatchUp") part=2
				if ($0=="TestTwoOrdinaryPeopleLinkedStateJourney") part=2
				if ($0=="TestBrowserAssistantReactionsMatchGo") part=2
				if ($0=="TestLiveUnreadProvider") part=0
				if ($0=="TestLiveUnreadHistoryScale") part=0
				if ($0=="TestLiveIdentity") part=0
			}
			if (part==k) print
		}')
	if [ -z "$tests" ]; then
		echo "shard $label of $n has no tests"
		return
	fi
	echo "shard $label of $n: $(echo "$tests" | wc -l) tests"
	# Client partitions start new stores from a copy of the fresh schema, and say how many
	# (internal/client/freshschema_test.go). Every other run of that package runs every step.
	AGENTNET_TEST_SCHEMA_IMAGE=$([[ $package = ./internal/client ]] && echo 1) \
		go test -race -json -count=1 -timeout 600s -run "^($(echo "$tests" | paste -sd'|'))\$" "$package"
}

if [[ "$shard" = others || "$shard" = others-0 ]]; then
	packages=$(go list ./... | awk '!/\/internal\/(client|ui)$/ && !/\/cmd\/agentnet$/')
	go test -race -count=1 -timeout 600s $packages
	run_partition ./cmd/agentnet 0 2 cmd-0
	run_partition ./cmd/agentnet 1 2 cmd-1
fi
if [[ "$shard" = others || "$shard" = others-1 ]]; then
	run_partition ./internal/ui 0 3 ui-0
	run_partition ./internal/ui 1 3 ui-1
	run_partition ./internal/ui 2 3 ui-2
fi
if [[ "$shard" = others* ]]; then
	exit
fi
k=${shard#*-}
package=./internal/client
partitions=$count
if [[ "$shard" = cmd-* ]]; then
	package=./cmd/agentnet
	partitions=2
elif [[ "$shard" = ui-* ]]; then
	package=./internal/ui
	partitions=3
fi
if (( k >= partitions )); then
	echo "shard $shard is outside count $partitions" >&2
	exit 2
fi
run_partition "$package" "$k" "$partitions" "$shard"
