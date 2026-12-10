# Connect React Native

MoneyKit Connect is a quick and secure way to link bank accounts from within your app. The drop-in framework handles connecting to a financial institution in your app (credential validation, multi-factor authentication, error handling, etc.) without passing sensitive information to your server

# Installation in Expo projects

> [!NOTE]
> Make sure you have the [expo-build-properties](https://docs.expo.dev/versions/latest/sdk/build-properties/) plugin installed in your project.

```
npx expo install @moneykit/connect-react-native
```

You will also need to specify the deployment target for iOS and a minimum SDK version for Android in your `app.json` or `app.config.js` file:
```json
"plugins": [
  [
    "expo-build-properties",
    {
      "ios": {
        "deploymentTarget": "14.0"
      },
      "android": {
        "minSdkVersion": 26,
      },
    }
  ]
]
```



> [!IMPORTANT]  
> This package cannot be used in the "Expo Go" app because [it requires custom native code](https://docs.expo.dev/workflow/customizing/).

Rebuild your app as described in the ["Adding custom native code"](https://docs.expo.dev/workflow/customizing/) guide.

```
npx expo prebuild
```

# Installation in bare React Native projects

For bare React Native projects, you must ensure that you have [installed and configured the `expo` package](https://docs.expo.dev/bare/installing-expo-modules/) before continuing.

### Add the package to your npm dependencies

```
npm install @moneykit/connect-react-native
```

### Configure for iOS

Run `npx pod-install` after installing the npm package.

### Configure for Android

No additional set up necessary.

### API Example

A simple example of the Connect SDK can be found [here](https://github.com/moneykit/moneykit-react-native/blob/main/example/App.tsx)

### Resume Android OAuth after a cold start

Register your MoneyKit OAuth redirect URI with your app and handle it on startup as well as when the app is already running. On Android, a bank may return to a fresh app process. The SDK can restore the pending link session, and the app must supply its completion callbacks again so it can finish handling the link result.

With Expo Linking, `useURL()` provides the initial URL and subsequent deep links. In your app's deep-link handler, confirm the URL matches your MoneyKit redirect URI, then call:

```ts
await continueFlow(url, { onSuccess, onExit });
```

Use the same success and exit handling as in `presentLinkFlow`. If a flow started by `presentLinkFlow` is still active in the current JavaScript runtime, it keeps its own callbacks and those passed to `continueFlow` are ignored. They are used only when no flow is active, such as after Android has ended the app process.

The SDK restores a saved session only when an `onSuccess` callback is registered, so that the link result is not lost. If you call `continueFlow(url)` without callbacks and no flow is active, the session is not restored and a warning is logged.

`continueFlow` resolves to `true` when it passed the redirect to a link flow, and to `false` when there was no flow to continue. You can use `false` to offer the user a way to start linking again.

If you pass `linkSessionToken` to `continueFlow`, the SDK does not check the URL against your redirect URI. Pass only MoneyKit redirect URLs in that case.

On Android, `onExit` now receives a `LinkError` with `identifier`, `displayedMessage` and `requestId` when the flow ends with an error, as it does on iOS.

The pending session token is stored in app-private preferences for up to 60 minutes and removed when the flow ends. To keep it out of Android Auto Backup, exclude the `com.moneykit.connect.reactnative.session.xml` shared preferences file in your backup rules.

In Expo apps, the SDK automatically preserves the OAuth redirect `Intent` when Android delivers it to `MainActivity.onNewIntent` before React Native finishes booting after process death. If you have a bare React Native `MainActivity` that does not use Expo's `ReactActivityDelegateWrapper`, call `setIntent(intent)` inside `onNewIntent(intent)` so `Linking.getInitialURL()` returns the redirect URL on cold start.
