export interface Stash<T> { id: string; at: number; data: T; names: string[] }
export function stashShelf<T>(scope: string, current: () => boolean): {
  add(data: T, files: File[]): Promise<string>;
  list(): Promise<Stash<T>[]>;
  read(id: string): Promise<Stash<T> & { files: File[] }>;
  remove(id: string): Promise<void>;
};
