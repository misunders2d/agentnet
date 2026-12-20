export function sendID(): string;
export function groupedSends<T>(messages: T[]): {m: T; compact: boolean}[];
export function pendingSends(host: object, changed?: () => void, restoreDraft?: (key: string, draft: object) => void,
 captureQueuedDraft?: (key: string, message: object, prior?: object) => object | undefined,
 releaseDraft?: (id:string,key:string) => void): {
 begin(key: string, message: object, retry?: () => void, draft?: object): string;
 rememberDraft(id:string,key:string,draft:object):void;
 has(id: string): boolean;
 move(id: string, key: string): void;
 ready(id: string): Promise<void>;
 settled(id: string): Promise<unknown>;
 intend(id: string, change: {action: "edit" | "delete"; text?: string}): boolean;
 waiting(id: string, amend: (change: {action: "edit" | "delete"; text?: string}) => void): {action: "edit" | "delete"; text?: string} | undefined;
 submit(id: string): {action: "edit" | "delete"; text?: string} | undefined;
 withdraw(...ids: (string | undefined)[]): void;
 finish(id: string, result?: {id?: string; lid?: string; state?: string; detail?: string}): void;
 fail(id: string, reason: string, unsure?: boolean): boolean;
 remove(id: string): void;
 unsent(): boolean;
 dispose(): void;
 merge<T>(key: string, messages?: T[]): T[];
};
