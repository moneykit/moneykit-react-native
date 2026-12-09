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

    AsyncFunction("continueFlow") { urlString: String, linkSessionToken: String? ->
      handleContinueFlow(urlString, linkSessionToken)
    }.runOnQueue(Queues.MAIN)
  }

  private fun tokenStore(): LinkSessionTokenStore? {
    val context = appContext.reactContext ?: appContext.currentActivity?.applicationContext
    return context?.let { LinkSessionTokenStore(it) }
  }

  private fun handlePresentLinkFlow(linkSessionToken: String) {
    val handler = createLinkHandler(linkSessionToken)
    linkHandler = handler
    if (handler != null) {
      tokenStore()?.save(linkSessionToken)
      handler.presentLinkFlow(currentActivity)
    } else {
      tokenStore()?.clear()
    }
  }

  private fun handleContinueFlow(urlString: String, linkSessionToken: String?) {
    val url = Uri.parse(urlString)
    val existingHandler = linkHandler
    if (existingHandler != null) {
      existingHandler.continueFlow(currentActivity, url)
      return
    }

    val explicitToken = linkSessionToken?.takeIf { it.isNotBlank() }
    val tokenToRestore = explicitToken ?: tokenStore()?.loadValid() ?: return

    val configuration = try {
      createConfiguration(tokenToRestore)
    } catch (error: Exception) {
      if (explicitToken == null) {
        tokenStore()?.clear()
      } else {
        emitConfigurationError(error)
      }
      return
    }

    // Ignore unrelated deep links when restoring from persisted storage after process death.
    if (explicitToken == null && !isMatchingRedirectUri(url, configuration.redirectUri)) {
      return
    }

    val restoredHandler = MkLinkHandler(configuration)
    linkHandler = restoredHandler
    if (explicitToken != null) {
      tokenStore()?.save(tokenToRestore)
    }
    restoredHandler.continueFlow(currentActivity, url)
  }

  private fun createConfiguration(linkSessionToken: String): MkConfiguration {
    return MkConfiguration(
      sessionToken = linkSessionToken,
      onSuccess = { handleConnectSuccess(it) },
      onExit = { handleConnectExit(it) },
      onEvent = { handleConnectEvent(it) }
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

  private fun createLinkHandler(linkSessionToken: String): MkLinkHandler? {
    return try {
      MkLinkHandler(createConfiguration(linkSessionToken))
    } catch (error: Exception) {
      emitConfigurationError(error)
      null
    }
  }

  private fun handleConnectSuccess(successType: MkLinkSuccessType) {
    tokenStore()?.clear()
    linkHandler = null

    when (successType) {
      is MkLinkSuccessType.Linked ->
        sendEvent(onSuccess, successType.institution.toMap())

      is MkLinkSuccessType.Relinked ->
        sendEvent(onSuccess, successType.institution.toMap())
    }
  }

  private fun handleConnectExit(error: MkLinkError?) {
    tokenStore()?.clear()
    linkHandler = null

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
