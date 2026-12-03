export interface ForwardItem { label: string; at: string; body: string; id: string; conv: string; notes: string[] }
export function parseForward(text: string): ForwardItem[] | null;
export function forwardName(label: string, nameOf?: (address: string) => string | undefined): string;
