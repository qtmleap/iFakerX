import CryptoKit
import Foundation

func runConcurrency() {
    do {
        let dir = makeDirectory()
        let store = NativePolicyStore(directory: dir)
        let base = try! store.savePolicy(.defaults, expectedRevision: nil)
        func spawn(_ args: [String]) -> (Process, Pipe) {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0])
            process.arguments = ["--child"] + args
            let pipe = Pipe()
            process.standardOutput = pipe
            try! process.run()
            return (process, pipe)
        }
        func collect(_ children: [(Process, Pipe)]) -> [String] {
            children.map { child in
                let data = child.1.fileHandleForReading.readDataToEndOfFile()
                child.0.waitUntilExit()
                return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        let saves = collect((0 ..< 6).map { spawn(["save", dir.path, base.revision, String($0)]) })
        check(saves.filter { $0 == "ok" }.count == 1 && saves.filter { $0 == "stale-settings" }.count == 5, "exactly one CAS winner across processes: \(saves)")
        let final = try! store.readSnapshot()
        check(final.revision != base.revision && originsOf(final.policy).count == 1, "single winner state")

        let sdir = makeDirectory()
        let stages = collect((0 ..< 6).map { _ in spawn(["stage", sdir.path]) })
        check(Set(stages).count == 1 && stages[0].hasPrefix("ok:"), "concurrent identical staging converges on one candidate: \(stages)")
        check(listing(sdir) == ["pending-migration.json", "settings.lock"], "no stray files after concurrency: \(listing(sdir))")
    }
}
