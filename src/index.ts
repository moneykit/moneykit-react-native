import { EventEmitter, Subscription } from "expo-modules-core";

import Connect from "./Connect";
import {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
  LinkError,
  SuccessPayload,
} from "./Connect.types";

export {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
} from "./Connect.types";

/**
 * Holds on to any existing event subscriptions even between link attempts so that
 * we may ensure they are cleaned up as needed, even in the unexpected case of
 * a missing exit signal from the native Connect module.
 *
 * Not ensuring this can lead to duplicate event processing or even Expo crashing
 * if it encounters an unexpected number of registered subscriptions in its own
 * cleanup functions.
 *
 * These subscriptions should all be `remove()`'d and the array itself emptied
 * prior to beginning any new link.
 */
let subscriptions: Subscription[] = [];
let activeCallbacks: Partial<ConnectCallbacks> = {};

function registerListeners(callbacks: Partial<ConnectCallbacks>) {
  clearSubscriptions();
  activeCallbacks = callbacks;
  const { onSuccess, onExit, onEvent } = callbacks;
  const emitter = new EventEmitter(Connect);
  subscriptions = [
    emitter.addListener("onSuccess", (payload: SuccessPayload) => {
      clearSubscriptions();
      onSuccess?.(payload);
    }),
    emitter.addListener("onExit", (error: LinkError | null) => {
      clearSubscriptions();
      onExit?.(error);
    }),
  ];
  if (onEvent) subscriptions.push(emitter.addListener("onEvent", onEvent));
}

export async function presentLinkFlow({
  onSuccess,
  onExit,
  onEvent,
  linkSessionToken,
}: ConnectConfiguration) {
  registerListeners({ onSuccess, onExit, onEvent });

  return await Connect.presentLinkFlow({ linkSessionToken });
}

export async function continueFlow(url: string, options?: ContinueFlowOptions) {
  const { onSuccess, onExit, onEvent, linkSessionToken } = options ?? {};
  if (onSuccess || onExit || onEvent) {
    registerListeners({
      onSuccess: onSuccess ?? activeCallbacks.onSuccess,
      onExit: onExit ?? activeCallbacks.onExit,
      onEvent: onEvent ?? activeCallbacks.onEvent,
    });
  }

  return await Connect.continueFlow(url, linkSessionToken ?? null);
}

function clearSubscriptions() {
  subscriptions.forEach((subscription) => subscription.remove());
  subscriptions = [];
  activeCallbacks = {};
}
