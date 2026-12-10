import { EventEmitter, Subscription } from "expo-modules-core";

import Connect from "./Connect";
import {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
  LinkError,
  LinkEvent,
  SuccessPayload,
} from "./Connect.types";

export {
  ConnectCallbacks,
  ConnectConfiguration,
  ContinueFlowOptions,
} from "./Connect.types";

/**
 * Holds the active event subscriptions and callbacks for a single link flow so
 * that they are cleaned up on terminal events or before beginning a new link.
 *
 * Listeners installed by `continueFlow` as a cold-start fallback are removed
 * again if no redirect resumes a flow with them, so a later redirect can supply
 * its own callbacks.
 */
type ActiveSession = {
  callbacks: Partial<ConnectCallbacks>;
  emitter: EventEmitter;
  subscriptions: Subscription[];
  hasEventSubscription: boolean;
  isFallback: boolean;
  pendingContinues: number;
  resumedFlow: boolean;
};

let activeSession: ActiveSession | null = null;

function startSession(
  callbacks: Partial<ConnectCallbacks>,
  isFallback = false,
): ActiveSession {
  clearSession();
  const emitter = new EventEmitter(Connect);
  const session: ActiveSession = {
    callbacks: { ...callbacks },
    emitter,
    subscriptions: [],
    hasEventSubscription: false,
    isFallback,
    pendingContinues: 0,
    resumedFlow: false,
  };
  session.subscriptions.push(
    emitter.addListener("onSuccess", (payload: SuccessPayload) => {
      const { onSuccess } = session.callbacks;
      clearSession();
      onSuccess?.(payload);
    }),
    emitter.addListener("onExit", (error: LinkError | null) => {
      const { onExit } = session.callbacks;
      clearSession();
      onExit?.(error);
    }),
  );
  if (session.callbacks.onEvent) {
    attachEventListener(session);
  }
  activeSession = session;
  return session;
}

function attachEventListener(session: ActiveSession) {
  if (session.hasEventSubscription) return;
  session.hasEventSubscription = true;
  session.subscriptions.push(
    session.emitter.addListener("onEvent", (event: LinkEvent) => {
      session.callbacks.onEvent?.(event);
    }),
  );
}

export async function presentLinkFlow({
  onSuccess,
  onExit,
  onEvent,
  linkSessionToken,
}: ConnectConfiguration) {
  const session = startSession({ onSuccess, onExit, onEvent });

  try {
    return await Connect.presentLinkFlow({ linkSessionToken });
  } catch (error) {
    // The flow did not start, so its callbacks must not receive a later flow's result.
    if (session === activeSession) {
      clearSession();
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
  if (!activeSession && (onSuccess || onExit || onEvent)) {
    startSession({ onSuccess, onExit, onEvent }, true);
  } else if (activeSession?.isFallback && !activeSession.resumedFlow) {
    // An overlapping call may supply a callback that the pending fallback lacks,
    // such as onSuccess after an onEvent-only call. Callbacks already set are kept.
    activeSession.callbacks.onSuccess ??= onSuccess;
    activeSession.callbacks.onExit ??= onExit;
    if (!activeSession.callbacks.onEvent && onEvent) {
      activeSession.callbacks.onEvent = onEvent;
      attachEventListener(activeSession);
    }
  }

  // Restoring a saved session without a success listener would complete the
  // link and lose its result, so native only restores when one is registered.
  const canRestore = Boolean(activeSession?.callbacks.onSuccess);
  if (!canRestore) {
    console.warn(
      "MoneyKit continueFlow was called with no active link flow and no onSuccess callback. " +
        "A pending Android link session will not be restored. Pass onSuccess and onExit to continueFlow.",
    );
  }

  const session = activeSession;
  if (session) session.pendingContinues++;
  let handled = false;
  try {
    handled = Boolean(
      await Connect.continueFlow(url, linkSessionToken ?? null, canRestore),
    );
  } finally {
    if (session) {
      session.pendingContinues--;
      if (handled) session.resumedFlow = true;
      // Another overlapping call may still resume a flow with these listeners,
      // so they are released only after every call using them has finished.
      if (
        session === activeSession &&
        session.isFallback &&
        !session.resumedFlow &&
        session.pendingContinues === 0
      ) {
        clearSession();
      }
    }
  }
  return handled;
}

function clearSession() {
  if (!activeSession) return;
  activeSession.subscriptions.forEach((subscription) => subscription.remove());
  activeSession = null;
}
