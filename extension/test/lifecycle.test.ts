import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Lifecycle, isContextValid, isInvalidatedError } from "../src/lib/lifecycle.js";

type FakeChrome = { runtime?: { id?: string; sendMessage: (m: unknown) => Promise<unknown> } };
const g = globalThis as unknown as { chrome?: FakeChrome };

beforeEach(() => {
  vi.useFakeTimers();
  g.chrome = { runtime: { id: "abc", sendMessage: async (m) => ({ echo: m }) } };
});
afterEach(() => {
  vi.useRealTimers();
  delete g.chrome;
});

describe("context detection", () => {
  it("is valid only while chrome.runtime.id exists", () => {
    expect(isContextValid()).toBe(true);
    delete g.chrome!.runtime!.id;
    expect(isContextValid()).toBe(false);
    delete g.chrome!.runtime;
    expect(isContextValid()).toBe(false);
    delete g.chrome;
    expect(isContextValid()).toBe(false);
  });
  it("recognises the invalidation error only", () => {
    expect(isInvalidatedError(new Error("Extension context invalidated."))).toBe(true);
    expect(isInvalidatedError("Extension context invalidated")).toBe(true);
    expect(isInvalidatedError(new Error("boom"))).toBe(false);
    expect(isInvalidatedError(undefined)).toBe(false);
  });
});

describe("Lifecycle", () => {
  it("runs intervals while alive and stops them quietly after the context dies", () => {
    const life = new Lifecycle();
    const tick = vi.fn();
    const cleanup = vi.fn();
    life.interval(tick, 1000);
    life.onDispose(cleanup);
    vi.advanceTimersByTime(3000);
    expect(tick).toHaveBeenCalledTimes(3);
    delete g.chrome!.runtime!.id; // extension reloaded
    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    expect(tick).toHaveBeenCalledTimes(3);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(life.disposed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("shuts down when a callback throws Extension context invalidated, but rethrows other errors", () => {
    const life = new Lifecycle();
    let n = 0;
    life.interval(() => {
      if (++n === 2) throw new Error("Extension context invalidated.");
    }, 1000);
    vi.advanceTimersByTime(2000);
    expect(life.disposed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const other = new Lifecycle();
    other.interval(() => {
      throw new Error("real bug");
    }, 1000);
    expect(() => vi.advanceTimersByTime(1000)).toThrow("real bug");
    expect(other.disposed).toBe(false);
  });
  it("disposes cleanups once, newest first, and ignores cleanup errors", () => {
    const life = new Lifecycle();
    const order: number[] = [];
    life.onDispose(() => order.push(1));
    life.onDispose(() => {
      throw new Error("x");
    });
    life.onDispose(() => order.push(3));
    life.dispose();
    life.dispose();
    expect(order).toEqual([3, 1]);
    const late = vi.fn();
    life.onDispose(late);
    expect(late).toHaveBeenCalledTimes(1);
  });
  it("send resolves the reply, or null (never rejects) when the context is dead", async () => {
    const life = new Lifecycle();
    expect(await life.send({ a: 1 })).toEqual({ echo: { a: 1 } });
    g.chrome!.runtime!.sendMessage = () => Promise.reject(new Error("Extension context invalidated."));
    expect(await life.send({ a: 2 })).toBeNull();
    expect(life.disposed).toBe(true);
    expect(await life.send({ a: 3 })).toBeNull();
  });
  it("send also survives a synchronous throw and server-side error replies", async () => {
    const life = new Lifecycle();
    g.chrome!.runtime!.sendMessage = () => {
      throw new Error("Extension context invalidated.");
    };
    expect(await life.send({})).toBeNull();
    const life2 = new Lifecycle();
    g.chrome!.runtime!.sendMessage = async () => ({ error: "nope" });
    expect(await life2.send({})).toBeNull();
    expect(life2.disposed).toBe(false);
  });
  it("tracks observers and listeners", () => {
    const life = new Lifecycle();
    const disconnect = vi.fn();
    life.observer({ disconnect });
    const target = new EventTarget();
    const fn = vi.fn();
    life.listen(target as unknown as Window, "resize", fn);
    target.dispatchEvent(new Event("resize"));
    life.dispose();
    target.dispatchEvent(new Event("resize"));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
