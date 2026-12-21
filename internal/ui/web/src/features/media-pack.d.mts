export type MediaKind = "gif" | "sticker";

export interface MediaItem {
  readonly id: string;
  readonly kind: MediaKind;
  readonly name: string;
  readonly emoji: string;
  readonly keywords: string;
  /** Internal asset key for mediaPackData lookup; resolve URLs only via mediaURL(item). */
  readonly src: string;
}

export declare const mediaPackVersion: string;

export declare const mediaPackAttribution: {
  readonly credit: string;
  readonly source: string;
  readonly licenses: {
    readonly gif: string;
    readonly sticker: string;
  };
};

export declare const mediaPack: readonly MediaItem[];

export declare function mediaText(item: MediaItem): string;
export declare function mediaFromText(text: string): MediaItem | undefined;
export declare function mediaURL(item: MediaItem): Promise<string>;
export declare function clearMediaURLs(): void;
export function isAnimatedImageBytes(bytes: Uint8Array): boolean;
export function isAnimatedWebPBytes(bytes: Uint8Array): boolean;
export function isAnimatedGifBytes(bytes: Uint8Array): boolean;
