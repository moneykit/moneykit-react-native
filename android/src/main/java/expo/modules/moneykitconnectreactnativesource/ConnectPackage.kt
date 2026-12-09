package expo.modules.moneykitconnectreactnative

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.lang.ref.WeakReference

class ConnectPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context?
  ): List<ReactActivityLifecycleListener> {
    return listOf(ConnectActivityLifecycleListener(activityContext))
  }
}

/**
 * Preserves an OAuth redirect Intent on Android cold starts after process death.
 *
 * When Android's Low Memory Killer kills the backgrounded host app while Chrome Custom Tabs is
 * open, the `singleTask` MainActivity record stays in the task stack with its original launcher
 * Intent. When the bank redirects back, Android recreates MainActivity with that launcher Intent
 * and delivers the OAuth redirect to `onNewIntent` before React Native finishes initializing.
 * React Native drops that early `onNewIntent` event and does not call `setIntent(intent)`, leaving
 * `Linking.getInitialURL()` returning `null`.
 *
 * Calling `activity.setIntent(intent)` here when no in-memory flow is active and the URI matches
 * the persisted MoneyKit session lets `Linking.getInitialURL()` / `useURL()` deliver the redirect
 * once JavaScript boots.
 */
internal class ConnectActivityLifecycleListener(
  activityContext: Context?
) : ReactActivityLifecycleListener {
  private var activityRef = WeakReference(activityContext as? Activity)

  override fun onCreate(activity: Activity?, savedInstanceState: Bundle?) {
    if (activity != null) {
      activityRef = WeakReference(activity)
    }
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    if (ConnectModule.hasActiveFlow) {
      return false
    }
    if (intent?.action != Intent.ACTION_VIEW) {
      return false
    }
    val uri = intent.data ?: return false
    val activity = activityRef.get() ?: return false
    val expectedRedirectUri = LinkSessionTokenStore(activity).loadValidRedirectUri() ?: return false
    if (!isMatchingRedirectUri(uri, expectedRedirectUri)) {
      return false
    }

    rememberReplacedIntent(activity, activity.intent, intent)
    activity.setIntent(intent)
    return false
  }

  companion object {
    private val lock = Any()
    private var replacedActivityRef: WeakReference<Activity>? = null
    private var originalIntent: Intent? = null
    private var appliedRedirectIntent: Intent? = null

    private fun rememberReplacedIntent(activity: Activity, previous: Intent?, redirect: Intent) {
      synchronized(lock) {
        val currentActivity = replacedActivityRef?.get()
        if (currentActivity !== activity || originalIntent == null) {
          originalIntent = previous
        }
        replacedActivityRef = WeakReference(activity)
        appliedRedirectIntent = redirect
      }
    }

    internal fun restoreReplacedIntentIfNeeded() {
      val activity: Activity
      val previous: Intent
      val redirect: Intent
      synchronized(lock) {
        activity = replacedActivityRef?.get() ?: run {
          clearStateLocked()
          return
        }
        previous = originalIntent ?: run {
          clearStateLocked()
          return
        }
        redirect = appliedRedirectIntent ?: run {
          clearStateLocked()
          return
        }
        clearStateLocked()
      }

      val restore = Runnable {
        if (!activity.isDestroyed && activity.intent === redirect) {
          activity.setIntent(previous)
        }
      }
      if (Looper.myLooper() == Looper.getMainLooper()) {
        restore.run()
      } else {
        activity.runOnUiThread(restore)
      }
    }

    private fun clearStateLocked() {
      replacedActivityRef = null
      originalIntent = null
      appliedRedirectIntent = null
    }
  }
}
