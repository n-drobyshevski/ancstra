import type { DefaultTreeLayout } from '@/lib/cache/tree';

type Layout = DefaultTreeLayout | null;

/**
 * The layout as the canvas last showed it. The page keeps the layout it was
 * loaded with, and saving a move doesn't load it again. So a canvas that
 * opens again, after a look at another view, would put every card back where
 * it was at page load. It asks here first.
 *
 * What is remembered counts only until the page loads its layout anew: the
 * new one has all saved moves, also those of others.
 */
export class LayoutMemory {
  /** Reads the canvas that is open now. */
  private read: (() => Layout) | null = null;
  private closed: Layout = null;
  /** The page's layout when `read` or `closed` was set. */
  private loaded: Layout | undefined;

  /** For an open canvas. Returns what to call when it closes. */
  attach(loaded: Layout, read: () => Layout): () => void {
    this.read = read;
    this.loaded = loaded;
    return () => {
      // The next canvas may have opened before this one closes.
      if (this.read !== read) return;
      this.closed = read();
      this.read = null;
    };
  }

  /** The layout to open with. Going from one canvas straight to another, the first is still open. */
  latest(loaded: Layout): Layout {
    if (this.loaded !== loaded) return loaded;
    return (this.read ? this.read() : this.closed) ?? loaded;
  }
}
