import { CodedError } from 'expo-modules-core';

import { ConnectConfiguration } from "./Connect.types";

export default {
    async presentInstitutionSelectionFlow({
        onSuccess,
        onExit,
        onEvent,
        linkSessionToken,
      }: ConnectConfiguration) {
        throw new CodedError('UNAVAILABLE', 'Connect not available');
      },
      async presentLinkFlow({
        onSuccess,
        onExit,
        onEvent,
        linkSessionToken,
      }: ConnectConfiguration) {
        throw new CodedError('UNAVAILABLE', 'Connect not available');
      },
      async continueFlow(
        url: string,
        linkSessionToken?: string | null,
        canRestore?: boolean
      ): Promise<boolean> {
        throw new CodedError('UNAVAILABLE', 'Connect not available');
      }
};
