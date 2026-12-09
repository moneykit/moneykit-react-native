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
    if (ConnectModule.hasActiveFlow || intent?.action != Intent.ACTION_VIEW) {
      return false
    }
    val uri = intent.data ?: return false
    val activity = activityRef.get() ?: return false
    if (!LinkSessionTokenStore(activity).matchesPendingRedirect(uri)) {
      return false
    }

    recordReplacedIntent(activity, intent)
    activity.setIntent(intent)
    return false
  }

  private class ReplacedIntent(
    val activityRef: WeakReference<Activity>,
    val original: Intent,
    val redirect: Intent,
  )

  companion object {
    private var pendingRestore: ReplacedIntent? = null

    @Synchronized
    private fun recordReplacedIntent(activity: Activity, redirect: Intent) {
      val currentIntent = activity.intent ?: return
      val existing = pendingRestore
      val original = if (existing?.activityRef?.get() === activity) existing.original else currentIntent
      pendingRestore = ReplacedIntent(WeakReference(activity), original, redirect)
    }

    internal fun restoreReplacedIntentIfNeeded(matchingUrl: String? = null) {
      val pending = synchronized(this) {
        val current = pendingRestore ?: return
        if (matchingUrl != null && current.redirect.dataString != matchingUrl) {
          return
        }
        pendingRestore = null
        current
      }
      val activity = pending.activityRef.get() ?: return
      val restore = Runnable {
        if (!activity.isDestroyed && activity.intent === pending.redirect) {
          activity.setIntent(pending.original)
        }
      }
      if (Looper.myLooper() == Looper.getMainLooper()) {
        restore.run()
      } else {
        activity.runOnUiThread(restore)
      }
    }
  }
}
