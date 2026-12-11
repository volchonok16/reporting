// Updates of the app from Simmetrika's server (tools/build-macos.mjs --dmg writes
// them, deploy.sh puts them there): <server>/downloads/macos/latest.json names the
// newest build — its number, archive, size, SHA-256 and an Ed25519 signature by
// the key whose public half this app carries (SimmetrikaUpdateKey of Info.plist).
// A bigger number: the person is asked; then the archive is downloaded, checked
// (size, hash, signature, the app inside — the same bundle, that very build), put
// in this app's place, and the app starts again. Anything wrong — nothing is
// replaced. An archive the app downloads itself is not quarantined: no Gatekeeper
// question after the first installation. Asked at launch and every 6 hours;
// «Проверить обновления…» at any time. No server — no updates.

import Cocoa
import CryptoKit

final class Updater {
  struct Feed: Decodable {
    let version: String
    let build: Int
    let commit: String?
    let date: String?
    let url: String
    let size: Int
    let sha256: String
    let signature: String
    let minimumSystemVersion: String?
    let server: String?
    let notes: String?
  }

  /// What is signed of an update (build-macos.mjs manifest — the same lines in the same order).
  static func manifest(_ f: Feed) -> Data {
    Data(["simmetrika-update-1", String(f.build), f.version, f.url, String(f.size), f.sha256, f.minimumSystemVersion ?? "", f.server ?? "", f.notes ?? ""].joined(separator: "\n").utf8)
  }

  /// The server this app was built for ("" — none): an update must be for the same one.
  static var builtServer: String { Bundle.main.object(forInfoDictionaryKey: "SimmetrikaServer") as? String ?? "" }

  enum Failure: Error {
    case noServer, unreachable, badFeed, download, size, hash, signature, archive, wrongApp, place(String)

    var text: String {
      switch self {
      case .noServer: return "Обновления приходят с сервера Симметрики, а приложение к нему не подключено."
      case .unreachable: return "Сервер обновлений не отвечает. Проверьте интернет и попробуйте позже."
      case .badFeed: return "Сервер прислал непонятное описание обновления."
      case .download: return "Обновление не скачалось. Попробуйте позже."
      case .size, .hash: return "Обновление скачалось с ошибкой (не тот размер или содержимое). Попробуйте ещё раз."
      case .signature: return "Подпись обновления не совпала — его не стали ставить. Это может быть подделка: напишите разработчикам."
      case .archive, .wrongApp: return "В архиве обновления не то приложение — его не стали ставить."
      case .place(let why): return why
      }
    }
  }

  static let shared = Updater()
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 30
    config.timeoutIntervalForResource = 30 * 60
    return URLSession(configuration: config)
  }()
  private var timer: Timer?
  private var busy = false
  /// Asked once per build per launch: «Позже» is not asked again until the next launch.
  private var declined: Int?

  static var build: Int { Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0 }
  static var version: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?" }

  /// The line of «О программе»: «сборка 123 · 4 ноября 2026 · 93d7c13».
  static var buildLine: String {
    var parts = ["сборка \(build)"]
    if let built = Bundle.main.object(forInfoDictionaryKey: "SimmetrikaBuilt") as? String, let date = ISO8601DateFormatter.full.date(from: built) {
      let f = DateFormatter()
      f.locale = Locale(identifier: "ru_RU")
      f.dateFormat = "d MMMM yyyy"
      parts.append(f.string(from: date))
    }
    if let commit = Bundle.main.object(forInfoDictionaryKey: "SimmetrikaCommit") as? String { parts.append(commit) }
    return parts.joined(separator: " · ")
  }

  private var server: ServerLink? { (NSApp.delegate as? AppDelegate)?.files.server }

  private func feedURL() -> URL? { server.map { $0.base.appendingPathComponent("downloads/macos/latest.json") } }

  /// At launch (a little after) and every 6 hours; quietly when there is nothing.
  func start() {
    guard server != nil, !Drive.enabled else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { self.check(asked: false) }
    timer = Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { _ in self.check(asked: false) }
  }

  /// The newest build, if it is newer than this one and fits this macOS.
  func newer(_ done: @escaping (Result<Feed?, Failure>) -> Void) {
    guard let url = feedURL() else { return done(.failure(.noServer)) }
    var request = URLRequest(url: url)
    request.cachePolicy = .reloadIgnoringLocalCacheData
    session.dataTask(with: request) { data, response, error in
      DispatchQueue.main.async {
        guard error == nil, let http = response as? HTTPURLResponse else { return done(.failure(.unreachable)) }
        // No update published yet: nothing to say.
        if http.statusCode == 404 { return done(.success(nil)) }
        guard http.statusCode == 200, let data, let feed = try? JSONDecoder().decode(Feed.self, from: data) else { return done(.failure(.badFeed)) }
        // The description is ours or nothing: not a word of it is shown, nothing downloaded, unless signed by our key.
        guard Self.signed(Self.manifest(feed), feed.signature) else { return done(.failure(.signature)) }
        // A build for another server (or for none) would cut this app off from its own.
        guard (feed.server ?? "") == Self.builtServer else { return done(.success(nil)) }
        if let min = feed.minimumSystemVersion, !Self.fits(min) { return done(.success(nil)) }
        done(.success(feed.build > Self.build ? feed : nil))
      }
    }.resume()
  }

  private static func fits(_ minimum: String) -> Bool {
    let p = minimum.split(separator: ".").compactMap { Int($0) }
    return ProcessInfo.processInfo.isOperatingSystemAtLeast(OperatingSystemVersion(majorVersion: p.first ?? 0, minorVersion: p.count > 1 ? p[1] : 0, patchVersion: p.count > 2 ? p[2] : 0))
  }

  /// `asked`: «Проверить обновления…» — then «нет обновлений» and errors are said too.
  func check(asked: Bool) {
    guard !busy else { return }
    newer { result in
      switch result {
      case .failure(let failure):
        if asked { Self.say("Не удалось проверить обновления", failure.text) }
      case .success(nil):
        if asked { Self.say("Обновлений нет", "У вас последняя версия: \(Self.version), \(Self.buildLine).") }
      case .success(let feed?):
        if !asked && self.declined == feed.build { return }
        self.offer(feed)
      }
    }
  }

  private func offer(_ feed: Feed) {
    let alert = NSAlert()
    alert.messageText = "Есть новая версия Симметрики"
    var info = "\(feed.version), сборка \(feed.build) — у вас \(Self.version), сборка \(Self.build)."
    if let notes = feed.notes, !notes.isEmpty { info += "\n\n\(notes)" }
    info += "\n\nПриложение перезапустится; открытые файлы сохранятся."
    alert.informativeText = info
    alert.addButton(withTitle: "Обновить и перезапустить")
    alert.addButton(withTitle: "Позже")
    let done = { (response: NSApplication.ModalResponse) in
      if response == .alertFirstButtonReturn { self.install(feed) { failure in Self.say("Обновление не установилось", failure.text) } } else { self.declined = feed.build }
    }
    if let window = NSApp.keyWindow { alert.beginSheetModal(for: window, completionHandler: done) } else { done(alert.runModal()) }
  }

  private var progress: NSPanel?

  private func showProgress(_ on: Bool) {
    if !on {
      progress?.close()
      progress = nil
      return
    }
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 320, height: 84), styleMask: [.titled], backing: .buffered, defer: false)
    panel.title = "Обновление"
    let label = NSTextField(labelWithString: "Скачиваю и проверяю новую версию…")
    label.frame = NSRect(x: 20, y: 46, width: 280, height: 18)
    let bar = NSProgressIndicator(frame: NSRect(x: 20, y: 20, width: 280, height: 16))
    bar.isIndeterminate = true
    bar.startAnimation(nil)
    panel.contentView?.addSubview(label)
    panel.contentView?.addSubview(bar)
    panel.center()
    panel.orderFrontRegardless()
    progress = panel
  }

  /// Download, check, put in place, start again. `relaunch: false` — only put in place (regress).
  func install(_ feed: Feed, relaunch: Bool = true, failed: @escaping (Failure) -> Void) {
    // The archive: on the app's own server (a feed naming another host is not followed), of a sane size.
    guard !busy, let feedURL = feedURL(), let url = URL(string: feed.url, relativeTo: feedURL)?.absoluteURL,
          url.host == feedURL.host, url.scheme == feedURL.scheme, feed.size > 0, feed.size <= 512_000_000 else { return failed(.badFeed) }
    busy = true
    showProgress(true)
    let fail = { (f: Failure) in
      DispatchQueue.main.async {
        self.busy = false
        self.showProgress(false)
        failed(f)
      }
    }
    session.dataTask(with: url) { data, response, error in
      guard error == nil, (response as? HTTPURLResponse)?.statusCode == 200, let data else { return fail(.download) }
      guard data.count == feed.size else { return fail(.size) }
      // The hash is part of the signed description: the archive is exactly the one signed.
      guard Self.signed(Self.manifest(feed), feed.signature) else { return fail(.signature) }
      guard SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == feed.sha256.lowercased() else { return fail(.hash) }
      // The unpacked archive goes once the app is in place, or on any failure.
      let dir = FileManager.default.temporaryDirectory.appendingPathComponent("simmetrika-update-\(UUID().uuidString)", isDirectory: true)
      let clean = { try? FileManager.default.removeItem(at: dir) }
      do {
        let app = try Self.unpack(data, build: feed.build, into: dir)
        DispatchQueue.main.async {
          defer { clean() }
          do {
            try Self.put(app)
            self.showProgress(false)
            self.busy = false
            if relaunch { Self.relaunch() }
          } catch let f as Failure {
            fail(f)
          } catch {
            fail(.place("Не удалось заменить приложение: \(error.localizedDescription)"))
          }
        }
      } catch let f as Failure {
        clean()
        fail(f)
      } catch {
        clean()
        fail(.archive)
      }
    }.resume()
  }

  /// Bytes signed by the key this app carries.
  static func signed(_ data: Data, _ signature: String) -> Bool {
    guard let keyText = Bundle.main.object(forInfoDictionaryKey: "SimmetrikaUpdateKey") as? String, let raw = Data(base64Encoded: keyText), let sig = Data(base64Encoded: signature),
          let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) else { return false }
    return key.isValidSignature(sig, for: data)
  }

  /// The app out of the archive, checked: this very bundle, that very build.
  private static func unpack(_ data: Data, build: Int, into dir: URL) throws -> URL {
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let zip = dir.appendingPathComponent("update.zip")
    try data.write(to: zip)
    let ditto = Process()
    ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    ditto.arguments = ["-x", "-k", zip.path, dir.path]
    try ditto.run()
    ditto.waitUntilExit()
    guard ditto.terminationStatus == 0 else { throw Failure.archive }
    guard let app = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil).first(where: { $0.pathExtension == "app" }),
          let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")),
          info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
          Int(info["CFBundleVersion"] as? String ?? "") == build,
          (info["SimmetrikaServer"] as? String ?? "") == builtServer else { throw Failure.wrongApp }
    return app
  }

  /// The new app in this one's place; this one to the Trash (it can be taken back from there).
  private static func put(_ app: URL) throws {
    let here = Bundle.main.bundleURL
    if here.path.contains("/AppTranslocation/") || here.path.hasPrefix("/Volumes/") {
      throw Failure.place("Приложение запущено не из «Программ» (прямо из образа диска или из «Загрузок»). Перетащите «Симметрику» в «Программы», откройте оттуда и обновите снова.")
    }
    guard FileManager.default.isWritableFile(atPath: here.deletingLastPathComponent().path) else {
      throw Failure.place("Нет прав заменить приложение в «\(here.deletingLastPathComponent().path)». Откройте «Симметрику» под учётной записью администратора или поставьте новую версию из образа диска.")
    }
    var old: NSURL?
    // Regress (`--drive`) replaces a copy of its own: not into the person's Trash.
    if Drive.enabled {
      let aside = here.deletingLastPathComponent().appendingPathComponent(".old-\(UUID().uuidString).app")
      try FileManager.default.moveItem(at: here, to: aside)
      old = aside as NSURL
    } else {
      try FileManager.default.trashItem(at: here, resultingItemURL: &old)
    }
    do {
      try FileManager.default.moveItem(at: app, to: here)
    } catch {
      // Put the old one back rather than leave nothing.
      if let old = old as URL? { try? FileManager.default.moveItem(at: old, to: here) }
      throw error
    }
    if Drive.enabled, let old = old as URL? { try? FileManager.default.removeItem(at: old) }
  }

  /// This app quits (every window saves first) and the new one starts in its place.
  private static func relaunch() {
    let path = Bundle.main.bundleURL.path
    let wait = Process()
    wait.executableURL = URL(fileURLWithPath: "/bin/sh")
    wait.arguments = ["-c", "while /bin/kill -0 \(ProcessInfo.processInfo.processIdentifier) 2>/dev/null; do /bin/sleep 0.2; done; /usr/bin/open \"$0\"", path]
    try? wait.run()
    // Not from inside the main-queue block that put the app in place: terminate waits for the windows to save
    // (applicationShouldTerminate → .terminateLater), and their answers come on the main queue — busy with that
    // very block, they never came, and the app stayed open with the new one already in its place (BUG-171).
    NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
  }

  private static func say(_ title: String, _ text: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = text
    if let window = NSApp.keyWindow { alert.beginSheetModal(for: window, completionHandler: nil) } else { alert.runModal() }
  }
}

extension ISO8601DateFormatter {
  static let full: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()
}
