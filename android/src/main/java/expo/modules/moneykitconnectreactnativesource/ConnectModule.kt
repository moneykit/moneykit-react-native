package expo.modules.moneykitconnectreactnative

import android.net.Uri
import com.moneykit.connect.MkConfiguration
import com.moneykit.connect.MkLinkHandler
import com.moneykit.connect.entities.MkLinkError
import com.moneykit.connect.entities.MkLinkSuccessType
import com.moneykit.connect.entities.MkLinkedInstitution
import com.moneykit.connect.entities.MkRelinkedInstitution
import com.moneykit.connect.entities.MkLinkEvent
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class Configuration: Record {
  @Field
  var linkSessionToken: String = ""
}

class ConnectModule : Module() {
  private val currentActivity
    get() = appContext.currentActivity ?: throw Exceptions.MissingActivity()

  private var linkHandler: MkLinkHandler? = null

  // Identifies the current link flow, so a finished flow cannot deliver a second result.
  // It does not separate overlapping flows: the MoneyKit SDK sends WebView results through the
  // process-wide MkLinkHandler.current, so a late event from an older WebView reaches the newest
  // handler's callbacks and passes this check.
  private var activeFlowId = 0

  // The redirect that restored the current handler after process death. A cold start can deliver it
  // twice, for example through both the initial URL and a link listener.
  private var restoredFromUrl: String? = null

  private val onSuccess = "onSuccess"
  private val onEvent = "onEvent"
  private val onExit = "onExit"

  // Each module class must implement the definition function. The definition consists of components
  // that describes the module's functionality and behavior.
  // See https://docs.expo.dev/modules/module-api for more details about available components.
  override fun definition() = ModuleDefinition {
    // Sets the name of the module that JavaScript code will use to refer to the module. Takes a string as an argument.
    // Can be inferred from module's class name, but it's recommended to set it explicitly for clarity.
    // The module will be accessible from `requireNativeModule('Connect')` in JavaScript.
    Name("Connect")

    // Defines event names that the module can send to JavaScript.
    Events(
      "onSuccess",
      "onEvent",
      "onExit",
    )

    AsyncFunction("presentLinkFlow") { config: Configuration ->
      handlePresentLinkFlow(config.linkSessionToken)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("continueFlow") { urlString: String, linkSessionToken: String?, canRestore: Boolean ->
      handleContinueFlow(urlString, linkSessionToken, canRestore)
    }.runOnQueue(Queues.MAIN)
  }

  private fun tokenStore(): LinkSessionTokenStore? {
    val context = appContext.reactContext ?: appContext.currentActivity?.applicationContext
    return context?.let { LinkSessionTokenStore(it) }
  }

  private fun handlePresentLinkFlow(linkSessionToken: String) {
    // Resolve the activity first so a missing activity does not leave a saved session behind.
    val activity = currentActivity
    val flowId = ++activeFlowId
    restoredFromUrl = null
    val created = createLinkHandler(linkSessionToken, flowId)
    linkHandler = created?.second
    hasActiveFlow = created != null
    if (created != null) {
      val (configuration, handler) = created
      tokenStore()?.save(linkSessionToken, configuration.redirectUri)
      handler.presentLinkFlow(activity)
    } else {
      tokenStore()?.clear()
    }
  }

  private fun handleContinueFlow(urlString: String, linkSessionToken: String?, canRestore: Boolean): Boolean {
    val activity = currentActivity
    val url = Uri.parse(urlString)
    val existingHandler = linkHandler
    if (existingHandler != null) {
      if (urlString == restoredFromUrl) {
        return true
      }
      existingHandler.continueFlow(activity, url)
      return true
    }

    // Without a JavaScript success listener, a restored flow would finish and its result would be lost.
    if (!canRestore) {
      return false
    }

    val explicitToken = linkSessionToken?.takeIf { it.isNotBlank() }
    val tokenToRestore = explicitToken ?: tokenStore()?.loadValid() ?: return false

    val flowId = activeFlowId + 1
    val configuration = try {
      createConfiguration(tokenToRestore, flowId)
    } catch (error: Exception) {
      if (explicitToken == null) {
        tokenStore()?.clear()
      } else {
        emitConfigurationError(error)
      }
      return false
    }

    // Ignore unrelated deep links when restoring from persisted storage after process death.
    if (explicitToken == null && !isMatchingRedirectUri(url, configuration.redirectUri)) {
      return false
    }

    val restoredHandler = MkLinkHandler(configuration)
    activeFlowId = flowId
    linkHandler = restoredHandler
    hasActiveFlow = true
    restoredFromUrl = urlString
    if (explicitToken != null) {
      tokenStore()?.save(tokenToRestore, configuration.redirectUri)
    }
    restoredHandler.continueFlow(activity, url)
    return true
  }

  private fun createConfiguration(linkSessionToken: String, flowId: Int): MkConfiguration {
    return MkConfiguration(
      sessionToken = linkSessionToken,
      onSuccess = { if (flowId == activeFlowId) handleConnectSuccess(it) },
      onExit = { if (flowId == activeFlowId) handleConnectExit(it) },
      onEvent = { if (flowId == activeFlowId) handleConnectEvent(it) }
    )
  }

  private fun emitConfigurationError(error: Exception) {
    val invalidToken = error is MkConfiguration.ConfigurationError.InvalidSessionToken
    sendEvent(onExit, mapOf(
      "identifier" to if (invalidToken) "invalid_session_token" else "unknown",
      "displayedMessage" to if (invalidToken) "Invalid link session token" else "Could not configure MoneyKit Connect",
      "requestId" to null,
    ))
  }

  private fun createLinkHandler(linkSessionToken: String, flowId: Int): Pair<MkConfiguration, MkLinkHandler>? {
    return try {
      val configuration = createConfiguration(linkSessionToken, flowId)
      Pair(configuration, MkLinkHandler(configuration))
    } catch (error: Exception) {
      emitConfigurationError(error)
      null
    }
  }

  private fun finishFlow() {
    // Ending the flow ignores any further callback for it, so its result reaches JavaScript once.
    activeFlowId++
    linkHandler = null
    hasActiveFlow = false
    restoredFromUrl = null
    tokenStore()?.clear()
    ConnectActivityLifecycleListener.restoreReplacedIntentIfNeeded()
  }

  companion object {
    @Volatile
    internal var hasActiveFlow: Boolean = false
  }

  private fun handleConnectSuccess(successType: MkLinkSuccessType) {
    finishFlow()

    when (successType) {
      is MkLinkSuccessType.Linked ->
        sendEvent(onSuccess, successType.institution.toMap())

      is MkLinkSuccessType.Relinked ->
        sendEvent(onSuccess, successType.institution.toMap())
    }
  }

  private fun handleConnectExit(error: MkLinkError?) {
    finishFlow()

    if (error == null) {
      sendEvent(onExit)
      return
    }

    sendEvent(onExit, mapOf(
      "identifier" to error.errorId,
      "displayedMessage" to error.displayedMessage,
      "requestId" to error.requestId
    ))
  }

  private fun handleConnectEvent(event: MkLinkEvent) {
    sendEvent(onEvent, mapOf(
      "name" to event.name,
      "properties" to event.properties
    ))
  }

  private fun MkLinkedInstitution.toMap() = mapOf(
    "linkIdentifier" to linkId,
    "institution" to mapOf(
      "id" to institution.id,
      "name" to institution.name,
    ),
    "token" to mapOf(
      "value" to token.value
    ),
    "accounts" to accounts.map { account ->
      mapOf(
        "id" to account.id,
        "name" to account.name,
        "mask" to account.mask,
        "type" to account.type,
      )
    },
    "trackedScreens" to trackedScreens.map { trackedScreen ->
      mapOf(
        "name" to trackedScreen.name,
        "tag" to trackedScreen.tag,
      )
    },
  )

  private fun MkRelinkedInstitution.toMap() = mapOf(
    "linkIdentifier" to linkId,
    "institution" to mapOf(
      "id" to institution.id,
      "name" to institution.name,
    ),
    "accounts" to accounts.map { account ->
      mapOf(
        "id" to account.id,
        "name" to account.name,
        "mask" to account.mask,
        "type" to account.type,
      )
    },
    "trackedScreens" to trackedScreens.map { trackedScreen ->
      mapOf(
        "name" to trackedScreen.name,
        "tag" to trackedScreen.tag,
      )
    },
  )
}
