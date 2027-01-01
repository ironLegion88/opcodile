/** A browser's storage that can be full or forbidden. */
export class FakeStorage implements Storage {
  entries = new Map<string, string>();
  room = Infinity;
  refuses = false;
  get length() { return this.entries.size; }
  get used() { return [...this.entries].reduce((n, [k, v]) => n + k.length + v.length, 0); }
  key(i: number) { return [...this.entries.keys()][i] ?? null; }
  getItem(k: string) { return this.entries.get(k) ?? null; }
  removeItem(k: string) { this.entries.delete(k); }
  clear() { this.entries.clear(); }
  setItem(k: string, v: string) {
    if (this.refuses) throw new DOMException('no', 'SecurityError');
    const before = this.entries.get(k);
    if (this.used - (before === undefined ? 0 : k.length + before.length) + k.length + v.length > this.room) throw new DOMException('full', 'QuotaExceededError');
    this.entries.set(k, v);
  }
}
