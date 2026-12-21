// The Composer's quote helpers (MEL-905), as the source defines them, for the
// checks that run Composer functions out of their module (runInNewContext), with
// readDraft/sentText, which keep a draft's GIF or sticker apart from its words
// (MEL-951). `words` is the mention codec of the check's own environment.
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {inlineQuote, quotedBody, replyText} from '../web/src/reply-quote.mjs';
import {joinMedia, splitMedia} from '../web/src/features/media-text.mjs';

const plainWords = {decode: text => ({text, spans: []}), encode: text => text};
export function composerQuoteEnv(source = readFileSync(new URL('../web/src/features/Composer.tsx', import.meta.url), 'utf8'), words = plainWords) {
  const from = source.indexOf('const draftQuote'), to = source.indexOf('\nconst EMPTY');
  if (from < 0 || to < from) throw Error('Composer quote helpers not found');
  const ctx = {inlineQuote, quotedBody, replyText, JSON, decode: words.decode, encode: words.encode, splitMedia, joinMedia};
  runInNewContext(stripTypeScriptTypes(source.slice(from, to)) + '\nglobalThis.out={draftQuote,withQuote,draftShape,sameQuote,readDraft,sentText};', ctx);
  return {...ctx.out, splitMedia, joinMedia, inlineQuote, quotedBody, replyText};
}
