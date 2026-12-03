import type { CaptionView, SegmentStatus } from './captionPipeline.js';

/** One Chinese final caption, or one sentence that could not be translated (012), as shown on the page. */
export interface TranscriptEntry {
  /** Same as the segment id / DOM data-segment-id; ascending order is page order. */
  id: number;
  /** caption = Chinese final caption; failed = sentence whose final translation failed (012 TD-1207). */
  kind: 'caption' | 'failed';
  /** The very string written to the page: the Chinese caption, or the recognized text of a failed sentence. */
  text: string;
  /** When the caption became final, or the sentence was judged failed, on the page (Date.now() milliseconds). */
  finalizedAt: number;
}

/**
 * Wraps the caption view and remembers the Chinese final captions and the failed sentences (012) of this page, in
 * memory only (TD-901, TD-908). Every call is forwarded first, then recorded, so listeners run after the page already
 * shows the entry as final / failed. Notice entries ("（此句未能翻译成中文）"), removed and interrupted entries are never
 * recorded (TD-902).
 */
export class CaptionTranscript implements CaptionView {
  private readonly pending = new Map<number, { text: string; notice: boolean; failedSource?: string }>();
  private readonly records: TranscriptEntry[] = [];
  private readonly listeners: Array<() => void> = [];

  constructor(
    private readonly inner: CaptionView,
    private readonly now: () => number = Date.now,
  ) {}

  entries(): readonly TranscriptEntry[] {
    return this.records.map((entry) => ({ ...entry }));
  }

  count(): number {
    return this.records.length;
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  append(id: number): void {
    this.inner.append(id);
    this.pending.set(id, { text: '', notice: false });
  }

  setText(id: number, text: string): void {
    this.inner.setText(id, text);
    const item = this.pending.get(id);
    if (item) item.text = text;
  }

  setNotice(id: number, text: string): void {
    this.inner.setNotice(id, text);
    const item = this.pending.get(id);
    if (item) item.notice = true;
  }

  setFailed(id: number, sourceText: string, sourceLanguage?: string): void {
    this.inner.setFailed(id, sourceText, sourceLanguage);
    const item = this.pending.get(id);
    if (item) item.failedSource = sourceText;
  }

  setStatus(id: number, status: SegmentStatus): void {
    this.inner.setStatus(id, status);
    if (status !== 'final' && status !== 'failed') return;
    const item = this.pending.get(id);
    if (!item) return;
    let entry: TranscriptEntry;
    if (status === 'failed') {
      if (item.failedSource === undefined) return;
      entry = { id, kind: 'failed', text: item.failedSource, finalizedAt: this.now() };
    } else {
      if (item.notice || item.text === '') {
        this.pending.delete(id);
        return;
      }
      entry = { id, kind: 'caption', text: item.text, finalizedAt: this.now() };
    }
    this.pending.delete(id);
    let index = this.records.length;
    while (index > 0 && this.records[index - 1]!.id > id) index -= 1;
    this.records.splice(index, 0, entry);
    for (const listener of this.listeners) listener();
  }

  remove(id: number): void {
    this.inner.remove(id);
    this.pending.delete(id);
  }
}
