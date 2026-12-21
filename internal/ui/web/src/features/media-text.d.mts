import type { MediaItem } from "./media-pack.mjs";
export function splitMedia(text: string): { typed: string; media: MediaItem[] };
export function joinMedia(typed: string, media: readonly MediaItem[]): string;
export function mediaLabel(item: MediaItem): string;
export function mediaWords(text: string): string;
