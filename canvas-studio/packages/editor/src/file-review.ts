// The file's approval round (a whole mockup or presentation), kept on the
// server (packages/server/src/file-review.ts) and pushed to everyone in the file.

import { fileReview as api, type FileReviewInfo, type FileReviewStatus } from './cloud.ts';

export class FileReviewModel {
  private fileId: string | null = null;
  current: FileReviewInfo | null = null;
  /** A fetch for the current file has finished (local files are loaded at once). */
  loaded = false;
  private loading = 0;
  /** The round to show changed. */
  onChange: () => void = () => {};

  /** The round of a file on the server; none for local files. */
  async load(fileId: string | null): Promise<void> {
    if (fileId !== this.fileId) {
      this.fileId = fileId;
      this.current = null;
      this.loaded = !fileId;
      this.onChange();
    }
    if (!fileId) return;
    const ticket = ++this.loading;
    let review: FileReviewInfo | null;
    try {
      review = await api.get(fileId);
    } catch {
      return;
    }
    if (ticket !== this.loading || fileId !== this.fileId) return;
    this.current = review;
    this.loaded = true;
    this.onChange();
  }

  apply(review: FileReviewInfo | null): void {
    this.current = review;
    this.onChange();
  }

  /** What the panel rebuilds on: the round, who has it, the latest history line. */
  mark(): string {
    const r = this.current;
    if (!r) return '';
    const last = r.history.at(-1);
    return `${r.status ?? ''}:${r.at}:${r.reviewer?.id ?? ''}:${r.note ?? ''}:${r.history.length}:${last?.status ?? ''}:${last?.at ?? ''}`;
  }

  status(): FileReviewStatus | null {
    const status = this.current?.status;
    return status === 'REVIEW' || status === 'APPROVED' || status === 'CHANGES' ? status : null;
  }
}
