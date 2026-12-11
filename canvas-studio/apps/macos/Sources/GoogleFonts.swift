// /api/fonts/google of the app, as packages/server/src/fonts.ts does it on the
// server: one face (family, weight, slant) from Google Fonts as a whole TTF,
// kept on disk — the second time it is there without a network. The same
// answers: 200 font/ttf, 404 JSON (Google has no such face), 400 (a bad name),
// 502 (no network, Google down). Unlike the site, the Mac itself goes to Google.

import CryptoKit
import Foundation

final class GoogleFonts {
  struct Face {
    let family: String
    let weight: Int
    let italic: Bool
  }

  enum Result {
    case font(Data)
    case missing
    case failed
  }

  private static let cssURL = "https://fonts.googleapis.com/css2"
  private static let maxBytes = 20 * 1024 * 1024
  private let dir: URL
  /// A family Google does not have is asked again only after a day.
  private var missing: [String: Date] = [:]
  private let lock = NSLock()
  private let session: URLSession

  init() {
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    dir = support.appendingPathComponent(Bundle.main.bundleIdentifier ?? "online.simmetrika.app", isDirectory: true).appendingPathComponent("fonts", isDirectory: true)
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 15
    config.timeoutIntervalForResource = 60
    // Without a browser's User-Agent Google answers with whole TTF files (not split by alphabets).
    config.httpAdditionalHeaders = ["User-Agent": "Simmetrika"]
    session = URLSession(configuration: config)
  }

  /// The face request of the page, as parseFaceRequest checks it.
  static func parse(_ query: [URLQueryItem]) -> Face? {
    func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
    let family = (value("family") ?? "").trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    let weight = Int(value("weight") ?? "400") ?? -1
    guard family.range(of: "^[\\p{L}\\p{N} .'&+-]{1,80}$", options: .regularExpression) != nil, (100...900).contains(weight), weight % 100 == 0 else { return nil }
    return Face(family: family, weight: weight, italic: value("italic") == "1")
  }

  func face(_ face: Face, done: @escaping (Result) -> Void) {
    let key = "\(face.family)\u{0}\(face.weight)\u{0}\(face.italic ? 1 : 0)"
    let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined().prefix(32)
    let file = dir.appendingPathComponent("\(name).ttf")
    if let cached = try? Data(contentsOf: file) { return done(.font(cached)) }
    lock.lock()
    let until = missing[key]
    lock.unlock()
    if let until, until > Date() { return done(.missing) }
    let markMissing = {
      self.lock.lock()
      self.missing[key] = Date().addingTimeInterval(24 * 3600)
      self.lock.unlock()
      done(.missing)
    }
    let family = face.family.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: " -._~")))!.replacingOccurrences(of: " ", with: "+")
    guard let url = URL(string: "\(Self.cssURL)?family=\(family):ital,wght@\(face.italic ? 1 : 0),\(face.weight)") else { return done(.failed) }
    session.dataTask(with: url) { data, response, error in
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 400 || status == 404 { return markMissing() }
      guard error == nil, status == 200, let data, let css = String(data: data, encoding: .utf8) else { return done(.failed) }
      guard let match = css.range(of: "https://fonts\\.gstatic\\.com/[^)\\s]+\\.ttf", options: .regularExpression), let src = URL(string: String(css[match])) else { return markMissing() }
      self.session.dataTask(with: src) { bytes, response, error in
        guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let bytes, bytes.count >= 12, bytes.count <= Self.maxBytes else { return done(.failed) }
        try? FileManager.default.createDirectory(at: self.dir, withIntermediateDirectories: true)
        try? bytes.write(to: file, options: .atomic)
        done(.font(bytes))
      }.resume()
    }.resume()
  }
}
