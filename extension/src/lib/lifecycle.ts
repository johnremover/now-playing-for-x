/**
 * Content scripts outlive the extension when it is reloaded or updated: the old script keeps running in the tab, but every
 * chrome.* call then throws "Extension context invalidated". `Lifecycle` tracks what a script started (timers, observers,
 * listeners) so it can stop all of it quietly the first time the context is found to be dead.
 */

export function isContextValid(): boolean {
  try {
    return typeof chrome !== "undefined" && !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

export function isInvalidatedError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : String((e as { message?: unknown } | null)?.message ?? "");
  return /extension context invalidated/i.test(msg);
}

export class Lifecycle {
  private cleanups: (() => void)[] = [];
  private dead = false;

  get disposed(): boolean {
    return this.dead;
  }

  /** True while the extension context is usable. Disposes everything the first time it is not. */
  check(): boolean {
    if (this.dead) return false;
    if (!isContextValid()) {
      this.dispose();
      return false;
    }
    return true;
  }

  /** Register cleanup work (disconnect an observer, clear a timer, remove injected UI). Runs once, newest first. */
  onDispose(fn: () => void): void {
    if (this.dead) return void safely(fn);
    this.cleanups.push(fn);
  }

  /** Swallow an "Extension context invalidated" error (and shut down). Returns true if it was one; other errors return false. */
  handle(e: unknown): boolean {
    if (!isInvalidatedError(e)) return false;
    this.dispose();
    return true;
  }

  /** setInterval that stops itself (and everything else) once the context is gone. */
  interval(fn: () => void, ms: number): void {
    const id = setInterval(() => {
      if (!this.check()) return;
      try {
        fn();
      } catch (e) {
        if (!this.handle(e)) throw e;
      }
    }, ms);
    this.onDispose(() => clearInterval(id));
  }

  /** addEventListener that is removed on dispose. */
  listen<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  listen<K extends keyof DocumentEventMap>(target: Document, type: K, fn: (e: DocumentEventMap[K]) => void, opts?: AddEventListenerOptions): void;
  listen(target: EventTarget, type: string, fn: (e: any) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.onDispose(() => target.removeEventListener(type, fn, opts));
  }

  /** Disconnect an observer on dispose. */
  observer<T extends { disconnect(): void }>(o: T): T {
    this.onDispose(() => o.disconnect());
    return o;
  }

  /** chrome.runtime.sendMessage that never throws or rejects: resolves null on any failure and shuts down on a dead context. */
  async send<T>(msg: unknown): Promise<T | null> {
    if (!this.check()) return null;
    try {
      const r = await chrome.runtime.sendMessage(msg);
      return r && (r as { error?: unknown }).error ? null : (r as T);
    } catch (e) {
      this.handle(e);
      return null;
    }
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    const fns = this.cleanups.reverse();
    this.cleanups = [];
    for (const fn of fns) safely(fn);
  }
}

function safely(fn: () => void): void {
  try {
    fn();
  } catch {
    /* page may already be tearing down */
  }
}
