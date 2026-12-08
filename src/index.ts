import { EventEmitter, Subscription } from "expo-modules-core";

import Connect from "./Connect";
import {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
} from "./Connect.types";

export {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
} from "./Connect.types";

type EventName = "onSuccess" | "onExit" | "onEvent";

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

const addListenerWithCleanup = (
  emitter: EventEmitter,
  eventName: EventName,
  listener: Function,
) => {
  subscriptions.push(
    emitter.addListener(eventName, (...args: unknown[]) => {
      // Perform callback
      listener(...args);

      // Cleanup registered listeners on completion
      const isExitOrSuccessEvent = ["onExit", "onSuccess"].includes(eventName);
      if (isExitOrSuccessEvent) {
        clearSubscriptions();
      }
    }),
  );
};

function registerListeners({
  onSuccess,
  onExit,
  onEvent,
}: Partial<ConnectCallbacks>) {
  const emitter = new EventEmitter(Connect);
  clearSubscriptions();

  if (onSuccess) addListenerWithCleanup(emitter, "onSuccess", onSuccess);
  if (onExit) addListenerWithCleanup(emitter, "onExit", onExit);
  if (onEvent) addListenerWithCleanup(emitter, "onEvent", onEvent);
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
  if (options && (options.onSuccess || options.onExit || options.onEvent)) {
    registerListeners(options);
  }

  return await Connect.continueFlow(url, options?.linkSessionToken ?? null);
}

function clearSubscriptions() {
  subscriptions.forEach((subscription) => subscription.remove());
  subscriptions = [];
}
