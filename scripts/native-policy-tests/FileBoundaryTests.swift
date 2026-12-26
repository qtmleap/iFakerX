import Foundation

/// Real filesystem failures for NativePolicySystemIO and the store on top of it, with no injected faults.
func runFileBoundaries() {
    func isRegular(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && info.st_mode & S_IFMT == S_IFREG
    }
    func link(_ url: URL, to target: URL) {
        try? FileManager.default.removeItem(at: url)
        try! FileManager.default.createSymbolicLink(at: url, withDestinationURL: target)
    }
    let io = NativePolicySystemIO()

    do {
        // rename() refuses a non-empty directory only after the temporary file was written
        let dir = makeDirectory()
        let destination = active(dir), kept = destination.appendingPathComponent("kept.txt")
        try! FileManager.default.createDirectory(at: destination, withIntermediateDirectories: false)
        try! Data("kept".utf8).write(to: kept)
        check((try? io.writeAtomically(Data("new".utf8), to: destination)) == nil, "replacing a directory must throw")
        check(listing(destination) == ["kept.txt"] && bytes(kept) == Data("kept".utf8), "directory contents intact")
        check(listing(dir) == ["settings.v1.json"], "no temporary leftovers: \(listing(dir))")
        check((try? io.read(destination)) == nil, "a directory is not readable as a document")
        let store = NativePolicyStore(directory: dir)
        check(outcome { try store.readSnapshot() } == "native-unavailable", "directory settings are unavailable, not absent")
        check(outcome { try store.savePolicy(.defaults, expectedRevision: nil) } == "native-unavailable", "directory settings block creation")
        check(bytes(kept) == Data("kept".utf8), "store left the directory alone")
        try! FileManager.default.removeItem(at: destination)
        check((try? io.writeAtomically(Data("new".utf8), to: destination)) != nil && bytes(destination) == Data("new".utf8), "next valid write succeeds")
        check(!listing(dir).contains { $0.hasPrefix(".tmp-") }, "recovery leaves no temporary files")
    }

    for dangling in [false, true] {
        for name in ["settings.v1.json", "pending-migration.json", "settings.lock"] {
            let label = name + (dangling ? " dangling link" : " link")
            let dir = makeDirectory(), outside = makeDirectory().appendingPathComponent("target")
            let store = NativePolicyStore(directory: dir)
            // a valid document behind the link proves that the link itself is refused, not its contents
            if name == "pending-migration.json" { _ = try! store.stageImport(legacyPolicy, sourceProfile: "default") }
            else { _ = try! store.savePolicy(.defaults, expectedRevision: nil) }
            let file = dir.appendingPathComponent(name), original = bytes(file)!
            if !dangling { try! original.write(to: outside) }
            link(file, to: outside)
            let read = outcome { () -> Void in
                if name == "pending-migration.json" { _ = try store.readPending() } else { _ = try store.readSnapshot() }
            }
            check(read == "native-unavailable", "\(label) read: \(read)")
            let write = outcome { () -> Void in
                if name == "pending-migration.json" { _ = try store.stageImport(legacyPolicy, sourceProfile: "default") }
                else { _ = try store.savePolicy(.defaults, expectedRevision: nil) }
            }
            check(write == "native-unavailable", "\(label) write: \(write)")
            check(bytes(outside) == (dangling ? nil : original), "\(label) target untouched")
            check(!listing(dir).contains { $0.hasPrefix(".tmp-") }, "\(label) leaves no temporary files")
            try! FileManager.default.removeItem(at: file)
            try! original.write(to: file)
            check(outcome { () -> Void in
                if name == "pending-migration.json" { _ = try store.readPending() } else { _ = try store.readSnapshot() }
            } == "ok", "\(label) usable again once the real file is back")
        }
    }

    do {
        // an atomic write replaces the link itself and never writes through it
        let dir = makeDirectory(), outside = makeDirectory().appendingPathComponent("target")
        try! Data("outside".utf8).write(to: outside)
        link(active(dir), to: outside)
        check((try? io.writeAtomically(Data("new".utf8), to: active(dir))) != nil, "replace link")
        check(isRegular(active(dir)) && bytes(active(dir)) == Data("new".utf8), "link became a regular file")
        check(bytes(outside) == Data("outside".utf8), "link target not written")
    }
}
