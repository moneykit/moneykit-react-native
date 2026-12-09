package expo.modules.moneykitconnectreactnative

import android.content.Context
import android.net.Uri

internal class LinkSessionTokenStore(context: Context) {
  private val prefs = context.applicationContext.getSharedPreferences(
    PREFS_NAME,
    Context.MODE_PRIVATE
  )

  fun save(token: String, redirectUri: String? = null, nowMs: Long = System.currentTimeMillis()) {
    if (token.isBlank()) {
      clear()
      return
    }
    prefs.edit()
      .putString(KEY_SESSION_TOKEN, token)
      .putString(KEY_REDIRECT_URI, redirectUri)
      .putLong(KEY_SAVED_AT_MS, nowMs)
      .apply()
  }

  fun loadValid(nowMs: Long = System.currentTimeMillis()): String? {
    val token = prefs.getString(KEY_SESSION_TOKEN, null)
    val savedAtMs = prefs.getLong(KEY_SAVED_AT_MS, 0L)
    if (token.isNullOrBlank() || savedAtMs <= 0L) {
      clear()
      return null
    }
    if (nowMs - savedAtMs > SESSION_TTL_MS) {
      clear()
      return null
    }
    return token
  }

  fun loadValidRedirectUri(nowMs: Long = System.currentTimeMillis()): String? {
    if (loadValid(nowMs) == null) {
      return null
    }
    return prefs.getString(KEY_REDIRECT_URI, null)?.takeIf { it.isNotBlank() }
  }

  fun clear() {
    prefs.edit()
      .remove(KEY_SESSION_TOKEN)
      .remove(KEY_REDIRECT_URI)
      .remove(KEY_SAVED_AT_MS)
      .apply()
  }

  companion object {
    private const val PREFS_NAME = "com.moneykit.connect.reactnative.session"
    private const val KEY_SESSION_TOKEN = "link_session_token"
    private const val KEY_REDIRECT_URI = "redirect_uri"
    private const val KEY_SAVED_AT_MS = "saved_at_ms"

    // MoneyKit link session tokens expire 60 minutes after they are issued. The token is saved
    // later than that, so a token near this limit may already be expired when it is restored.
    internal const val SESSION_TTL_MS = 60L * 60L * 1000L
  }
}

internal fun isMatchingRedirectUri(incoming: Uri, expectedRedirectUri: String): Boolean {
  val expected = Uri.parse(expectedRedirectUri)
  val expectedScheme = expected.scheme
  if (expectedScheme.isNullOrEmpty() || !expectedScheme.equals(incoming.scheme, ignoreCase = true)) {
    return false
  }
  if (!expected.host.orEmpty().equals(incoming.host.orEmpty(), ignoreCase = true)) {
    return false
  }
  val expectedPath = expected.path.orEmpty().trimEnd('/')
  val incomingPath = incoming.path.orEmpty().trimEnd('/')
  return expectedPath == incomingPath
}
