import { api } from './api';
import { Draft } from './answers';

// Navigation and whole-paper marking can happen before the autosave delay ends.
const writes = new Map<string, Promise<void>>();

export function writeDraft(base: string, draft: Draft) {
  const save = (writes.get(base) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await api.put(`${base}/draft`, draft);
  });
  writes.set(base, save);
  const clear = () => { if (writes.get(base) === save) writes.delete(base); };
  save.then(clear, clear);
  return save;
}

export async function readDraft(base: string) {
  await writes.get(base);
  return api.get<Draft | null>(`${base}/draft`);
}
