import { EventEmitter } from "expo-modules-core";

import Connect from "../Connect";
import { LinkError, LinkEvent, SuccessPayload } from "../Connect.types";
import { continueFlow, presentLinkFlow } from "../index";

type Listener = (...args: unknown[]) => void;

const mockListeners = new Map<string, Set<Listener>>();

function emitNativeEvent(eventName: string, ...args: unknown[]) {
  const registered = mockListeners.get(eventName);
  if (!registered) return;
  Array.from(registered).forEach((listener) => listener(...args));
}

jest.mock("../Connect", () => ({
  __esModule: true,
  default: {
    presentLinkFlow: jest.fn().mockResolvedValue(undefined),
    continueFlow: jest.fn().mockResolvedValue(true),
  },
}));

jest.mock("expo-modules-core", () => ({
  EventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn((eventName: string, listener: Listener) => {
      if (!mockListeners.has(eventName)) {
        mockListeners.set(eventName, new Set());
      }
      mockListeners.get(eventName)!.add(listener);
      return {
        remove: jest.fn(() => {
          mockListeners.get(eventName)?.delete(listener);
        }),
      };
    }),
  })),
}));

const samplePayload: SuccessPayload = {
  institution: {
    id: "chime",
    name: "Chime",
    country: "US",
    domain: "chime.com",
    color: "#2AD283",
    colorDark: null,
    avatar: "https://example.com/avatar.png",
    avatarDark: null,
    logo: null,
    logoDark: null,
  },
  accounts: [],
  token: { value: "tok_123" },
  linkIdentifier: { value: "mk_123" },
  trackedScreens: [],
};

describe("Connect React Native SDK", () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    mockListeners.clear();
    jest.clearAllMocks();
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    // End any flow a test left active, so module state does not leak between tests.
    emitNativeEvent("onExit", null);
    warnSpy.mockRestore();
  });

  it("registers listeners and starts native link flow in presentLinkFlow", async () => {
    const onSuccess = jest.fn();
    const onExit = jest.fn();
    const onEvent = jest.fn();

    await presentLinkFlow({
      linkSessionToken: "jwt_token",
      onSuccess,
      onExit,
      onEvent,
    });

    expect(EventEmitter).toHaveBeenCalledWith(Connect);
    expect(Connect.presentLinkFlow).toHaveBeenCalledWith({
      linkSessionToken: "jwt_token",
    });

    const event: LinkEvent = {
      name: "oauth_started",
      sessionId: "live_1",
      properties: {},
    };
    emitNativeEvent("onEvent", event);
    expect(onEvent).toHaveBeenCalledWith(event);

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);

    // Subscriptions are cleared after terminal onSuccess event.
    emitNativeEvent("onExit", null);
    expect(onExit).not.toHaveBeenCalled();
  });

  it("preserves existing listeners when continueFlow is called without options (warm flow)", async () => {
    const onSuccess = jest.fn();
    const onExit = jest.fn();

    await presentLinkFlow({
      linkSessionToken: "jwt_token",
      onSuccess,
      onExit,
    });

    await continueFlow(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
    );

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      null,
      true,
    );

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("keeps the presentLinkFlow callbacks when a warm redirect passes callbacks", async () => {
    const onSuccess = jest.fn();
    const onEvent = jest.fn();
    const fallbackOnSuccess = jest.fn();
    const fallbackOnEvent = jest.fn();
    await presentLinkFlow({
      linkSessionToken: "jwt_token",
      onSuccess,
      onExit: jest.fn(),
      onEvent,
    });

    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess: fallbackOnSuccess,
      onExit: jest.fn(),
      onEvent: fallbackOnEvent,
    });

    const event = { name: "oauth_completed" };
    emitNativeEvent("onEvent", event);
    emitNativeEvent("onSuccess", samplePayload);
    expect(onEvent).toHaveBeenCalledWith(event);
    expect(fallbackOnEvent).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(fallbackOnSuccess).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it.each(["onSuccess", "onExit"])(
    "removes event listeners after %s when only onEvent is supplied",
    async (terminalEvent) => {
      const onEvent = jest.fn();
      await continueFlow("supermoney-app://mk-oauth", { onEvent });

      emitNativeEvent(terminalEvent);
      emitNativeEvent("onEvent", { name: "after_completion" });

      expect(onEvent).not.toHaveBeenCalled();
      expect(mockListeners.get("onEvent")?.size).toBe(0);
    },
  );

  it("does not reuse the success callback from an exited flow", async () => {
    const staleOnSuccess = jest.fn();
    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess: staleOnSuccess,
    });
    emitNativeEvent("onExit", null);

    await continueFlow("supermoney-app://mk-oauth", { onEvent: jest.fn() });
    emitNativeEvent("onSuccess", samplePayload);

    expect(staleOnSuccess).not.toHaveBeenCalled();
  });

  it("registers callbacks on continueFlow for cold-start recovery after process death", async () => {
    const onSuccess = jest.fn();
    const onExit = jest.fn();
    const onEvent = jest.fn();

    // Simulate cold start: presentLinkFlow was never called in this JS runtime.
    await continueFlow(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      {
        onSuccess,
        onExit,
        onEvent,
      },
    );

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      null,
      true,
    );

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);

    // Terminal event cleans up subscriptions.
    emitNativeEvent("onExit", null);
    expect(onExit).not.toHaveBeenCalled();
  });

  it("forwards explicit linkSessionToken in continueFlow options", async () => {
    const onExit = jest.fn();

    await continueFlow(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      {
        linkSessionToken: "explicit_jwt",
        onSuccess: jest.fn(),
        onExit,
      },
    );

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      "explicit_jwt",
      true,
    );

    const err: LinkError = {
      identifier: "user_exit",
      displayedMessage: "Closed",
      requestId: "req_1",
    };
    emitNativeEvent("onExit", err);
    expect(onExit).toHaveBeenCalledWith(err);
  });

  it("does not let native restore a session when no success callback is registered", async () => {
    await continueFlow("supermoney-app://mk-oauth?state=oauth_1");

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1",
      null,
      false,
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it("does not let native restore a session when only onEvent is supplied", async () => {
    await continueFlow("supermoney-app://mk-oauth", { onEvent: jest.fn() });

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth",
      null,
      false,
    );
  });

  it("resolves to whether native passed the redirect to a link flow", async () => {
    const onSuccess = jest.fn();
    (Connect.continueFlow as jest.Mock).mockResolvedValueOnce(false);
    await expect(
      continueFlow("supermoney-app://other", { onSuccess, onExit: jest.fn() }),
    ).resolves.toBe(false);

    await expect(
      continueFlow("supermoney-app://mk-oauth", { onSuccess }),
    ).resolves.toBe(true);
  });

  it("releases fallback callbacks when a redirect does not resume a flow", async () => {
    const staleOnSuccess = jest.fn();
    const onSuccess = jest.fn();
    (Connect.continueFlow as jest.Mock).mockResolvedValueOnce(false);
    await continueFlow("supermoney-app://unrelated", {
      onSuccess: staleOnSuccess,
      onExit: jest.fn(),
    });

    await continueFlow("supermoney-app://mk-oauth?state=oauth_1", {
      onSuccess,
      onExit: jest.fn(),
    });
    emitNativeEvent("onSuccess", samplePayload);

    expect(staleOnSuccess).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("lets a retry with onSuccess restore after an onEvent-only attempt", async () => {
    (Connect.continueFlow as jest.Mock).mockResolvedValueOnce(false);
    await continueFlow("supermoney-app://mk-oauth", { onEvent: jest.fn() });

    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess: jest.fn(),
      onExit: jest.fn(),
    });

    expect(Connect.continueFlow).toHaveBeenLastCalledWith(
      "supermoney-app://mk-oauth",
      null,
      true,
    );
  });

  it("releases fallback callbacks when native continueFlow throws", async () => {
    const staleOnSuccess = jest.fn();
    const onSuccess = jest.fn();
    (Connect.continueFlow as jest.Mock).mockRejectedValueOnce(
      new Error("bad url"),
    );
    await expect(
      continueFlow("not a url", {
        onSuccess: staleOnSuccess,
        onExit: jest.fn(),
      }),
    ).rejects.toThrow("bad url");

    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess,
      onExit: jest.fn(),
    });
    emitNativeEvent("onSuccess", samplePayload);

    expect(staleOnSuccess).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("keeps fallback callbacks that another overlapping call used to resume", async () => {
    const onSuccess = jest.fn();
    let resolveUnrelated: (handled: boolean) => void = () => {};
    (Connect.continueFlow as jest.Mock)
      .mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (resolveUnrelated = resolve)),
      )
      .mockResolvedValueOnce(true);

    // An unrelated launch URL and the OAuth redirect are handled at the same time.
    const unrelated = continueFlow("supermoney-app://home", {
      onSuccess,
      onExit: jest.fn(),
    });
    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess,
      onExit: jest.fn(),
    });
    resolveUnrelated(false);
    await unrelated;

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("keeps presentLinkFlow callbacks when a redirect does not resume a flow", async () => {
    const onSuccess = jest.fn();
    await presentLinkFlow({
      linkSessionToken: "jwt_token",
      onSuccess,
      onExit: jest.fn(),
    });

    (Connect.continueFlow as jest.Mock).mockResolvedValueOnce(false);
    await continueFlow("supermoney-app://unrelated", {
      onSuccess: jest.fn(),
      onExit: jest.fn(),
    });
    emitNativeEvent("onSuccess", samplePayload);

    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("adds a missing onSuccess to pending fallback callbacks from an overlapping call", async () => {
    const onSuccess = jest.fn();
    let resolveFirst: (handled: boolean) => void = () => {};
    (Connect.continueFlow as jest.Mock)
      .mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValueOnce(true);

    const first = continueFlow("supermoney-app://home", { onEvent: jest.fn() });
    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess,
      onExit: jest.fn(),
    });
    resolveFirst(false);
    await first;

    expect(Connect.continueFlow).toHaveBeenLastCalledWith(
      "supermoney-app://mk-oauth",
      null,
      true,
    );
    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("does not replace callbacks a pending fallback already has", async () => {
    const firstOnSuccess = jest.fn();
    const secondOnSuccess = jest.fn();
    let resolveFirst: (handled: boolean) => void = () => {};
    (Connect.continueFlow as jest.Mock)
      .mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (resolveFirst = resolve)),
      )
      .mockResolvedValueOnce(true);

    const first = continueFlow("supermoney-app://mk-oauth", {
      onSuccess: firstOnSuccess,
    });
    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess: secondOnSuccess,
    });
    resolveFirst(true);
    await first;

    emitNativeEvent("onSuccess", samplePayload);
    expect(firstOnSuccess).toHaveBeenCalledTimes(1);
    expect(secondOnSuccess).not.toHaveBeenCalled();
  });

  it("releases presentLinkFlow callbacks when native presentLinkFlow rejects", async () => {
    const rejectedOnSuccess = jest.fn();
    const onSuccess = jest.fn();
    (Connect.presentLinkFlow as jest.Mock).mockRejectedValueOnce(
      new Error("missing activity"),
    );
    await expect(
      presentLinkFlow({
        linkSessionToken: "jwt_token",
        onSuccess: rejectedOnSuccess,
        onExit: jest.fn(),
      }),
    ).rejects.toThrow("missing activity");

    await continueFlow("supermoney-app://mk-oauth", {
      onSuccess,
      onExit: jest.fn(),
    });
    emitNativeEvent("onSuccess", samplePayload);

    expect(rejectedOnSuccess).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });
});
