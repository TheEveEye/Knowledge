import AuthenticationServices
import Observation
import SwiftUI

/// Server commands behind the existing ChatGPT settings presentation.
@MainActor @Observable final class CloudAISettings {
    var selections: [String: CloudSelection] = [:]
    var useDefaultModels = true
    var error: String?
    private(set) var modelError: String?
    private(set) var busy = false
    private(set) var loadingModels = false
    private(set) var savingControl: String?
    private(set) var requiresReview = false
    private var version = CloudJSON.null
    private var values: [String: CloudJSON] = [:]
    private var loaded = false
    private let roles = ["import", "chat", "preparation", "assessment"]

    func load(_ library: CloudLibraryStore) {
        guard !loaded else { return }; loaded = true
        version = library.preferences.value("version"); values = library.preferences.value("values").object
        selections = Dictionary(uniqueKeysWithValues: roles.map { ($0, library.selection(for: $0)) })
        useDefaultModels = values["useDefaultModels"]?.flag ?? roles.allSatisfy {
            let selection = self.selection($0), expected = defaults(for: $0, funding: selection)
            return selection.model == expected.model && selection.reasoning == expected.reasoning
        }
    }
    func selection(_ role: String) -> CloudSelection { selections[role] ?? CloudSelection() }
    var connectionID: UUID? { selection("import").connectionID }
    var funding: String { selection("import").funding }
    func setDefaults(_ enabled: Bool, library: CloudLibraryStore) {
        useDefaultModels = enabled
        if enabled { for role in roles { selections[role] = defaults(for: role, funding: selection(role)) } }
        save(library, control: "defaults")
    }
    func setModel(_ model: String, role: String, library: CloudLibraryStore) {
        var value = selection(role); value.model = model
        if !RecallPreparationReasoning.options(for: model).contains(where: { $0.rawValue == value.reasoning }) { value.reasoning = "automatic" }
        selections[role] = value; save(library, control: role)
    }
    func setReasoning(_ reasoning: String, role: String, library: CloudLibraryStore) {
        selections[role]?.reasoning = reasoning; save(library, control: role + "Reasoning")
    }
    func selectConnection(_ id: UUID, library: CloudLibraryStore) async throws {
        let previous = selections
        error = nil
        for role in roles { var value = selection(role); value.funding = "chatgpt"; value.connectionID = id; selections[role] = value }
        do { try await persist(library) }
        catch {
            selections = previous
            requiresReview = (error as? CloudFailure)?.code == "VERSION_CONFLICT"
            throw error
        }
        await reloadModels(library)
    }
    func useAPI(_ library: CloudLibraryStore) {
        for role in roles { selections[role]?.funding = "api"; selections[role]?.connectionID = nil }
        save(library, control: "funding")
    }
    func save(_ library: CloudLibraryStore, control: String = "retry") {
        guard !busy else { return }; busy = true; savingControl = control; error = nil
        Task {
            defer { busy = false; savingControl = nil }
            do {
                try await persist(library)
                if control == "funding" || control == "retry" { await reloadModels(library) }
            }
            catch is CancellationError { }
            catch { self.error = error.localizedDescription; requiresReview = (error as? CloudFailure)?.code == "VERSION_CONFLICT" }
        }
    }
    func reloadSaved(_ library: CloudLibraryStore) async {
        loaded = false; load(library); requiresReview = false; error = nil
        if funding == "api" || connectionID != nil { await reloadModels(library) }
    }
    func reloadModels(_ library: CloudLibraryStore) async {
        guard !loadingModels else { return }; loadingModels = true; modelError = nil
        defer { loadingModels = false }
        do { try await library.loadModels(selection: selection("import")) }
        catch is CancellationError { }
        catch { modelError = error.localizedDescription }
    }
    private func persist(_ library: CloudLibraryStore) async throws {
        var next = values; next["useDefaultModels"] = .bool(useDefaultModels)
        next["aiSelection"] = selection("import").json
        for role in roles { next[role + "Selection"] = selection(role).json }
        try await library.savePreferences(next, expectedVersion: version)
        version = .number(version.int + 1); values = next; requiresReview = false
    }
    private func defaults(for role: String, funding: CloudSelection) -> CloudSelection {
        var value = funding
        switch role {
        case "import": value.model = CloudSelection.defaultImportModel
        case "assessment": value.model = "gpt-6.1-terra"
        default: value.model = "gpt-6-luna"
        }
        value.reasoning = ["preparation", "assessment"].contains(role) ? "medium" : "automatic"
        return value
    }
}

struct CloudChatGPTAccountView: View {
    @Environment(CloudLibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @Environment(\.webAuthenticationSession) private var webSession
    private var authentication: AuthenticationStore { library.client.account.chatGPTAuthorization }
    @State private var settings = CloudAISettings()
    @State private var connecting = false
    @State private var selecting: String?
    @State private var pendingDisconnect: CloudJSON?
    @State private var error: String?
    private var connections: [CloudJSON] { library.connections.filter { $0.text("status") == "active" } }
    private var active: CloudJSON? { connections.first { $0.cloudID.lowercased() == settings.connectionID?.uuidString.lowercased() } }
    private var busy: Bool {
        connecting || authentication.operationInProgress || selecting != nil || settings.busy || settings.loadingModels ||
            library.busyActions.contains { $0.hasPrefix("disconnect-") }
    }

    var body: some View {
        NavigationStack {
            List {
                if let active {
                    Section("Connected account") { connectionRow(active) }
                    Section("ChatGPT plan") {
                        Label("Your ChatGPT plan is connected", systemImage: "checkmark.circle")
                        Link("Manage ChatGPT usage", destination: ChatGPTAccountLinks.usage)
                    }
                }
                if active != nil || settings.funding == "api" { modelSettings }
                if library.apiEnabled { Section("AI funding") { fundingPicker } }
                Section("ChatGPT connections") {
                    ForEach(connections, id: \.cloudID) { connection in
                        Button {
                            selectConnection(connection.cloudID, control: connection.cloudID)
                        } label: {
                            HStack {
                                connectionRow(connection); Spacer()
                                if library.busyActions.contains(disconnectKey(connection)) {
                                    ActionProgressLabel(title: "Disconnecting…", isBusy: true)
                                } else if selecting == connection.cloudID { ProgressView() }
                                else if connection.text("id").lowercased() == settings.connectionID?.uuidString.lowercased() {
                                    Image(systemName: "checkmark").foregroundStyle(.primary).accessibilityLabel("Selected account")
                                }
                            }.contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) { disconnectButton(connection) }
                        .swipeActions(edge: .leading, allowsFullSwipe: false) { disconnectButton(connection) }
                        .disabled(busy)
                    }
                    if library.selfHostedEnabled {
                        Button(action: connect) {
                            ActionProgressLabel(
                                title: connecting ? "Connecting to ChatGPT…" : authentication.retryClientID != nil ? "Retry connecting to ChatGPT" : (connections.isEmpty ? "Connect ChatGPT" : "Add another ChatGPT connection"),
                                isBusy: connecting
                            )
                            .lineLimit(connecting ? 1 : nil)
                        }.disabled(busy)
                    }
                }
                if let message = error ?? settings.error ?? settings.modelError {
                    Section {
                        InlineErrorMessage(message: message)
                        if settings.requiresReview {
                            Button { error = nil; Task { await settings.reloadSaved(library) } } label: {
                                ActionProgressLabel(title: "Reload saved settings", isBusy: settings.loadingModels)
                            }.disabled(busy)
                        } else if error == nil, settings.error != nil {
                            Button { settings.save(library) } label: {
                                ActionProgressLabel(title: "Retry saving settings", isBusy: settings.savingControl == "retry")
                            }.disabled(busy)
                        }
                    }
                }
                if let active {
                    Section {
                        Button("Disconnect ChatGPT", role: .destructive) { pendingDisconnect = active }
                            .disabled(busy)
                    }
                }
                ForEach(library.connections.filter { $0.value("revocationPending").flag }, id: \.cloudID) { connection in
                    Section {
                        CloudActionButton("Retry disconnecting " + connection.text("label"), key: disconnectKey(connection)) { try await disconnect(connection) }.disabled(busy)
                    }
                }
            }
            .navigationTitle("ChatGPT connection")
            .navigationBarTitleDisplayMode(.inline)
            .alert(disconnectTitle, isPresented: Binding(
                get: { pendingDisconnect != nil },
                set: { if !$0 { pendingDisconnect = nil } }
            ), presenting: pendingDisconnect) { connection in
                Button("Cancel", role: .cancel) {}
                Button("Disconnect", role: .destructive) {
                    error = nil
                    library.perform(disconnectKey(connection), reportError: { error = $0 }) {
                        try await disconnect(connection)
                    }
                }
            } message: { connection in
                let identity = connection.value("identity")
                let account = identity.value("email").string ?? identity.text("name")
                let label = connection.text("label")
                let description = account.isEmpty || account == label ? label : "\(account) (\(label))"
                Text("Knowledge will disconnect \(description). Running and queued tasks using this connection will stop.")
            }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.disabled(busy) } }
            .task {
                settings.load(library)
                if active != nil || settings.funding == "api" {
                    await settings.reloadModels(library)
                }
            }
        }.interactiveDismissDisabled(busy).cloudConnectionGate()
    }
    private var fundingPicker: some View {
        let selected = settings.funding == "api" ? "api" : active?.cloudID ?? "chatgpt"
        let accounts = connections
        return Picker(selection: Binding(get: { selected }, set: { choice in
            if choice == "api" { error = nil; settings.useAPI(library) }
            else { selectConnection(choice, control: "funding") }
        })) {
            if selected == "chatgpt" { Text("ChatGPT plan").tag("chatgpt") }
            ForEach(accounts, id: \.cloudID) { connection in
                Text(accounts.count == 1 ? "ChatGPT plan" : "ChatGPT plan · " + connection.text("label")).tag(connection.cloudID)
            }
            Text("Server API allowance").tag("api")
        } label: {
            ActionProgressLabel(title: "Use", isBusy: settings.savingControl == "funding" || selecting == "funding")
        }.disabled(busy)
    }

    private func selectConnection(_ key: String, control: String) {
        guard let id = UUID(uuidString: key) else { return }
        selecting = control; error = nil
        Task {
            defer { selecting = nil }
            do { try await settings.selectConnection(id, library: library) }
            catch { self.error = error.localizedDescription }
        }
    }

    private var modelSettings: some View {
        Section("Default models") {
            Toggle(isOn: Binding(get: { settings.useDefaultModels }, set: { settings.setDefaults($0, library: library) })) {
                ActionProgressLabel(title: "Use default models", isBusy: settings.savingControl == "defaults")
            }.disabled(busy)
            Group {
                modelPicker("Importing", role: "import")
                modelPicker("Chat", role: "chat")
                modelPicker("Recall questions", role: "preparation")
                reasoningPicker("Question reasoning", role: "preparation")
                modelPicker("Recall assessment", role: "assessment")
                reasoningPicker("Assessment reasoning", role: "assessment")
            }.disabled(settings.useDefaultModels || busy)
            ReloadModelsButton(isLoading: settings.loadingModels) { await settings.reloadModels(library) }
                .disabled(busy || (settings.useDefaultModels && settings.modelError == nil))
        }
    }
    private func modelPicker(_ title: String, role: String) -> some View {
        ModelPicker(
            title: title,
            selection: Binding(
                get: { settings.selection(role).model },
                set: { settings.setModel($0, role: role, library: library) }
            ),
            isSaving: settings.savingControl == role
        )
    }
    private func reasoningPicker(_ title: String, role: String) -> some View {
        Picker(selection: Binding(get: { settings.selection(role).reasoning }, set: { settings.setReasoning($0, role: role, library: library) })) {
            ForEach(RecallPreparationReasoning.options(for: settings.selection(role).model), id: \.self) { Text($0.title).tag($0.rawValue) }
        } label: { ActionProgressLabel(title: title, isBusy: settings.savingControl == role + "Reasoning") }
    }
    private func connectionRow(_ connection: CloudJSON) -> some View {
        let name = connection.value("identity").text("name"), email = connection.value("identity").value("email").string
        return ChatGPTConnectionRow(name: !name.isEmpty ? name : email ?? "ChatGPT account", email: email, label: connection.text("label"))
    }
    private func connect() {
        connecting = true; error = nil
        let authentication = self.authentication
        authentication.setWebAuthenticationSession(webSession)
        Task {
            defer { connecting = false }
            do {
                let id = try await authentication.connect(existingLabels: Set(library.connections.map { $0.text("label") })) { connection, credentials in
                    guard let access = credentials.accessToken, let refresh = credentials.refreshToken,
                          let expiry = credentials.expiresAt, credentials.planEnabled else { throw AuthenticationError.invalidResponse }
                    let result = try await library.mutate("/api/v1/ai/connections/handoff", fields: [
                        "clientID": .string(connection.clientID), "label": .string(connection.label), "accessToken": .string(access), "refreshToken": .string(refresh), "idToken": .string(credentials.idToken),
                        "expiresAt": .number((expiry.timeIntervalSince1970 * 1000).rounded(.down)), "scopes": .array(credentials.scopes.map { .string($0) })
                    ])
                    guard let id = UUID(uuidString: result.text("id")) else { throw AuthenticationError.invalidResponse }
                    return id
                }
                guard let id else { error = authentication.message; return }
                library.scheduleRefresh()
                try await settings.selectConnection(id, library: library)
            } catch { self.error = error.localizedDescription }
        }
    }
    private var disconnectTitle: LocalizedStringKey {
        if let pendingDisconnect, pendingDisconnect.cloudID == active?.cloudID {
            return "Disconnect your selected ChatGPT account?"
        }
        return "Disconnect ChatGPT?"
    }
    private func disconnectKey(_ connection: CloudJSON) -> String { "disconnect-" + connection.cloudID }
    private func disconnectButton(_ connection: CloudJSON) -> some View {
        Button("Disconnect") { pendingDisconnect = connection }
            .tint(.red)
    }
    private func disconnect(_ connection: CloudJSON) async throws {
        let result = try await library.mutate("/api/v1/ai/connections/" + connection.text("id"), method: "DELETE", fields: ["expectedVersion": connection.value("version")])
        error = result.value("revoked").flag ? nil : "This connection is disabled in Knowledge. Remote revocation was not confirmed. Disconnect it in ChatGPT settings."
    }
}
