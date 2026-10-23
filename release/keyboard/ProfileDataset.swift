import Foundation

struct GeneratedProfile {
    let fullJapaneseName: String
    let postalCode: String
    let townAddress: String
    var completeAddress: String { "〒" + postalCode + " " + townAddress }
}

struct ProfileDataset {
    private struct AddressIndex: Decodable {
        struct Item: Decodable {
            let path: String
            let prefecture: String
        }
        let files: [Item]
    }

    private struct AddressFile: Decodable {
        let prefecture: String
        let rows: [[String]]
    }

    private enum DatasetFailure: Error { case invalid }
    private let directory: URL
    private let families: [String]
    private let givenGroups: [[String]]
    private let files: [AddressIndex.Item]

    init(directory: URL) throws {
        self.directory = directory
        let decoder = JSONDecoder()
        let names = try decoder.decode([String: [[String]]].self,
                                       from: Data(contentsOf: directory.appendingPathComponent("names.json")))
        families = names["family", default: []].compactMap { $0.first }.filter { !$0.isEmpty }
        givenGroups = ["male", "female", "neutral"].map { group in
            names[group, default: []].compactMap { $0.first }.filter { !$0.isEmpty }
        }.filter { !$0.isEmpty }
        files = try decoder.decode(AddressIndex.self,
                                   from: Data(contentsOf: directory.appendingPathComponent("index.json"))).files
        guard !families.isEmpty, !givenGroups.isEmpty, !files.isEmpty,
              files.allSatisfy({ $0.path.range(of: "^data/addresses-[0-9]{2}\\.json$", options: .regularExpression) != nil
                  && !$0.prefecture.isEmpty }) else { throw DatasetFailure.invalid }
    }

    private func addressFile(at index: Int) throws -> AddressFile {
        guard files.indices.contains(index) else { throw DatasetFailure.invalid }
        let file = try JSONDecoder().decode(AddressFile.self,
                                            from: Data(contentsOf: directory.appendingPathComponent(files[index].path)))
        guard file.prefecture == files[index].prefecture, !file.rows.isEmpty else { throw DatasetFailure.invalid }
        return file
    }

    private func profile(row: [String], prefecture: String, name: String) throws -> GeneratedProfile {
        guard row.count == 3, row[0].utf8.count == 7, row[0].utf8.allSatisfy({ (48...57).contains($0) }),
              !row[1].isEmpty, !row[2].isEmpty else { throw DatasetFailure.invalid }
        let postalCode = String(row[0].prefix(3)) + "-" + String(row[0].suffix(4))
        return GeneratedProfile(fullJapaneseName: name, postalCode: postalCode,
                                townAddress: prefecture + row[1] + row[2])
    }

    func generate(prefectureIndex: Int? = nil, rowIndex: Int? = nil) throws -> GeneratedProfile {
        let file = try addressFile(at: prefectureIndex ?? Int.random(in: files.indices))
        let chosenRow = rowIndex ?? Int.random(in: file.rows.indices)
        guard file.rows.indices.contains(chosenRow), let family = families.randomElement(),
              let group = givenGroups.randomElement(), let given = group.randomElement() else { throw DatasetFailure.invalid }
        return try profile(row: file.rows[chosenRow], prefecture: file.prefecture, name: family + " " + given)
    }

    func containsName(_ value: String) -> Bool {
        let parts = value.split(separator: " ", omittingEmptySubsequences: false)
        return parts.count == 2 && families.contains(String(parts[0]))
            && givenGroups.contains { $0.contains(String(parts[1])) }
    }

    func containsAddress(_ value: String) -> Bool {
        guard value.hasPrefix("〒"), let separator = value.firstIndex(of: " ") else { return false }
        let town = String(value[value.index(after: separator)...])
        guard let index = files.firstIndex(where: { town.hasPrefix($0.prefecture) }),
              let file = try? addressFile(at: index) else { return false }
        return file.rows.contains { row in
            (try? profile(row: row, prefecture: file.prefecture, name: "").completeAddress) == value
        }
    }
}
