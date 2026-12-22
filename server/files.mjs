// Keeps downloads on disk, so each one is only fetched once.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DAY = 24 * 60 * 60 * 1000;

/** Writes to a temporary file first, so a crash can't leave half a file behind. */
export async function saveFile(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
  await writeFile(temporary, data);
  await rename(temporary, file);
}

/** The file's contents, or null if there's no such file. */
export async function readIfExists(file) {
  try {
    return await readFile(file);
  } catch {
    return null;
  }
}

/** Saved values remember when they were saved. On disk that's {at, v}. */
export const saveValue = (file, value, savedAt) => saveFile(file, JSON.stringify({ at: savedAt, v: value }));

/** Returns {savedAt, value}, or null if nothing usable was saved. */
export async function readValue(file) {
  try {
    const { at, v } = JSON.parse(await readFile(file, 'utf8'));
    return { savedAt: at, value: v };
  } catch {
    return null;
  }
}
