// Native policy test entry point. Compile with every release/host/Policy source (see HOST_SOURCE_TARGETS in
// scripts/release/host-sources.mjs) plus this directory's Support.swift, the *Tests.swift files and this main.swift:
//   xcrun swiftc <Policy sources> Support.swift *Tests.swift main.swift -o native-policy-tests
//   ./native-policy-tests tests/fixtures/native-policy-vectors.json
// The binary re-executes itself with `--child` for real multi-process lock/CAS checks.
import Foundation

// MARK: - Child process modes (run before anything else)

func childOutcome(_ body: () throws -> some Any) -> String {
    do { _ = try body(); return "ok" } catch let error as NativePolicyError { return error.code } catch { return "other" }
}

if CommandLine.arguments.count > 1 && CommandLine.arguments[1] == "--child" {
    let args = Array(CommandLine.arguments.dropFirst(2))
    let store = NativePolicyStore(directory: URL(fileURLWithPath: args[1], isDirectory: true))
    var result = "usage"
    for _ in 0 ..< 1000 {
        switch args[0] {
            case "save":
                let json = "{\"version\":3,\"scopeConfirmed\":true,\"excludedOrigins\":[\"https://child\(args[3]).example.org\"],\"siteOverrides\":[]}"
                let policy = try! JSONDecoder().decode(NativePolicy.self, from: Data(json.utf8))
                result = childOutcome { try store.savePolicy(policy, expectedRevision: args[2]) }
            case "stage":
                let json = "{\"version\":3,\"scopeConfirmed\":true,\"excludedOrigins\":[\"https://legacy.example.org\"],\"siteOverrides\":[]}"
                let policy = try! JSONDecoder().decode(NativePolicy.self, from: Data(json.utf8))
                do {
                    let candidate = try store.stageImport(policy, sourceProfile: "default")
                    result = "ok:" + candidate.candidateId + ":" + candidate.hash
                } catch let error as NativePolicyError { result = error.code } catch { result = "other" }
            default: break
        }
        if result != "native-busy" { break }
        usleep(5000)
    }
    print(result)
    exit(0)
}

runPolicyVectors()
runStore()
runStaging()
runAdoption()
runHostFirstUpgrade()
runFaultInjection()
runFileBoundaries()
runConcurrency()
runBridge()
runReadOnlyAndInitialization()
runDefaultBehavior()

for dir in tempDirectories { chmod(dir.path, 0o755); try? FileManager.default.removeItem(at: dir) }
if failures > 0 {
    FileHandle.standardError.write(Data("\(failures) of \(checks) native policy checks failed\n".utf8))
    exit(1)
}

print("Native policy tests passed (\(checks) checks)")
