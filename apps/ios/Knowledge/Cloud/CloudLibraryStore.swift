import CryptoKit
import Foundation
import Observation

@MainActor @Observable final class CloudLibraryStore {
    enum State { case loading, ready, unavailable(String), closed }
    private(set) var state = State.loading
    private(set) var hasLoaded = false
    private(set) var isConnecting = false
    private(set) var subjects: [CloudSubject] = []
    private(set) var study: CloudDailyStudy?
    private(set) var entries: [CloudEntity] = [] {
        didSet { conceptIndex = CloudConceptIndex(entries: entries) }
    }
    private(set) var conceptIndex = CloudConceptIndex(entries: [])
    private(set) var sources: [CloudJSON] = []
    private(set) var subjectMaterials: [CloudJSON] = []
    private(set) var supportsMaterials = false
    private(set) var drafts: [CloudJSON] = []
    private(set) var allDrafts: [CloudJSON] = []
    private(set) var jobs: [CloudJSON] = []
    private(set) var decisions: [CloudJSON] = []
    private(set) var recall = CloudJSON.null
    private(set) var preferences = CloudJSON.null
    private(set) var connections: [CloudJSON] = []
    private(set) var models: [CloudJSON] = []
    @ObservationIgnored private var modelRequest = UUID()
    private(set) var apiEnabled = false
    private(set) var supportsPhotoImport = false
    private(set) var supportsStudyResources = false
    private(set) var supportsPractice = false
    private(set) var supportsFunctionGraphs = false
    private(set) var studyActivityEpoch = 0
    @ObservationIgnored private var practiceView: (id: UUID, view: CloudJSON, expires: ContinuousClock.Instant)?
    @ObservationIgnored private let laterKey: String
    private(set) var laterToday: [String: Date]
    private(set) var selfHostedEnabled = false
    private(set) var activeSubjectID: UUID?
    private(set) var invalidationEpoch = 0
    private var subjectInvalidations: [UUID: Int] = [:]
    private var objectiveInvalidations: [UUID: Int] = [:]
    private var tutorInvalidations: [UUID: Int] = [:]
    private(set) var busyActions: Set<String> = []
    var message: String?
    private(set) var isForeground = true
    private var chatSessions: [UUID: CloudChatSession] = [:]
    private var importEditors: [String: CloudImportEditor] = [:]
    private var recallControllers: [String: CloudRecallController] = [:]
    private var recallVoiceControllers: [String: CloudRecallVoiceController] = [:]
    let client: CloudClient
    // Board-video consent is local to this installation, server and account.
    // Teaching defaults and diagnostic capture never enable it.
    @ObservationIgnored private let boardSharingKey: String
    var automaticallyShareTutorBoards: Bool {
        didSet { UserDefaults.standard.set(automaticallyShareTutorBoards, forKey: boardSharingKey) }
    }
    // This local preference only selects the version for a new session.
    @ObservationIgnored private let tutorVersionKey: String
    var tutorVoiceVersion: TutorVoiceVersion {
        didSet { UserDefaults.standard.set(tutorVoiceVersion.rawValue, forKey: tutorVersionKey) }
    }
    var hasSavedTutorVersion: Bool {
        UserDefaults.standard.string(forKey: tutorVersionKey).flatMap(TutorVoiceVersion.init(rawValue:)) != nil
    }
    @ObservationIgnored private let folder: URL
    @ObservationIgnored private let operationFile: URL
    @ObservationIgnored private var eventTask: Task<Void, Never>?
    @ObservationIgnored private var receivingLibraryEvents = false
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var operationIDs: [String: UUID] = [:]
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var connectionGeneration = UUID()
    @ObservationIgnored private var refreshGeneration = UUID()
    @ObservationIgnored private var subjectSnapshots: [UUID: CloudSubjectSnapshot] = [:]
    @ObservationIgnored private var subjectEpochs: [UUID: UUID] = [:]
    @ObservationIgnored private var snapshotEpochs: [UUID: UUID] = [:]
    @ObservationIgnored private var subjectReads: [UUID: (id: UUID, reviewingImportID: String?, task: Task<CloudSubjectSnapshot, Error>)] = [:]
    @ObservationIgnored private var snapshotReviewIDs: [UUID: String] = [:]
    @ObservationIgnored private var importReview: (id: String, subjectID: UUID, readers: Set<UUID?>)?
    @ObservationIgnored private var materialReads: [UUID: (id: UUID, includeQuestions: Bool, task: Task<[CloudJSON], Error>)] = [:]
    @ObservationIgnored private var recallMaterials: [UUID: [CloudJSON]] = [:]
    // Both local mutations and server events invalidate the question sheet's read.
    private(set) var materialEpochs: [UUID: UUID] = [:]
    @ObservationIgnored private var questionMaterialIDs: Set<UUID> = []
    @ObservationIgnored private var refreshPending = false
    @ObservationIgnored private var pendingProgressSubjects: Set<UUID> = []
    @ObservationIgnored private var bootstrapRead: (id: UUID, task: Task<CloudLibraryBootstrap, Error>)?
    @ObservationIgnored private var navigationTask: Task<Void, Never>?
    private(set) var loadedSubjectID: UUID?
    private(set) var displayedRevisionID: UUID?
    private(set) var displayedSubjectVersion: Int?

    init(account: KnowledgeAccountStore, userID: UUID) throws {
        let credentials = try account.cloudCredentials()
        guard credentials.user.id == userID else { throw KnowledgeAccountError.unauthorized }
        client = CloudClient(account: account, userID: userID, origin: credentials.origin)
        let originKey = SHA256.hash(data: Data(credentials.origin.utf8)).map { String(format: "%02x", $0) }.joined()
        let sharingKey = "Knowledge.tutor.boardVideo.\(originKey).\(userID.uuidString.lowercased())"
        let hiddenKey = "Knowledge.study.later.\(originKey).\(userID.uuidString.lowercased())"
        laterKey = hiddenKey
        laterToday = (UserDefaults.standard.dictionary(forKey: hiddenKey) as? [String: Date] ?? [:])
            .filter { Calendar.current.isDateInToday($0.value) }
        boardSharingKey = sharingKey
        automaticallyShareTutorBoards = UserDefaults.standard.bool(forKey: sharingKey)
        // Respect an explicit comparison choice across upgrades.
        let versionKey = "Knowledge.tutor.voiceVersion.v2.\(originKey).\(userID.uuidString.lowercased())"
        tutorVersionKey = versionKey
        tutorVoiceVersion = UserDefaults.standard.string(forKey: versionKey).flatMap(TutorVoiceVersion.init(rawValue:)) ?? .v062
        let files = FileManager.default
        func accountDirectory(in location: FileManager.SearchPathDirectory) throws -> URL {
            let root = try files.url(for: location, in: .userDomainMask, appropriateFor: nil, create: true)
            let directory = root.appendingPathComponent("KnowledgeCloud-v1", isDirectory: true)
                .appendingPathComponent(originKey, isDirectory: true).appendingPathComponent(userID.uuidString.lowercased(), isDirectory: true)
            try files.createDirectory(at: directory, withIntermediateDirectories: true,
                                      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            return directory
        }
        folder = try accountDirectory(in: .cachesDirectory)
        // Downloads are replaceable. Losing an unacknowledged command ID can
        // create a second draft or repeat a paid request after cache eviction.
        var support = try accountDirectory(in: .applicationSupportDirectory)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try support.setResourceValues(values)
        operationFile = support.appendingPathComponent("pending-operations.json")
        let legacy = folder.appendingPathComponent(operationFile.lastPathComponent)
        if !files.fileExists(atPath: operationFile.path), files.fileExists(atPath: legacy.path) {
            try files.moveItem(at: legacy, to: operationFile)
        }
        if files.fileExists(atPath: operationFile.path) {
            operationIDs = try JSONDecoder().decode([String: UUID].self, from: Data(contentsOf: operationFile))
        }
    }
    var ready: Bool { if case .ready = state { true } else { false } }
    var activeSubject: CloudSubject? { subjects.first { $0.id == activeSubjectID } }
    func invalidationID(for subjectID: UUID?) -> Int {
        invalidationEpoch &+ (subjectID.flatMap { subjectInvalidations[$0] } ?? 0)
    }
    func objectiveInvalidationID(for subjectID: UUID?) -> Int {
        invalidationEpoch &+ (subjectID.flatMap { objectiveInvalidations[$0] } ?? 0)
    }
    func tutorInvalidationID(for subjectID: UUID) -> Int {
        invalidationEpoch &+ (tutorInvalidations[subjectID] ?? 0)
    }
    func canRetryCancelledImport(_ job: CloudJSON) -> Bool {
        guard job.text("kind") == "import", job.text("status") == "cancelled", !job.value("isRecheck").flag else { return false }
        let id = job.text("importID")
        guard drafts.contains(where: { $0.text("id") == id && $0.text("status") == "processing" }) else { return false }
        // Earlier servers didn't label rechecks. Once the first import has
        // completed, a cancelled historical recheck is never resumable.
        return job.value("isRecheck") != .null || !jobs.contains {
            $0.text("kind") == "import" && $0.text("importID") == id && $0.text("status") == "completed"
        }
    }
    func currentJob(importID: String? = nil, kind: String? = nil) -> CloudJSON? {
        jobs.filter { job in
            guard importID == nil || job.text("importID") == importID, kind == nil || job.text("kind") == kind else { return false }
            if job.text("status") == "cancelled" { return importID != nil && canRetryCancelledImport(job) }
            return job.text("status") != "completed"
        }.sorted {
            let left = ["queued", "running"].contains($0.text("status")), right = ["queued", "running"].contains($1.text("status"))
            return left != right ? left : $0.text("updatedAt") > $1.text("updatedAt")
        }.first
    }
    func start() {
        if case .closed = state { return }
        guard !isConnecting else { return }
        // An inactive -> active transition (for example, dismissing Control Center)
        // does not need to replace a healthy foreground connection.
        if isForeground, eventTask != nil {
            switch state {
            case .ready, .loading: return
            case .unavailable, .closed: break
            }
        }
        isForeground = true
        connectionGeneration = UUID()
        let previous = eventTask
        previous?.cancel()
        refreshTask?.cancel()
        refreshTask = nil
        isConnecting = true
        let run = generation, connection = connectionGeneration
        eventTask = Task { [weak self, client] in
            defer {
                if let self, connectionGeneration == connection {
                    eventTask = nil
                    isConnecting = false
                    receivingLibraryEvents = false
                }
            }
            await previous?.value
            var retrying = false
            while !Task.isCancelled, client.account.user?.id == client.userID {
                // Losing the invalidation channel alone says nothing about an
                // active call. Revalidate the library and selected subject first.
                do {
                    guard let self, generation == run, connectionGeneration == connection, isForeground else { return }
                    isConnecting = true
                    receivingLibraryEvents = false
                    if retrying { bootstrapRead = nil }
                    invalidateSubjectSnapshots()
                    try await refresh()
                    try Task.checkCancellation()
                    guard connectionGeneration == connection, isForeground else { return }
                    isConnecting = false
                } catch {
                    guard let self, !Task.isCancelled, generation == run, connectionGeneration == connection, isForeground else { return }
                    isConnecting = false
                    if !(error is CancellationError) { state = .unavailable(error.localizedDescription) }
                    do { try await Task.sleep(for: .seconds(3)) } catch { return }
                    continue
                }
                if retrying {
                    do { try await Task.sleep(for: .seconds(3)) } catch { return }
                }
                retrying = true
                do {
                    try await client.events { [weak self] event, value in
                        guard let self, generation == run, connectionGeneration == connection, isForeground else { throw CancellationError() }
                        if event == "unauthorized" { client.account.cloudSessionEnded(userID: client.userID); throw CancellationError() }
                        if event == "reconnect" { throw URLError(.networkConnectionLost) }
                        if event == "invalidate" {
                            receivingLibraryEvents = true
                            let resource = value.text("resource")
                            // Keep personal activity independent of curriculum
                            // reads. Only an open activity view needs a refresh.
                            if ["practiceSessions", "tutorSessions", "recallSessions", "recall", "objectives", "all"].contains(resource) {
                                studyActivityEpoch &+= 1
                            }
                            if resource == "tutorSessions" || resource == "practiceSessions" {
                                if let id = UUID(uuidString: value.text("subjectID")) {
                                    tutorInvalidations[id, default: 0] &+= 1
                                }
                                return
                            }
                            if let id = UUID(uuidString: value.text("subjectID")) {
                                if resource == "importProgress" || resource == "objectiveProgress" {
                                    pendingProgressSubjects.insert(id)
                                    schedulePendingRefresh()
                                    return
                                }
                                if resource == "objectives" {
                                    objectiveInvalidations[id, default: 0] &+= 1
                                    return
                                }
                                subjectInvalidations[id, default: 0] &+= 1
                                if resource != "recallSessions" {
                                    invalidateSubjectSnapshots(id, includeMaterials: !["jobs", "imports", "decisions", "sources"].contains(resource))
                                }
                            } else if resource == "all" {
                                invalidationEpoch &+= 1
                                invalidateSubjectSnapshots()
                            }
                            if resource != "recallSessions" { scheduleRefresh() }
                        }
                    }
                } catch {
                    // A timeout, server reconnect or malformed stream follows
                    // the same revalidation path as an orderly end of stream.
                    if Task.isCancelled || client.account.user?.id != client.userID { return }
                }
            }
        }
    }
    func suspend() {
        if case .closed = state { return }
        isForeground = false
        isConnecting = false
        connectionGeneration = UUID()
        for session in chatSessions.values { session.suspend() }
        for controller in recallControllers.values { controller.interrupt(message: "Assessment paused. Your answer was kept; retry when you resume.") }
        for controller in recallVoiceControllers.values { controller.stop() }
        refreshGeneration = UUID()
        eventTask?.cancel()
        receivingLibraryEvents = false
        refreshTask?.cancel(); refreshTask = nil
        pendingProgressSubjects.removeAll()
        cancelSubjectReads(); state = .loading
    }
    func chat(for subjectID: UUID, importID: String? = nil) -> CloudChatSession {
        let id = importID.flatMap(UUID.init(uuidString:)) ?? subjectID
        if let session = chatSessions[id] { return session }
        let session = CloudChatSession(subjectID: subjectID, importID: importID, library: self)
        chatSessions[id] = session
        return session
    }
    func importEditor(for id: String) throws -> CloudImportEditor {
        if let editor = importEditors[id] { return editor }
        let editor = try CloudImportEditor(importID: id, library: self); importEditors[id] = editor; return editor
    }
    func recallController(for id: String) -> CloudRecallController {
        let id = id.lowercased()
        if let controller = recallControllers[id] { return controller }
        let controller = CloudRecallController(sessionID: id, library: self); recallControllers[id] = controller; return controller
    }
    func recallVoiceController(for id: String) -> CloudRecallVoiceController {
        if let controller = recallVoiceControllers[id] { return controller }
        let controller = CloudRecallVoiceController(sessionID: id, library: self); recallVoiceControllers[id] = controller; return controller
    }
    func close() {
        if case .closed = state { return }
        isConnecting = false
        generation = UUID(); refreshGeneration = UUID(); eventTask?.cancel(); refreshTask?.cancel(); cancelSubjectReads(); client.close()
        pendingProgressSubjects.removeAll(); objectiveInvalidations.removeAll(); tutorInvalidations.removeAll()
        subjectSnapshots = [:]; subjectEpochs = [:]; snapshotEpochs = [:]; snapshotReviewIDs = [:]; importReview = nil; recallMaterials = [:]; materialEpochs = [:]; questionMaterialIDs = []; subjectInvalidations = [:]; loadedSubjectID = nil
        for session in chatSessions.values { session.close() }
        for editor in importEditors.values { editor.close() }
        for controller in recallControllers.values { controller.close() }
        for controller in recallVoiceControllers.values { controller.stop() }
        recallVoiceControllers = [:]
        recallControllers = [:]
        importEditors = [:]
        chatSessions = [:]
        study = nil
        practiceView = nil
        laterToday = [:]
        UserDefaults.standard.removeObject(forKey: laterKey)
        subjectMaterials = []
        subjects = []; entries = []; sources = []; drafts = []; allDrafts = []; jobs = []; decisions = []; connections = []; models = []; preferences = .null; recall = .null; operationIDs = [:]; hasLoaded = false; state = .closed
        for directory in [folder, operationFile.deletingLastPathComponent()] where FileManager.default.fileExists(atPath: directory.path) {
            do { try FileManager.default.removeItem(at: directory) }
            catch { message = "Some local account data could not be removed." }
        }
    }
    // Confirmed commands schedule a display refresh without making their success
    // depend on a read that a newer server invalidation may cancel.
    func checkObjectiveRevision(_ revision: UUID, expected: UUID?) throws {
        guard revision == expected else {
            scheduleRefresh()
            throw CloudFailure(code: "VERSION_CONFLICT", message: "The subject changed. Reload its learning objectives.")
        }
    }

    func scheduleRefresh() {
        refreshPending = true
        schedulePendingRefresh()
    }
    private func schedulePendingRefresh() {
        guard refreshTask == nil else { return }
        let run = generation, connection = connectionGeneration
        refreshTask = Task { [weak self] in
            guard let self else { return }
            defer { if connectionGeneration == connection { refreshTask = nil } }
            while refreshPending || !pendingProgressSubjects.isEmpty, !Task.isCancelled, generation == run, connectionGeneration == connection, isForeground {
                do {
                    try await Task.sleep(for: .milliseconds(250))
                    let progressSubjects = pendingProgressSubjects
                    pendingProgressSubjects.removeAll()
                    for id in progressSubjects where id != activeSubjectID || refreshPending { snapshotEpochs[id] = nil }
                    if refreshPending || !ready {
                        refreshPending = false
                        try await refresh(forceSubject: !ready)
                    } else {
                        do { try await refreshJobProgress(for: progressSubjects) }
                        catch is CancellationError { throw CancellationError() }
                        catch {
                            // Fall back to the normal snapshot path on a failed incremental read.
                            guard generation == run, connectionGeneration == connection, isForeground else { return }
                            for id in progressSubjects { snapshotEpochs[id] = nil }
                            refreshPending = true
                        }
                    }
                } catch is CancellationError {
                    // A newer invalidation may cancel a subject read. Its queued
                    // refresh still needs to run; don't cancel/restart HTTP work.
                    if Task.isCancelled { return }
                } catch {
                    if generation == run, connectionGeneration == connection, isForeground { state = .unavailable(error.localizedDescription) }
                }
            }
        }
    }
    private func refreshJobProgress(for subjectIDs: Set<UUID>) async throws {
        let run = generation, connection = connectionGeneration, refresh = refreshGeneration
        let selected = activeSubjectID.flatMap { subjectIDs.contains($0) ? $0 : nil }
        let epoch = selected.flatMap { subjectEpochs[$0] }
        let query = selected.map(progressQuery) ?? ""
        let rows = try await client.decoded([CloudJSON].self, path: "/api/v1/jobs/progress" + query)
        try Task.checkCancellation()
        guard generation == run, connectionGeneration == connection, isForeground else { throw CancellationError() }
        if refreshPending {
            // A lifecycle or library change overtook this read.
            if let selected { snapshotEpochs[selected] = nil }
            return
        }
        guard refreshGeneration == refresh, selected.flatMap({ subjectEpochs[$0] }) == epoch else {
            // A navigation or command refresh started during the read. Don't
            // cancel or overwrite it with an older response.
            pendingProgressSubjects.formUnion(subjectIDs)
            return
        }
        for row in rows where ["import", "prepareCommit"].contains(row.text("kind")) {
            guard let index = allDrafts.firstIndex(where: { $0.text("jobID") == row.cloudID }),
                  allDrafts[index].text("jobStatus") == "running" else { continue }
            // The selected subject also gets previews. Keep only the counters in the library.
            let progress = CloudJSON.object(row.value("progress").object.filter {
                ["stage", "phase", "completed", "total"].contains($0.key)
            })
            guard progress != allDrafts[index].value("progress") else { continue }
            var draft = allDrafts[index].object
            draft["progress"] = progress
            allDrafts[index] = .object(draft)
        }
        guard let selected else { return }
        guard activeSubjectID == selected else { snapshotEpochs[selected] = nil; return }
        let updates = rows.filter { UUID(uuidString: $0.text("subjectID")) == selected }
        let running = jobs.filter(isProgressJob)
        let revisionChanged = updates.contains { UUID(uuidString: $0.text("revisionID")) != displayedRevisionID }
        guard !revisionChanged, loadedSubjectID == selected,
              let snapshot = subjectSnapshots[selected],
              Set(running.map(\.cloudID)) == Set(updates.map(\.cloudID)) else {
            if let read = subjectReads[selected] {
                // Let an initial navigation snapshot publish before comparing job sets.
                _ = try await read.task.value
                try Task.checkCancellation()
                pendingProgressSubjects.insert(selected)
                return
            }
            // An unrecognized job, a finished job or a new revision needs more than progress.
            if revisionChanged { subjectInvalidations[selected, default: 0] &+= 1 }
            invalidateSubjectSnapshots(selected, includeMaterials: revisionChanged)
            refreshPending = true
            return
        }
        guard let refreshed = mergingProgress(updates, into: snapshot.jobs) else { return }
        subjectSnapshots[selected]?.jobs = refreshed
        jobs = refreshed
    }

    private func isProgressJob(_ job: CloudJSON) -> Bool {
        job.text("status") == "running" && ["import", "prepareCommit", "prepareObjectives"].contains(job.text("kind"))
    }

    private func progressQuery(_ subjectID: UUID) -> String {
        var query = "?subjectID=" + subjectID.uuidString.lowercased()
        guard loadedSubjectID == subjectID, snapshotEpochs[subjectID] == subjectEpochs[subjectID] else { return query }
        let plans = jobs.filter {
            $0.text("kind") == "import" && $0.text("status") == "running" && !$0.value("progress").value("sourceSections").array.isEmpty
        }
        guard let job = plans.first(where: { $0.text("importID") == importReview?.id }) ?? plans.first,
              let id = UUID(uuidString: job.cloudID) else { return query }
        query += "&knownPlanID=" + id.uuidString.lowercased()
        let progress = job.value("progress"), batches = progress.value("batches").array
        if !batches.isEmpty, batches.count == progress.value("extractionTotal").int, batches.allSatisfy({ $0.text("state") == "checked" }) {
            query += "&allBatchesChecked=true"
        }
        return query
    }

    // Streaming reports change updatedAt without advancing the command version.
    // Keep newer progress when an older subject snapshot finishes out of order.
    private func mergingProgress(_ updates: [CloudJSON], into current: [CloudJSON]) -> [CloudJSON]? {
        let byID = Dictionary(updates.filter(isProgressJob).map { ($0.cloudID, $0) }, uniquingKeysWith: { first, _ in first })
        guard !byID.isEmpty else { return nil }
        var changed = false
        let result = current.map { job in
            guard job.text("status") == "running", let next = byID[job.cloudID],
                  job.text("kind") == next.text("kind"), job.text("subjectID") == next.text("subjectID"),
                  job.text("importID") == next.text("importID") else { return job }
            let version = job.value("version").int, incoming = next.value("version").int
            guard incoming > version || (incoming == version && next.text("updatedAt") > job.text("updatedAt")) else { return job }
            var fields = job.object, progress = next.value("progress").object
            // A scoped response can omit these immutable parts of a known plan.
            for key in ["sourceSections", "batches"] where progress[key] == nil { progress[key] = job.value("progress")[key] }
            fields["progress"] = .object(progress)
            fields["updatedAt"] = next.value("updatedAt")
            fields["version"] = next.value("version")
            changed = true
            return .object(fields)
        }
        return changed ? result : nil
    }
    func select(_ id: UUID?, loadSnapshot: Bool = true) {
        importReview = nil
        navigationTask?.cancel()
        for other in Array(subjectReads.keys) where other != id { subjectReads.removeValue(forKey: other)?.task.cancel() }
        for other in Array(materialReads.keys) where other != id { materialReads.removeValue(forKey: other)?.task.cancel() }
        activeSubjectID = id
        if let id, let snapshot = subjectSnapshots[id] { display(snapshot) }
        else { clearSubject() }
        guard id != nil, ready, loadSnapshot else { return }
        navigationTask = Task { [weak self] in await self?.refreshForNavigation() }
    }
    func beginImportReview(_ id: String, reader: UUID? = nil) {
        guard let subjectID = activeSubjectID else { return }
        // A pushed editor can appear before the previous screen disappears.
        // The last disappearing screen releases the full draft snapshot.
        if importReview?.id == id, importReview?.subjectID == subjectID {
            importReview?.readers.insert(reader)
        } else {
            importReview = (id, subjectID, [reader])
        }
    }
    func endImportReview(_ id: String, reader: UUID? = nil) {
        guard importReview?.id == id else { return }
        importReview?.readers.remove(reader)
        if importReview?.readers.isEmpty == true { importReview = nil }
    }
    /// Publish the requested draft before fetching the rest of its subject.
    func loadDraft(_ id: String) async throws {
        let run = generation, selected = activeSubjectID
        guard isForeground, selected != nil else { throw CancellationError() }
        let row = try await client.json("/api/v1/imports/" + id)
        try Task.checkCancellation()
        guard generation == run, isForeground, activeSubjectID == selected,
              UUID(uuidString: row.text("subjectID")) == selected,
              row.text("id") == id else { throw CancellationError() }
        if let index = drafts.firstIndex(where: { $0.text("id") == id }) {
            let confirmed = drafts[index]
            if confirmed.value("version") == row.value("version"), confirmed.text("updatedAt") > row.text("updatedAt") {
                drafts[index] = confirmed.restoringDraft(from: row)
            } else if confirmed.value("version").int <= row.value("version").int { drafts[index] = row }
        } else {
            drafts.append(row)
        }
        // A summary-only snapshot cannot satisfy an open import review.
        if let selected, let snapshot = subjectSnapshots[selected],
           snapshotReviewIDs[selected] != id || !snapshot.drafts.contains(where: { $0.text("id") == id }) {
            snapshotEpochs[selected] = nil
        }
    }
    func refresh(forceSubject: Bool = true) async throws {
        try Task.checkCancellation()
        if case .closed = state { throw CancellationError() }
        guard isForeground else { throw CancellationError() }
        let run = generation, refresh = UUID(); refreshGeneration = refresh
        let read: Task<CloudLibraryBootstrap, Error>
        if let existing = bootstrapRead { read = existing.task }
        else {
            let token = UUID()
            read = Task { [weak self] in
                guard let self else { throw CancellationError() }
                defer { if bootstrapRead?.id == token { bootstrapRead = nil } }
                return try await client.decoded(CloudLibraryBootstrap.self, path: "/api/v1/library")
            }
            bootstrapRead = (token, read)
        }
        let bootstrap = try await read.value
        let (all, allDraftValues, prefs, configuration) = (bootstrap.subjects, bootstrap.drafts, bootstrap.preferences, bootstrap.configuration)
        try Task.checkCancellation()
        guard generation == run else { throw CancellationError() }
        guard refreshGeneration == refresh else { return }
        let subjectIDs = Set(all.map(\.id))
        // Navigation uses confirmed in-memory snapshots.
        for id in Set(subjectSnapshots.keys).union(subjectReads.keys).subtracting(subjectIDs) {
            invalidateSubjectSnapshots(id); subjectSnapshots[id] = nil; snapshotReviewIDs[id] = nil
        }
        subjects = all.sorted { $0.createdAt < $1.createdAt }
        study = bootstrap.study
        allDrafts = allDraftValues.sorted { $0.text("updatedAt") > $1.text("updatedAt") }
        // A bootstrap started before a confirmed preference write may finish afterwards.
        if prefs.value("version").int >= preferences.value("version").int { preferences = prefs }
        connections = configuration.value("items").array
        supportsPhotoImport = configuration.value("photoImportV1").flag
        supportsStudyResources = configuration.value("studyResourcesV1").flag
        supportsMaterials = configuration.value("materialsV1").flag
        supportsPractice = configuration.value("practiceV1").flag
        supportsFunctionGraphs = configuration.value("functionGraphsV1").flag
        selfHostedEnabled = configuration.value("selfHostedEnabled").flag; apiEnabled = configuration.value("apiEnabled").flag
        if let selected = activeSubjectID, !subjectIDs.contains(selected) { activeSubjectID = nil; clearSubject() }
        hasLoaded = true
        // Initial/foreground/reconnect reads must succeed before the library is accessible.
        // Subsequent refreshes leave the confirmed screen visible while requests are running.
        if let selected = activeSubjectID, let subject = subjects.first(where: { $0.id == selected }) {
            let value = try await loadSubject(subject, force: forceSubject)
            try Task.checkCancellation()
            guard generation == run, refreshGeneration == refresh else { return }
            if activeSubjectID == selected { display(value) }
        }
        state = .ready
        for session in chatSessions.values { session.resumeQueued() }
    }
    private func clearSubject() {
        loadedSubjectID = nil
        displayedRevisionID = nil
        displayedSubjectVersion = nil
        subjectMaterials = []
        entries = []; sources = []; drafts = []; jobs = []; decisions = []; recall = .null
    }
    private func display(_ snapshot: CloudSubjectSnapshot) {
        if loadedSubjectID != snapshot.subject.id || displayedRevisionID != snapshot.subject.revisionID {
            entries = snapshot.entries
            displayedRevisionID = snapshot.subject.revisionID
        }
        loadedSubjectID = snapshot.subject.id
        displayedSubjectVersion = snapshot.subject.version
        subjectMaterials = snapshot.materials
        sources = snapshot.sources.sorted { $0.text("createdAt") > $1.text("createdAt") }
        // A direct draft read may have finished after this snapshot started.
        let confirmedDrafts = Dictionary(drafts.filter { UUID(uuidString: $0.text("subjectID")) == snapshot.subject.id }.map { ($0.text("id"), $0) }, uniquingKeysWith: { first, _ in first })
        drafts = snapshot.drafts.map { row in
            if let confirmed = confirmedDrafts[row.text("id")] {
                if confirmed.value("version").int > row.value("version").int { return confirmed }
                // A summary read already in flight must not erase the full draft
                // that the newly opened review fetched at the same version.
                if importReview?.id == row.text("id"), confirmed.value("version") == row.value("version") {
                    if confirmed.text("updatedAt") > row.text("updatedAt") { return confirmed.restoringDraft(from: row) }
                    return row.restoringDraft(from: confirmed)
                }
            }
            return row
        }.sorted { $0.text("updatedAt") > $1.text("updatedAt") }
        jobs = subjectSnapshots[snapshot.subject.id]?.jobs ?? snapshot.jobs; decisions = snapshot.decisions
        var dashboard = snapshot.recall.object
        if let materials = recallMaterials[snapshot.subject.id] { dashboard["materials"] = .array(materials) }
        recall = .object(dashboard)
    }
    private func cancelSubjectReads() {
        bootstrapRead?.task.cancel(); bootstrapRead = nil
        navigationTask?.cancel(); navigationTask = nil
        for read in subjectReads.values { read.task.cancel() }
        for read in materialReads.values { read.task.cancel() }
        subjectReads = [:]; materialReads = [:]
    }
    private func invalidateSubjectSnapshots(_ id: UUID? = nil, includeMaterials: Bool = true) {
        let ids = id.map { Set([$0]) } ?? Set(subjectSnapshots.keys).union(subjectReads.keys).union(subjectEpochs.keys)
        for id in ids {
            subjectEpochs[id] = UUID()
            subjectReads.removeValue(forKey: id)?.task.cancel()
            if includeMaterials {
                materialEpochs[id] = UUID()
                materialReads.removeValue(forKey: id)?.task.cancel()
                recallMaterials[id] = nil
                questionMaterialIDs.remove(id)
            }
        }
    }
    private func loadSubject(_ subject: CloudSubject, force: Bool = false) async throws -> CloudSubjectSnapshot {
        let reviewingImportID = importReview.flatMap { $0.subjectID == subject.id ? $0.id : nil }
        if let read = subjectReads[subject.id] {
            if read.reviewingImportID == reviewingImportID { return try await read.task.value }
            read.task.cancel(); subjectReads[subject.id] = nil
        }
        if !force, receivingLibraryEvents, let snapshot = subjectSnapshots[subject.id], snapshot.subject.version == subject.version,
           snapshotReviewIDs[subject.id] == reviewingImportID,
           snapshotEpochs[subject.id] == subjectEpochs[subject.id] { return snapshot }
        let id = subject.id, run = generation, token = UUID(), epoch = subjectEpochs[subject.id] ?? UUID()
        subjectEpochs[id] = epoch
        let task = Task<CloudSubjectSnapshot, Error> { [weak self] in
            guard let self else { throw CancellationError() }
            defer { if subjectReads[id]?.id == token { subjectReads[id] = nil } }
            let confirmedDraft = reviewingImportID.flatMap { reviewID in
                self.drafts.first { $0.text("id") == reviewID && $0.value("draft") != .null }
                    ?? self.subjectSnapshots[id]?.drafts.first { $0.text("id") == reviewID }
            }
            var snapshot = try await client.subjectSnapshot(subject, reviewingImportID: reviewingImportID,
                confirmed: subjectSnapshots[id], confirmedDraft: confirmedDraft)
            try Task.checkCancellation()
            guard generation == run, isForeground, subjectEpochs[id] == epoch,
                  subjects.contains(where: { $0.id == id }) else { throw CancellationError() }
            if let previous = subjectSnapshots[id], let latest = mergingProgress(previous.jobs, into: snapshot.jobs) {
                snapshot.jobs = latest
            }
            subjectSnapshots[id] = snapshot; snapshotEpochs[id] = epoch
            snapshotReviewIDs[id] = reviewingImportID
            if let index = subjects.firstIndex(where: { $0.id == id }), subjects[index].version <= snapshot.subject.version { subjects[index] = snapshot.subject }
            return snapshot
        }
        subjectReads[id] = (token, reviewingImportID, task)
        return try await task.value
    }
    /// Large question banks are fetched only once a Recall surface needs them.
    func questionBank(for id: UUID, force: Bool = false) async throws -> [CloudJSON] {
        guard activeSubjectID == id, loadedSubjectID == id else { throw CancellationError() }
        try await loadRecallMaterials(for: id, force: force, includeQuestions: true)
        try Task.checkCancellation()
        guard activeSubjectID == id, loadedSubjectID == id,
              questionMaterialIDs.contains(id), let bank = recallMaterials[id] else { throw CancellationError() }
        return bank
    }
    func loadRecallMaterials(for id: UUID, force: Bool = false, includeQuestions: Bool = false) async throws {
        if case .closed = state { throw CancellationError() }
        guard isForeground else { throw CancellationError() }
        guard force || recallMaterials[id] == nil || (includeQuestions && !questionMaterialIDs.contains(id)) else { return }
        if includeQuestions, let read = materialReads[id], !read.includeQuestions {
            _ = try await read.task.value
            try Task.checkCancellation()
            return try await loadRecallMaterials(for: id, includeQuestions: true)
        }
        let run = generation, token = UUID(), epoch = materialEpochs[id]
        let task: Task<[CloudJSON], Error>
        if let read = materialReads[id] { task = read.task }
        else {
            task = Task { [weak self] in
                guard let self else { throw CancellationError() }
                defer { if materialReads[id]?.id == token { materialReads[id] = nil } }
                let values = try await client.pages(CloudJSON.self, path: "/api/v1/subjects/\(id.uuidString.lowercased())/recall/materials?limit=100&includeQuestions=\(includeQuestions)")
                try Task.checkCancellation()
                guard generation == run, isForeground, materialEpochs[id] == epoch else { throw CancellationError() }
                recallMaterials[id] = values
                if includeQuestions { questionMaterialIDs.insert(id) } else { questionMaterialIDs.remove(id) }
                if activeSubjectID == id, loadedSubjectID == id {
                    var dashboard = recall.object
                    dashboard["materials"] = .array(values)
                    recall = .object(dashboard)
                }
                return values
            }
            materialReads[id] = (token, includeQuestions, task)
        }
        _ = try await task.value
        try Task.checkCancellation()
        guard generation == run, materialEpochs[id] == epoch else { throw CancellationError() }
    }
    func perform(_ key: String, reportError: (@MainActor @Sendable (String) -> Void)? = nil, operation: @escaping @MainActor @Sendable () async throws -> Void) {
        guard !busyActions.contains(key) else { return }
        busyActions.insert(key); message = nil
        Task { [weak self] in
            guard let self else { return }; let run = generation, connection = connectionGeneration
            defer { busyActions.remove(key) }
            do { try await operation(); guard generation == run, connectionGeneration == connection else { return }; try await refresh() }
            catch is CancellationError { }
            catch { if !Task.isCancelled, generation == run, connectionGeneration == connection, isForeground { if error is URLError { state = .unavailable(error.localizedDescription) }; if let reportError { reportError(error.localizedDescription) } else { message = error.localizedDescription } } }
        }
    }
    func refreshForNavigation(reuseConfirmedSnapshot: Bool = false) async {
        if case .closed = state { return }
        guard isForeground, let selected = activeSubjectID, let subject = subjects.first(where: { $0.id == selected }) else { return }
        // Draft review can reuse confirmed data while the event connection is healthy.
        // Mutations, server events and reconnects invalidate the snapshot's epoch.
        if reuseConfirmedSnapshot, ready, receivingLibraryEvents,
           let snapshot = subjectSnapshots[selected], snapshot.subject.version == subject.version,
           snapshotReviewIDs[selected] == importReview?.id,
           snapshotEpochs[selected] == subjectEpochs[selected] {
            display(snapshot)
            return
        }
        let run = generation
        do {
            let value = try await loadSubject(subject)
            try Task.checkCancellation()
            guard generation == run, activeSubjectID == selected else { return }
            display(value)
        }
        catch is CancellationError { }
        catch { if !Task.isCancelled, generation == run, isForeground, activeSubjectID == selected { state = .unavailable(error.localizedDescription) } }
    }
    private func mutationKey(_ path: String, method: String, fields: [String: CloudJSON]) throws -> String {
        let encoder = JSONEncoder(); encoder.outputFormatting = [.sortedKeys]
        return digest(Data((path + ":" + method + ":").utf8) + (try encoder.encode(CloudJSON.object(fields))))
    }
    // A one-shot optional notebook supplement belongs to the exact Finish
    // operation. A retry of that turn must use the same idempotency key.
    func tutorFinishOperationID(sessionID: UUID, fields: [String: CloudJSON]) throws -> UUID {
        let path = "/api/v1/tutor/sessions/" + sessionID.uuidString.lowercased() + "/turns"
        return try operationID(for: mutationKey(path, method: "POST", fields: fields))
    }

    func mutate(_ path: String, method: String = "POST", fields: [String: CloudJSON], streaming: Bool = false,
                jsonTimeout: TimeInterval? = nil, onProgress: ((String) -> Void)? = nil,
                submission: [String: CloudJSON]? = nil, onSaved: ((Int) -> Void)? = nil) async throws -> CloudJSON {
        let run = generation
        // Asking for a confirmed study screen changes only the response.
        // Preserve the request key if a compact receipt is retried after an update.
        let viewSuffix = "?view=session"
        let sendsView = path.contains("/tutor/sessions") || path.contains("/practice/sessions")
        let operationPath = sendsView && path.hasSuffix(viewSuffix) ?
            String(path.dropLast(viewSuffix.count)) : path
        let fingerprint = try mutationKey(operationPath, method: method, fields: fields)
        let id = try operationID(for: fingerprint)
        var body = fields; body["operationID"] = .string(id.uuidString.lowercased())
        // The assessment key is identical on a grade-only retry. Keep the
        // answer key separately until the server confirms its commit.
        var answerKey: String?
        if var submission {
            guard streaming, path.hasSuffix("/assess"), onSaved != nil else { throw KnowledgeAccountError.invalidResponse }
            let key = try mutationKey(String(path.dropLast("/assess".count)) + "/answer", method: method, fields: submission)
            submission["operationID"] = .string(try operationID(for: key).uuidString.lowercased())
            body["submission"] = .object(submission)
            answerKey = key
        }
        let response: CloudJSON
        do {
            if streaming {
                var confirmed: CloudJSON?
                try await client.events(path, method: method, body: .object(body)) { event, value in
                    if event == "progress", generation == run { onProgress?(value.text("phase")) }
                    if event == "saved", let key = answerKey {
                        guard generation == run else { throw CancellationError() }
                        guard value.value("version") == fields["expectedVersion"] else { throw KnowledgeAccountError.invalidResponse }
                        finishOperation(key); answerKey = nil
                        onSaved?(value.value("version").int)
                    }
                    if event == "completed" { confirmed = value }
                    if event == "failed" { throw CloudFailure(code: value.text("code"), message: value.text("message")) }
                }
                guard let confirmed else { throw CloudFailure(code: "MUTATION_UNCERTAIN", message: "The operation is still uncertain. Retry to inspect its existing result.") }; response = confirmed
            } else {
                response = try await client.json(path, method: method, body: .object(body), timeout: jsonTimeout)
            }
        }
        catch let failure as CloudFailure {
            if failure.code == "VERSION_CONFLICT" { try? await refresh() }
            if failure.code == "RESOURCE_DELETED", path == "/api/v1/subjects", generation == run, operationIDs[fingerprint] == id {
                finishOperation(fingerprint)
            }
            throw failure
        }
        guard generation == run else { throw CancellationError() }; finishOperation(fingerprint)
        if operationPath.contains("/practice/sessions"), let id = UUID(uuidString: response.text("sessionID")) {
            if practiceView?.id == id { practiceView = nil }
            if let view = response["session"], UUID(uuidString: view.text("id")) == id,
               view.value("version").int == response.value("version").int, response.value("version").int > 0 {
                practiceView = (id, view, .now.advanced(by: .seconds(6)))
            }
        }
        let sessionOnly = operationPath.hasPrefix("/api/v1/tutor/sessions/") || operationPath.hasSuffix("/tutor/sessions")
            || operationPath.contains("/materials/sessions")
            || operationPath.contains("/practice/sessions")
            || path.hasPrefix("/api/v1/recall/sessions/") && ["/answer", "/answer/edit", "/assess", "/explain", "/unknown", "/finish"].contains { path.hasSuffix($0) }
        if !sessionOnly, !path.hasPrefix("/api/v1/ai/"), path != "/api/v1/preferences" {
            let components = path.split(separator: "/")
            let subjectID = components.count > 3 && components[2] == "subjects" ? UUID(uuidString: String(components[3])) : activeSubjectID
            invalidateSubjectSnapshots(subjectID)
        }
        return response
    }
    // A lost response can hide a completed lesson. Check the original
    // operation once, without resending the turn
    // or treating an unrelated change on another device as confirmation.
    func confirmsTutorFinish(sessionID: UUID, version: Int, fields: [String: CloudJSON]) async -> Bool {
        let run = generation
        let path = "/api/v1/tutor/sessions/" + sessionID.uuidString.lowercased() + "/turns"
        guard fields["action"] == .string("finish"), fields["expectedVersion"] == .number(version),
              let fingerprint = try? mutationKey(path, method: "POST", fields: fields),
              let id = operationIDs[fingerprint], isForeground, ready,
              let status = try? await client.json("/api/v1/operations/" + id.uuidString.lowercased(), timeout: 4),
              !Task.isCancelled, generation == run, operationIDs[fingerprint] == id,
              status.text("status") == "completed", let receipt = status["response"],
              UUID(uuidString: receipt.text("sessionID")) == sessionID,
              receipt["version"] == .number(version + 1) else { return false }
        finishOperation(fingerprint)
        return true
    }

    func saveTutorVoice(_ options: TutorVoiceOptions) async throws {
        var values = preferences.value("values").object
        values["tutorVoice"] = options.json
        try await savePreferences(values, expectedVersion: preferences.value("version"))
    }

    func savePreferences(_ values: [String: CloudJSON], expectedVersion version: CloudJSON) async throws {
        let receipt = try await mutate("/api/v1/preferences", method: "PUT",
                                       fields: ["expectedVersion": version, "values": .object(values)])
        guard receipt.value("version").int == version.int + 1 else { throw KnowledgeAccountError.invalidResponse }
        if preferences.value("version").int <= version.int {
            preferences = .object(["version": receipt.value("version"), "values": .object(values)])
        }
    }

    func createSubject(_ name: String, course: String? = nil) async throws {
        var fields: [String: CloudJSON] = ["name": .string(name)]
        if let course { fields["course"] = .string(course) }
        let result = try await mutate("/api/v1/subjects", fields: fields)
        // A read started before creation cannot confirm the new selection.
        refreshGeneration = UUID()
        bootstrapRead = nil
        activeSubjectID = UUID(uuidString: result.value("subject").text("id"))
        clearSubject()
    }
    func controlJob(_ id: String, action: String, expectedSelection: CloudJSON, retryCancelledImport: Bool = false) async throws {
        guard UUID(uuidString: id) != nil, ["pause", "resume", "retry", "cancel"].contains(action) else { throw KnowledgeAccountError.invalidResponse }
        let path = "/api/v1/jobs/" + id
        for attempt in 0..<2 {
            let current = try await client.json(path), status = current.text("status")
            guard current.text("id").lowercased() == id.lowercased(), current.value("version").int > 0 else { throw KnowledgeAccountError.invalidResponse }
            // Re-read status before acting on a row that may have received background checkpoints.
            // Retrying an already queued/running job must not restart its work or change funding.
            if status == "completed" { return }
            if status == "cancelled", !(retryCancelledImport && action == "retry" && canRetryCancelledImport(current)) { return }
            if action == "pause", !["queued", "running"].contains(status) { return }
            if ["resume", "retry"].contains(action), ["queued", "running"].contains(status) { return }
            if ["resume", "retry"].contains(action), current.value("selection") != expectedSelection {
                try? await refresh()
                throw CloudFailure(code: "VERSION_CONFLICT", message: "This operation’s model or funding changed. Review its settings before resuming.")
            }
            do {
                _ = try await mutate(path + "/control", fields: ["expectedVersion": current.value("version"), "action": .string(action)])
                return
            } catch let failure as CloudFailure where failure.code == "VERSION_CONFLICT" && attempt == 0 { continue }
        }
    }
    func loadModels(selection: CloudSelection) async throws {
        let request = UUID()
        modelRequest = request
        models = []
        let items = try await client.json("/api/v1/ai/models", method: "POST", body: selection.json).value("items").array
        guard modelRequest == request, !Task.isCancelled else { throw CancellationError() }
        models = items
    }
    func sourceBytes(_ sourceID: String, page: Int? = nil) async throws -> (data: Data, title: String, ext: String) {
        let run = generation
        guard let id = UUID(uuidString: sourceID), let subjectID = activeSubjectID else { throw KnowledgeAccountError.invalidResponse }
        let source = try await client.json("/api/v1/sources/" + sourceID)
        try Task.checkCancellation()
        guard generation == run, activeSubjectID == subjectID, isForeground else { throw CancellationError() }
        guard UUID(uuidString: source.cloudID) == id, UUID(uuidString: source.text("subjectID")) == subjectID else {
            throw KnowledgeAccountError.invalidResponse
        }
        let photos = source.value("photos").array
        let path = "/api/v1/sources/" + sourceID + "/download"
        let ext: String
        if let page {
            guard photos.indices.contains(page - 1) else { throw KnowledgeAccountError.invalidResponse }
            ext = switch photos[page - 1].text("mediaType") {
            case "image/png": "png"
            case "image/jpeg": "jpg"
            case "image/heic": "heic"
            default: throw KnowledgeAccountError.invalidResponse
            }
        } else {
            ext = source.text("kind") == "pdf" ? "pdf" : source.text("kind") == "markdown" ? "md" : "txt"
        }
        let bytes = try await client.data(path + (page.map { "?page=\($0)" } ?? ""))
        try Task.checkCancellation()
        guard generation == run, activeSubjectID == subjectID, isForeground else { throw CancellationError() }
        return (bytes, source.text("title"), ext)
    }

    func downloadSource(_ sourceID: String, page: Int?) async throws -> SourcePreviewFile {
        let run = generation, subjectID = activeSubjectID
        let source = try await sourceBytes(sourceID, page: page)
        let file = try await SourcePreviewFile.make(source.data, title: source.title, page: page, ext: source.ext, in: folder)
        try Task.checkCancellation()
        guard generation == run, activeSubjectID == subjectID, isForeground else { throw CancellationError() }
        return file
    }
    func upload(data: Data, title: String, kind: String, selection: CloudSelection, prepareObjectives: Bool,
                photos: [CloudJSON], readingPages: PDFReadingPages? = nil) async throws -> UUID {
        let run = generation
        guard let subject = activeSubject else { throw CloudFailure(code: "SUBJECT_UNAVAILABLE", message: "Choose a subject before importing.") }
        guard !data.isEmpty, data.count <= 25 * 1024 * 1024 else { throw CloudFailure(code: "SOURCE_TOO_LARGE", message: "Choose a nonempty file of at most 25 MiB.") }
        guard title.utf16.count <= 240 else { throw CloudFailure(code: "TITLE_TOO_LONG", message: "Choose a title of at most 240 characters.") }
        let path = "/api/v1/subjects/" + subject.id.uuidString.lowercased() + "/imports/upload"
        var fields: [String: CloudJSON] = ["title": .string(title), "kind": .string(kind), "selection": selection.json,
                                          "objectiveSelection": prepareObjectives ? selection.forTutor.json : .null]
        fields["readingPages"] = readingPages?.json
        if !photos.isEmpty {
            guard supportsPhotoImport else {
                throw CloudFailure(code: "SERVER_UPDATE_REQUIRED", message: "Update the Knowledge server to import photos.")
            }
            fields["photos"] = .array(photos)
        }
        var identity = fields
        identity["digest"] = .string(await CloudSourceReader.digest(data))
        try Task.checkCancellation()
        guard generation == run, activeSubjectID == subject.id else { throw CancellationError() }
        let fingerprint = try mutationKey(path, method: "POST", fields: identity)
        let operationID = try operationID(for: fingerprint)
        fields["operationID"] = .string(operationID.uuidString.lowercased())
        guard try JSONEncoder().encode(fields).base64EncodedData().count <= 6144 else {
            finishOperation(fingerprint)
            throw CloudFailure(code: "PHOTO_NAMES_TOO_LONG", message: "Shorten the file names or select fewer files.")
        }
        // Keep the command ID across lost responses and app restarts. A retry must
        // recover the same source, draft and job even if preparation already finished.
        let receipt: CloudJSON
        do {
            let bytes = try await client.data(path, method: "POST", bytes: data, importMetadata: .object(fields))
            receipt = try await CloudCoding.decode(CloudJSON.self, data: bytes)
        } catch let failure as CloudFailure where failure.code == "RESOURCE_DELETED" {
            if generation == run, operationIDs[fingerprint] == operationID { finishOperation(fingerprint) }
            throw failure
        }
        guard generation == run else { throw CancellationError() }
        guard let id = UUID(uuidString: receipt.text("importID")), UUID(uuidString: receipt.text("jobID")) != nil,
              UUID(uuidString: receipt.text("sourceID")) != nil else { throw KnowledgeAccountError.invalidResponse }
        if operationIDs[fingerprint] == operationID { finishOperation(fingerprint) }
        invalidateSubjectSnapshots(subject.id, includeMaterials: false)
        scheduleRefresh()
        guard activeSubjectID == subject.id else { throw CancellationError() }
        return id
    }
    func hideStudySuggestion(_ key: String) {
        laterToday = laterToday.filter { Calendar.current.isDateInToday($0.value) }
        laterToday[key] = Date()
        UserDefaults.standard.set(laterToday, forKey: laterKey)
    }

    func practiceRecoveryURL(_ sessionID: UUID) -> URL {
        operationFile.deletingLastPathComponent().appendingPathComponent("practice-\(sessionID.uuidString).json")
    }

    // A one-use handoff between a command and its destination. A later
    // visit, another account or an older server always uses a fresh GET.
    func takePracticeView(_ id: UUID) -> CloudJSON? {
        guard let pending = practiceView, pending.id == id else { return nil }
        practiceView = nil
        guard ready, pending.expires > .now else { return nil }
        return pending.view
    }

    func studyChanged() {
        studyActivityEpoch &+= 1
    }

    func selection(for role: String) -> CloudSelection {
        let values = preferences.value("values")
        if let data = try? JSONEncoder().encode(values.value(role + "Selection")),
           var configured = try? JSONDecoder().decode(CloudSelection.self, from: data) {
            if role == "import", values.value("useDefaultModels").flag {
                configured.model = CloudSelection.defaultImportModel
                configured.reasoning = "automatic"
            }
            return configured
        }
        var value = CloudSelection()
        if let data = try? JSONEncoder().encode(values.value("aiSelection")), let saved = try? JSONDecoder().decode(CloudSelection.self, from: data) { value = saved }
        if role == "import" {
            return CloudSelection(funding: value.funding, connectionID: value.connectionID, model: CloudSelection.defaultImportModel)
        }
        if role == "assessment" && value.model == "gpt-6-luna" { value.model = "gpt-6.1-terra" }
        if ["preparation", "assessment"].contains(role) { value.reasoning = "medium" }
        return value
    }
    private func digest(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
    private func operationID(for fingerprint: String) throws -> UUID {
        let id = operationIDs[fingerprint] ?? UUID(); operationIDs[fingerprint] = id
        try JSONEncoder().encode(operationIDs).write(to: operationFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        return id
    }
    private func finishOperation(_ fingerprint: String) {
        operationIDs[fingerprint] = nil
        do {
            try JSONEncoder().encode(operationIDs).write(to: operationFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            message = "Knowledge couldn’t clear its local retry record. Check available storage before repeating this request."
        }
    }
}
