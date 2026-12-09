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

/**
 * Tracks the registered listeners. Listeners installed by `continueFlow` as a
 * cold-start fallback are removed again if no redirect resumes a flow with them,
 * so a later redirect can supply its own callbacks.
 */
type ListenerSet = {
  isFallback: boolean;
  pendingContinues: number;
  resumedFlow: boolean;
};
let activeListenerSet: ListenerSet | null = null;

function registerListeners(
  callbacks: Partial<ConnectCallbacks>,
  isFallback = false,
) {
  clearSubscriptions();
  activeCallbacks = callbacks;
  activeListenerSet = { isFallback, pendingContinues: 0, resumedFlow: false };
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
  const listenerSet = activeListenerSet;

  try {
    return await Connect.presentLinkFlow({ linkSessionToken });
  } catch (error) {
    // The flow did not start, so its callbacks must not receive a later flow's result.
    if (listenerSet === activeListenerSet) {
      clearSubscriptions();
    }
    throw error;
  }
}

/**
 * Passes an OAuth redirect to the active link flow.
 *
 * Callbacks passed here are a fallback for a fresh JavaScript runtime, such as
 * after Android ends the app process during OAuth. When a flow started by
 * `presentLinkFlow` is still active, its callbacks are kept and these are ignored.
 *
 * Resolves to `true` when the redirect was passed to a link flow.
 */
export async function continueFlow(
  url: string,
  options?: ContinueFlowOptions,
): Promise<boolean> {
  const { onSuccess, onExit, onEvent, linkSessionToken } = options ?? {};
  if (!activeListenerSet && (onSuccess || onExit || onEvent)) {
    registerListeners({ onSuccess, onExit, onEvent }, true);
  } else if (activeListenerSet?.isFallback && !activeListenerSet.resumedFlow) {
    // An overlapping call may supply a callback that the pending fallback lacks,
    // such as onSuccess after an onEvent-only call. Callbacks already set are kept.
    addMissingFallbackCallbacks({ onSuccess, onExit, onEvent });
  }

  // Restoring a saved session without a success listener would complete the
  // link and lose its result, so native only restores when one is registered.
  const canRestore = Boolean(activeCallbacks.onSuccess);
  if (!canRestore) {
    console.warn(
      "MoneyKit continueFlow was called with no active link flow and no onSuccess callback. " +
        "A pending Android link session will not be restored. Pass onSuccess and onExit to continueFlow.",
    );
  }

  const listenerSet = activeListenerSet;
  if (listenerSet) listenerSet.pendingContinues++;
  let handled = false;
  try {
    handled = Boolean(
      await Connect.continueFlow(url, linkSessionToken ?? null, canRestore),
    );
  } finally {
    if (listenerSet) {
      listenerSet.pendingContinues--;
      if (handled) listenerSet.resumedFlow = true;
      // Another overlapping call may still resume a flow with these listeners,
      // so they are released only after every call using them has finished.
      if (
        listenerSet === activeListenerSet &&
        listenerSet.isFallback &&
        !listenerSet.resumedFlow &&
        listenerSet.pendingContinues === 0
      ) {
        clearSubscriptions();
      }
    }
  }
  return handled;
}

function addMissingFallbackCallbacks(callbacks: Partial<ConnectCallbacks>) {
  const merged: Partial<ConnectCallbacks> = {
    onSuccess: activeCallbacks.onSuccess ?? callbacks.onSuccess,
    onExit: activeCallbacks.onExit ?? callbacks.onExit,
    onEvent: activeCallbacks.onEvent ?? callbacks.onEvent,
  };
  const changed =
    merged.onSuccess !== activeCallbacks.onSuccess ||
    merged.onExit !== activeCallbacks.onExit ||
    merged.onEvent !== activeCallbacks.onEvent;
  if (!changed) return;

  // Keep the same listener set, so calls already pending still release it correctly.
  const listenerSet = activeListenerSet;
  registerListeners(merged, true);
  activeListenerSet = listenerSet;
}

function clearSubscriptions() {
  subscriptions.forEach((subscription) => subscription.remove());
  subscriptions = [];
  activeCallbacks = {};
  activeListenerSet = null;
}
