/**
 * A newsletter email's chapter link (`?chapter=`, features/newsletter) that met the EUR 1.99
 * gate. Unlocking, for €0 or paid, comes back on a new page load with `?unlocked=initial`,
 * which drops the parameter, so the chapter waits in this tab's sessionStorage and the report
 * opens it then: the email promised that chapter (Eman, 14 Dec 2026). Per report path, read once.
 */
const KEY = "loveiq-chapter-after-gate:";
const CHAPTER_ID = /^[a-z0-9_]{1,100}$/;

export function rememberChapterAfterGate(path: string, chapter: string): void {
  if (!CHAPTER_ID.test(chapter)) return;
  try {
    sessionStorage.setItem(KEY + path, chapter);
  } catch {
    // Storage blocked: the report opens at its top, as before.
  }
}

/** The chapter kept for this report, once: it is gone after this read. */
export function takeChapterAfterGate(path: string): string | null {
  try {
    const chapter = sessionStorage.getItem(KEY + path);
    sessionStorage.removeItem(KEY + path);
    return chapter && CHAPTER_ID.test(chapter) ? chapter : null;
  } catch {
    return null;
  }
}
