/** A short-lived backup for edits that have not reached the document store. */
interface TextDraft {
  base: string | null;
  previous: string | null;
  text: string;
  context?: string;
}

export function readTextDraft(key: string): TextDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null') as TextDraft | null;
    return draft && typeof draft.text === 'string' ? draft : null;
  } catch {
    return null;
  }
}

export function rememberTextDraft(key: string, committed: string | null, text: string, context?: string): void {
  const prior = readTextDraft(key);
  const base = prior && prior.context === context && (prior.text === committed || prior.previous === committed) ? prior.base : committed;
  try {
    const draft: TextDraft = { base, previous: committed, text, context };
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Document saves still run when session storage is unavailable.
  }
}

export function clearTextDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Session storage may be unavailable.
  }
}
