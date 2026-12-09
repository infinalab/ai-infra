import type { Chapter } from '../types';

// Chapters are discovered by file name (c01.ts … c10.ts); each exports `chapter`.
const mods = import.meta.glob<{ chapter: Chapter }>('./c*.ts', { eager: true });
export const CHAPTERS: Chapter[] = Object.values(mods)
  .map((m) => m.chapter)
  .filter(Boolean)
  .sort((a, b) => a.n - b.n);
export const chapterById = (id: string) => CHAPTERS.find((c) => c.id === id);
