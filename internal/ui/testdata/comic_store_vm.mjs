// Load Comic's real Store in a Node VM sandbox with its real helper modules.
// Keeps isolated Store fixtures dependency-light (works without npm install).
import { readFile } from 'node:fs/promises';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { pendingSends, sendID } from '../static/optimistic.mjs';
import { savedSendDrafts, readPending } from '../web/src/send-journal.mjs';
import { savedReadOnly, readOnlyTitle } from '../web/src/saved-storage.ts';
import { api, errorText } from '../web/src/api.ts';
import model from './comic_model.mjs';
import { mainPreferences, personRoots } from '../skins/shared/person-topics.mjs';
import { share } from '../web/src/structural.ts';
import { clearScheduledDraft } from '../web/src/features/Composer.schedule-model.ts';
import { replyText } from '../web/src/reply-quote.mjs';
import * as messageChanges from '../web/src/message-changes.ts';
import * as topicChanges from '../web/src/topic-changes.ts';
import * as invitationSends from '../web/src/invitation-sends.ts';
import * as readVisit from '../web/src/read-visit.ts';
import * as dismissProjection from '../web/src/dismiss-projection.ts';
import { MovedChat, checkMoved, deletedMessage, exactLanding, failedOpen, leaveUnloaded, nothingOpen, startLanding, viewRequests } from '../web/src/exact-landing.ts';
import { chatPreferences } from '../web/src/chat-preferences.ts';
import { registerYouTubeMarkedFallback } from './youtube_marked_fixture.mjs';

const editURL = new URL('../web/src/edit-attachments.ts', import.meta.url).href;
const youtubeURL = new URL('../web/src/youtube.ts', import.meta.url).href;
const linkTextURL = new URL('../skins/shared/link-text.mjs', import.meta.url).href;
const sourceRoot = new URL('../web/src/', import.meta.url).href;
registerYouTubeMarkedFallback(new URL('../', import.meta.url));
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Draft recovery imports the same recipient and reply helpers as Composer.
    if (context.parentURL?.startsWith(sourceRoot)) {
      if (specifier === '../collective-mentions.mjs')
        return nextResolve(new URL('../skins/shared/collective-mentions.mjs', import.meta.url).href, context);
      if (['./api', './saved-storage', './model', '../model', './features/Composer.mentions', './features/Composer.followup', './features/Message.model', './Message.model'].includes(specifier))
        return nextResolve(specifier + '.ts', context);
    }
    if (context.parentURL === editURL && specifier === './youtube') {
      return nextResolve(youtubeURL, context);
    }
    if (context.parentURL === youtubeURL && specifier === './linkText') {
      return nextResolve(linkTextURL, context);
    }
    return nextResolve(specifier, context);
  },
});
const editAttachments = await import(editURL);
const draftRecovery = await import('../web/src/draft-recovery.ts');

// store.ts saves drafts through savedStorage and listens on window; each
// sandbox gets its own localStorage and a default window stub when omitted.
const savedPrelude = "var savedStorage=()=>localStorage;if(typeof window==='undefined')globalThis.window={addEventListener(){},removeEventListener(){}};\n";
const scheduleSource = stripTypeScriptTypes(
  (await readFile(new URL('../web/src/schedule-saves.ts', import.meta.url), 'utf8'))
    .replace(/^import .*;$/gm, ''),
).replace(/^export /gm, '');
const storeSource = stripTypeScriptTypes(
  (await readFile(new URL('../web/src/store.ts', import.meta.url), 'utf8'))
    .replace(/^import .*;$/gm, '')
    // Node strips types but not parameter properties; preserve that assignment.
    .replace('constructor(readonly host: Host) {', 'constructor(host: Host) { this.host = host;'),
).replace(/^export /gm, '');

const baseBindings = {
  ...readVisit,
  ...dismissProjection,
  ...messageChanges,
  ...editAttachments,
  ...topicChanges,
  ...invitationSends,
  ...draftRecovery,
  MovedChat, checkMoved, deletedMessage, exactLanding, failedOpen, leaveUnloaded, nothingOpen, startLanding, viewRequests, chatPreferences,
  api,
  errorText,
  pendingSends,
  sendID,
  share,
  messageTarget: model.messageTarget,
  messageProof: model.messageProof,
  currentCatalogAgents: model.currentCatalogAgents,
  directChatKey: model.directChatKey,
  latestReviewReport: model.latestReviewReport,
  mainPreferences,
  personRoots,
  savedSendDrafts,
  readPending,
  savedReadOnly,
  readOnlyTitle,
  clearScheduledDraft,
  replyText,
  brand: { storage: 'test' },
};

export function loadComicStoreModule(globals = {}) {
  return runInNewContext(
    savedPrelude + scheduleSource + '\n' + storeSource + '\n({ Store, topicChangeKey, reactionScope, unsentIn })',
    { ...baseBindings, ...globals },
  );
}

export function loadComicStore(globals = {}) {
  return loadComicStoreModule(globals).Store;
}
