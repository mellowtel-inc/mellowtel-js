import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Firefox MV2: chrome.* APIs only support callbacks and return undefined.
const later = (cb: any, value?: any) => {
  if (cb) setTimeout(() => cb(value), 5);
  return undefined;
};

let store: Record<string, any>;
let rules: any[];
let sessionSet: ReturnType<typeof vi.fn>;
let storageGranted: boolean;

beforeEach(() => {
  vi.resetModules();
  store = { already_checked_switch: true, checked_switch_value: true };
  rules = [];
  storageGranted = true;
  sessionSet = vi.fn((_items: any, cb: any) => later(cb));
  const win = {};
  vi.stubGlobal("window", win);
  vi.stubGlobal("navigator", { userAgent: "Gecko/20100101 Firefox/140.0" });
  vi.stubGlobal("chrome", {
    extension: { getBackgroundPage: () => win },
    runtime: { lastError: undefined },
    permissions: {
      contains: (_p: any, cb: any) => later(cb, storageGranted),
    },
    storage: {
      local: {
        get: (key: string, cb: any) => later(cb, { [key]: store[key] }),
        set: (items: any, cb: any) => {
          Object.assign(store, items);
          return later(cb);
        },
      },
      session: { set: sessionSet },
      onChanged: { addListener: () => {} },
    },
    declarativeNetRequest: {
      getSessionRules: (cb: any) => later(cb, [...rules]),
      updateSessionRules: (o: any, cb: any) => {
        setTimeout(() => {
          rules = rules
            .filter((r) => !(o.removeRuleIds || []).includes(r.id))
            .concat(o.addRules || []);
          cb?.();
        }, 5);
        return undefined;
      },
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Firefox MV2 background", () => {
  it("continues when the storage permission is granted", async () => {
    const { switchShouldContinue } = await import("../switch/check-switch");
    expect(await switchShouldContinue()).toBe(true);
  });

  it("does not continue when the storage permission is missing", async () => {
    storageGranted = false;
    const { switchShouldContinue } = await import("../switch/check-switch");
    expect(await switchShouldContinue()).toBe(false);
  });

  it("waits for XHR rules to be installed and cleans them up", async () => {
    const dnr = await import("../dnr/dnr-helpers");
    await dnr.disableHeadersForXHR("https://example.com/a");
    expect(rules).toHaveLength(1);
    await dnr.enableHeadersForXHR("https://example.com/a");
    expect(rules).toHaveLength(0);

    await dnr.disableHeadersForXHR("https://example.com/a");
    await dnr.cleaunUpRules();
    expect(rules).toHaveLength(0);
  });

  it("writes the keep-alive without logging an error", async () => {
    const { Logger } = await import("../logger/logger");
    const log = vi.spyOn(Logger, "log").mockImplementation(() => {});
    const { startPing, stopPing } = await import(
      "../background-script/keep-ping"
    );
    vi.useFakeTimers();
    const started = startPing();
    await vi.advanceTimersByTimeAsync(100);
    await started;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sessionSet).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.flat().join(" ")).not.toContain("Error");
    const stopped = stopPing();
    await vi.advanceTimersByTimeAsync(100);
    await stopped;
  });
});
