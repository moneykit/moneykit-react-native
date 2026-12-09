import ExpoModulesCore
import MoneyKit

struct Configuration: Record {
    @Field var linkSessionToken: String
}

public class ConnectModule: Module {

    // MARK: - Private properties

    private var linkHandler: MKLinkHandler?

    // Identifies the current link flow, so a finished or replaced flow cannot deliver a result.
    private var activeFlowId = 0

    private let onSuccess = "onSuccess"
    private let onEvent = "onEvent"
    private let onExit = "onExit"

    // MARK: - Public functions

    public func definition() -> ModuleDefinition {
        Name("Connect")

        Events(
            onSuccess,
            onEvent,
            onExit
        )

        AsyncFunction("presentLinkFlow") { (value: Configuration) in
            // Resolve the view controller first so a failed presentation leaves no active handler.
            guard let currentViewcontroller = appContext?.utilities?.currentViewController() else {
                throw MissingCurrentViewControllerException()
            }

            self.activeFlowId += 1
            self.linkHandler = self.createLinkHandler(
                for: value.linkSessionToken,
                flowId: self.activeFlowId
            )
            self.linkHandler?.presentLinkFlow(on: currentViewcontroller)
        }
        .runOnQueue(.main)

         AsyncFunction("continueFlow") { (from: String, _: String?, _: Bool) -> Bool in
            guard let url = URL(string: from) else {
                throw InvalidOauthURLException()
            }

            guard let linkHandler = self.linkHandler else {
                return false
            }

            linkHandler.continueFlow(from: url)
            return true
        }
        .runOnQueue(.main)
    }

    // MARK: - Private functions

    private func createLinkHandler(for linkSessionToken: String, flowId: Int) -> MKLinkHandler? {
        do {
            let linkConfiguration =  try MKConfiguration(
                sessionToken: linkSessionToken,
                onSuccess: { [weak self] successType in
                    guard let self, flowId == self.activeFlowId else { return }
                    self.handleConnectSuccess(successType: successType)
                },
                onExit: { [weak self] error in
                    guard let self, flowId == self.activeFlowId else { return }
                    self.handleConnectExit(error: error)
                },
                onEvent: { [weak self] event in
                    guard let self, flowId == self.activeFlowId else { return }
                    self.handleConnectEvent(event: event)
                }
            )

            return MKLinkHandler(configuration: linkConfiguration)
        } catch let error as MKConfiguration.ConfigurationError {
            sendEvent(self.onExit, [
                "identifier": error.identifier,
                "displayedMessage": error.localizedDescription,
                "requestId": nil
            ])
            return nil
        } catch {
            sendEvent(self.onExit, [
                "identifier": "unknown",
                "displayedMessage": "Session token malformed",
                "requestId": nil
            ])
            return nil
        }
    }

    private func finishFlow() {
        // Ending the flow ignores any further callback for it, and continueFlow then reports no active flow.
        activeFlowId += 1
        linkHandler = nil
    }

    private func handleConnectSuccess(successType: MKLinkSuccessType) {
        finishFlow()

        switch successType {
        case let .linked(linkedInstitution):
            self.sendEvent(self.onSuccess, self.serialize(linkedInstitution) ?? [:])
        case let .relinked(relinkedInstitution):
            self.sendEvent(self.onSuccess, self.serialize(relinkedInstitution) ?? [:])
        @unknown default:
            break
        }
    }

    private func handleConnectExit(error: MKLinkError?) {
        finishFlow()

        if let error = error {
            sendEvent(self.onExit, [
                "identifier": error.errorId,
                "displayedMessage": error.displayedMessage,
                "requestId": error.requestId
            ])
        } else {
            sendEvent(self.onExit)
        }
    }

    private func handleConnectEvent(event: MKLinkEvent) {
        sendEvent(self.onEvent, [
            "name": event.name,
            "meta": event.meta,
            "properties": event.properties
        ])
    }

    private func serialize(_ object: Codable) -> [String: Any]? {
        guard let data = try? JSONEncoder().encode(object) else { return nil }

        return (try? JSONSerialization.jsonObject(with: data, options: .allowFragments)).flatMap { $0 as? [String: Any] }
    }
}
