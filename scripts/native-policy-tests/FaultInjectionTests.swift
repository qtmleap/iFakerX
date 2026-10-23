import Foundation
import CryptoKit

func runFaultInjection() {
    do {
        // lock held for whole transactions
        let dir = makeDirectory()
        let io = FaultIO()
        io.lockProbe = lockFile(dir)
        let store = NativePolicyStore(directory: dir, io: io)
        try! Data().write(to: lockFile(dir))
        let candidate = try! store.stageImport(legacyPolicy, sourceProfile: "default")
        let saved = try! store.savePolicy(.defaults, expectedRevision: nil)
        _ = try? store.readSnapshot()
        _ = try? store.readPending()
        _ = try? store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: "default", expectedRevision: saved.revision)
        check(outcome { try store.stageImport(legacyPolicy, sourceProfile: "default") } == "native-already-active", "active adoption rejects further staging")
        check(outcome { try store.adoptPending(candidateId: candidate.candidateId, hash: candidate.hash, sourceProfile: "default", expectedRevision: nil) } != "ok", "second adoption blocked")
        _ = try? store.discardPending(candidateId: candidate.candidateId)
        _ = try? store.resetPolicy()
        check(io.lockViolations == 0 && io.log.count > 10, "settings.lock held (flock) across every IO call incl. readback/cleanup; violations=\(io.lockViolations) calls=\(io.log.count)")
        let afterStage = io.log.firstIndex(of: "write:settings.v1.json")
        check(afterStage != nil, "active written through IO boundary")
    }

    do {
        // busy lock is nonblocking and fixed code, for all operations
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let staged = try! store.stageImport(legacyPolicy, sourceProfile: "default")
        let base = try! store.savePolicy(.defaults, expectedRevision: nil)
        let activeBefore = bytes(active(dir)), pendingBefore = bytes(pending(dir))
        let fd = open(lockFile(dir).path, O_CREAT | O_RDWR, 0o600)
        check(fd >= 0 && flock(fd, LOCK_EX | LOCK_NB) == 0, "test acquires lock")
        let bridge = NativePolicyBridge(store: store)
        let started = Date()
        var results: [String] = []
        results.append(outcome { try store.readSnapshot() })
        results.append(outcome { try store.readPending() })
        results.append(outcome { try store.savePolicy(.defaults, expectedRevision: base.revision) })
        results.append(outcome { try store.stageImport(legacyPolicy, sourceProfile: "default") })
        results.append(outcome { try store.adoptPending(candidateId: staged.candidateId, hash: staged.hash, sourceProfile: "default", expectedRevision: base.revision) })
        results.append(outcome { try store.discardPending(candidateId: staged.candidateId) })
        results.append(outcome { try store.resetPolicy() })
        check(results.allSatisfy { $0 == "native-busy" }, "every operation native-busy under held lock: \(results)")
        let get = bridge.response(to: ["protocol": 1, "requestId": UUID().uuidString, "operation": "get-settings"], sourceProfile: nil)
        check(get["error"] as? String == "native-busy", "bridge busy: \(get)")
        check(Date().timeIntervalSince(started) < 3, "busy path must not block")
        check(bytes(active(dir)) == activeBefore && bytes(pending(dir)) == pendingBefore, "busy changes nothing")
        flock(fd, LOCK_UN); close(fd)
        check(outcome { try store.readSnapshot() } == "ok", "usable after lock release")
    }

    do {
        // write failures keep old state and release lock
        let dir = makeDirectory()
        let io = FaultIO()
        let store = NativePolicyStore(directory: dir, io: io)
        let base = try! store.savePolicy(pol(excluded: ["https://a.example.org"]), expectedRevision: nil)
        let before = bytes(active(dir))
        io.failWrite = { $0.lastPathComponent == "settings.v1.json" }
        check(outcome { try store.savePolicy(.defaults, expectedRevision: base.revision) } == "native-unavailable", "write failure code")
        io.failWrite = nil
        check(bytes(active(dir)) == before && listing(dir) == ["settings.initialized.v1", "settings.lock", "settings.v1.json"], "failed write leaves old state, no temps")
        io.failRead = { $0.lastPathComponent == "settings.v1.json" }
        check(outcome { try store.readSnapshot() } == "native-unavailable", "read failure is unavailable not absent")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: nil) } == "native-unavailable", "read failure blocks nil-CAS creation")
        io.failRead = nil
        check(outcome { try store.savePolicy(.defaults, expectedRevision: base.revision) } == "ok", "lock released after faults")

        // failed readback is not success
        let cur = try! store.readSnapshot()
        io.garbageAfterWrite = { $0.lastPathComponent == "settings.v1.json" }
        let readback = outcome { try store.savePolicy(pol(excluded: ["https://b.example.org"]), expectedRevision: cur.revision) }
        check(["native-unavailable", "native-invalid-settings"].contains(readback), "readback failure must throw, got \(readback)")
        io.garbageAfterWrite = nil
        io.garbageNext = nil

        // stage write failure
        let sdir = makeDirectory()
        let sio = FaultIO()
        let sstore = NativePolicyStore(directory: sdir, io: sio)
        sio.failWrite = { $0.lastPathComponent == "pending-migration.json" }
        check(outcome { try sstore.stageImport(legacyPolicy, sourceProfile: "default") } == "native-unavailable", "stage write failure")
        sio.failWrite = nil
        check(bytes(pending(sdir)) == nil && (try? sstore.readPending()) == nil, "no partial pending")
        sio.garbageAfterWrite = { $0.lastPathComponent == "pending-migration.json" }
        check(["native-unavailable", "native-invalid-settings"].contains(outcome { try sstore.stageImport(legacyPolicy, sourceProfile: "default") }), "stage readback failure throws")
        sio.garbageAfterWrite = nil; sio.garbageNext = nil

        // adopt: receipt/readback ordering and cleanup failure
        let adir = makeDirectory()
        let aio = FaultIO()
        let astore = NativePolicyStore(directory: adir, io: aio)
        let cand = try! astore.stageImport(legacyPolicy, sourceProfile: "default")
        aio.log = []
        aio.garbageAfterWrite = { $0.lastPathComponent == "settings.v1.json" }
        check(outcome { try astore.adoptPending(candidateId: cand.candidateId, hash: cand.hash, sourceProfile: "default", expectedRevision: nil) } != "ok", "adopt readback failure throws")
        check(!aio.log.contains("remove:pending-migration.json") && bytes(pending(adir)) != nil, "pending kept when adoption readback fails")
        aio.garbageAfterWrite = nil; aio.garbageNext = nil

        let cdir = makeDirectory()
        let cio = FaultIO()
        let cstore = NativePolicyStore(directory: cdir, io: cio)
        let cc = try! cstore.stageImport(legacyPolicy, sourceProfile: "default")
        cio.log = []
        cio.failRemove = { $0.lastPathComponent == "pending-migration.json" }
        let cleanup = outcome { try cstore.adoptPending(candidateId: cc.candidateId, hash: cc.hash, sourceProfile: "default", expectedRevision: nil) }
        let writeIndex = cio.log.firstIndex(of: "write:settings.v1.json"), removeIndex = cio.log.firstIndex(of: "remove:pending-migration.json")
        check(writeIndex != nil && removeIndex != nil && writeIndex! < removeIndex!, "receipt persisted before pending deletion: \(cio.log)")
        let adoptedSnapshot = try? cstore.readSnapshot()
        check(adoptedSnapshot != nil && (jsonObject(adoptedSnapshot!)["migrationReceipt"] as? [String: Any])?["kind"] as? String == "imported", "cleanup failure keeps committed adoption (outcome \(cleanup))")
        check(bytes(pending(cdir)) != nil, "pending remains after cleanup failure")
        cio.failRemove = nil
        let activeAfter = bytes(active(cdir))
        check(outcome { try cstore.adoptPending(candidateId: cc.candidateId, hash: cc.hash, sourceProfile: "default", expectedRevision: adoptedSnapshot?.revision) } != "ok", "leftover pending must not be re-imported")
        check(bytes(active(cdir)) == activeAfter, "active adoption stays authoritative")
        check(outcome { try cstore.discardPending(candidateId: cc.candidateId) } == "ok" && bytes(pending(cdir)) == nil, "leftover can be discarded")
    }
}
