import { EventEmitter } from "expo-modules-core";

import Connect from "../Connect";
import { continueFlow, presentLinkFlow } from "../index";
import { LinkError, LinkEvent, SuccessPayload } from "../Connect.types";

type Listener = (...args: unknown[]) => void;

const listeners = new Map<string, Set<Listener>>();

function emitNativeEvent(eventName: string, ...args: unknown[]) {
  const registered = listeners.get(eventName);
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
      if (!listeners.has(eventName)) {
        listeners.set(eventName, new Set());
      }
      listeners.get(eventName)!.add(listener);
      return {
        remove: jest.fn(() => {
          listeners.get(eventName)?.delete(listener);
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
    listeners.clear();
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

    await continueFlow("supermoney-app://mk-oauth?state=oauth_1&status=success");

    expect(Connect.continueFlow).toHaveBeenCalledWith(
      "supermoney-app://mk-oauth?state=oauth_1&status=success",
      null,
    );

    emitNativeEvent("onSuccess", samplePayload);
    expect(onSuccess).toHaveBeenCalledWith(samplePayload);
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
