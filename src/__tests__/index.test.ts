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
    continueFlow: jest.fn().mockResolvedValue(undefined),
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
  beforeEach(() => {
    mockListeners.clear();
    jest.clearAllMocks();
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
    );

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
  });

  it("keeps the original success callback when a warm redirect updates onEvent", async () => {
    const onSuccess = jest.fn();
    const originalOnEvent = jest.fn();
    const updatedOnEvent = jest.fn();
    await presentLinkFlow({
      linkSessionToken: "jwt_token",
      onSuccess,
      onExit: jest.fn(),
      onEvent: originalOnEvent,
    });

    await continueFlow("supermoney-app://mk-oauth", {
      onEvent: updatedOnEvent,
    });

    const event = { name: "oauth_completed" };
    emitNativeEvent("onEvent", event);
    emitNativeEvent("onSuccess", samplePayload);
    expect(originalOnEvent).not.toHaveBeenCalled();
    expect(updatedOnEvent).toHaveBeenCalledWith(event);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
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
        onExit,
      },
    );

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      "explicit_jwt",
    );

    const err: LinkError = {
      identifier: "user_exit",
      displayedMessage: "Closed",
      requestId: "req_1",
    };
    emitNativeEvent("onExit", err);
    expect(onExit).toHaveBeenCalledWith(err);
  });
});
