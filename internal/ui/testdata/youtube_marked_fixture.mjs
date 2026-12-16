import { registerHooks } from 'node:module';

// Matches marked's default walkTokens traversal over markdownTokens() output
// when running in a fresh checkout without web/node_modules installed.
const walkTokensFallback = 'data:text/javascript,' + encodeURIComponent(
  'export function walkTokens(tokens, callback) {' +
  ' for (const token of tokens) {' +
  '  callback(token);' +
  '  if (token.type === "table") {' +
  '   for (const h of token.header) walkTokens(h.tokens, callback);' +
  '   for (const row of token.rows) for (const cell of row) walkTokens(cell.tokens, callback);' +
  '  } else if (token.type === "list") {' +
  '   walkTokens(token.items, callback);' +
  '  } else if (token.tokens) {' +
  '   walkTokens(token.tokens, callback);' +
  '  }' +
  ' }' +
  '}'
);

export function registerYouTubeMarkedFallback(uiRoot) {
  const youtubeURL = new URL('web/src/youtube.ts', uiRoot).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === youtubeURL && specifier === 'marked') {
        try {
          return nextResolve(specifier, context);
        } catch (error) {
          if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.startsWith("Cannot find package 'marked' ")) {
            throw error;
          }
          return nextResolve(walkTokensFallback, context);
        }
      }
      return nextResolve(specifier, context);
    },
  });
}
