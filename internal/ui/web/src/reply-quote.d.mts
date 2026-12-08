export const quoteMax: number;
export function cleanQuote(selection: string | undefined): string;
export function quoteOf(selection: string | undefined, original: string | undefined): string;
export function quotedBody(quote: string | undefined, body: string): string;
export function splitQuote(body: string | undefined, original: string | undefined): { quote: string; rest: string } | null;
