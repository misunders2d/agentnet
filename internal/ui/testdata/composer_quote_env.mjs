// The Composer's quote helpers (MEL-905), as the source defines them, for the
// checks that run Composer functions out of their module (runInNewContext).
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {inlineQuote, quotedBody, replyText} from '../web/src/reply-quote.mjs';

export function composerQuoteEnv(source = readFileSync(new URL('../web/src/features/Composer.tsx', import.meta.url), 'utf8')) {
  const from = source.indexOf('const draftQuote'), to = source.indexOf('\nconst EMPTY');
  if (from < 0 || to < from) throw Error('Composer quote helpers not found');
  const ctx = {inlineQuote, quotedBody, replyText, JSON};
  runInNewContext(stripTypeScriptTypes(source.slice(from, to)) + '\nglobalThis.out={draftQuote,withQuote,draftShape,sameQuote};', ctx);
  return {...ctx.out, inlineQuote, quotedBody, replyText};
}
