import { updateText } from '../messaging';
import { mergeText } from './mergeText';

/** The file's text, as sent by the host. `revision` counts the changes made outside the editor. */
export interface FileContent {
  text: string;
  revision: number;
}

/**
 * Keeps the editor and the file in agreement while both can change at any time.
 *
 * The host only accepts an update made to the latest revision. When the file changed in the
 * meantime it drops the update and sends the new content, which is combined here with everything
 * that isn't in the file yet. That way there is only one place where changes are merged, and
 * neither side can overwrite something it hasn't seen.
 */
export class Sync {
  /** The last text that is known to be in the file */
  private inFile: string | null = null;
  private revision = 0;
  /** Updates that the host hasn't accepted yet */
  private pending: { id: number; text: string }[] = [];
  private lastId = 0;

  /** The host put this update, and with it all earlier ones, in the file */
  accepted(id: number): void {
    while (this.pending.length > 0 && this.pending[0].id <= id) {
      this.inFile = this.pending.shift()!.text;
    }
  }

  /** The file was loaded or changed. Returns what the editor, which now has `current`, should show. */
  receive({ text, revision }: FileContent, current: string): string {
    const base = this.inFile;
    this.inFile = text;
    this.revision = revision;
    this.pending = [];
    return base === null || current === base ? text : mergeText(base, current, text);
  }

  /**
   * The editor shows the file's content, and writes it as `text`. Only what differs from this is a
   * change by the user: opening a file must not modify it.
   */
  loaded(text: string): void {
    this.inFile = text;
  }

  /** Send the editor's text to the file if it changed */
  send(text: string): void {
    const latest = this.pending.length > 0 ? this.pending[this.pending.length - 1].text : this.inFile;
    if (text === latest) return;
    const id = ++this.lastId;
    this.pending.push({ id, text });
    ((window as any).DIAG ??= []).push([Date.now(), 'send', id, this.revision, text]);
    updateText(text, id, this.revision);
  }
}
