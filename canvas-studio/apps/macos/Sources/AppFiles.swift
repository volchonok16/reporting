// The app's own addresses: simmetrika://app/… is answered from the bundle, the way
// the server answers the site — the build (Resources/web), the neural network of
// «Удалить фон» (Resources/heavy, /heavy/…), the HTML import sandbox
// (/html-sandbox), Google Fonts kept on disk (/api/fonts/google,
// GoogleFonts.swift) and the CSP of each page (Resources/headers.json, written by
// tools/build-macos.mjs from packages/server/src/static.ts). The rest of /api/… goes to
// Simmetrika's server when one is set (ServerLink.swift); without one it answers 404:
// the editor then works with its own files (cloud.probe → no-server).

import Foundation
import WebKit

final class AppFiles: NSObject, WKURLSchemeHandler {
  static let scheme = "simmetrika"
  static let host = "app"
  static var home: URL { URL(string: "\(scheme)://\(host)/")! }

  /// A message from the app's own page: its main frame, at simmetrika://app. Not the HTML import sandbox
  /// or a code layer (frames that run other people's scripts), not a page from anywhere else.
  static func fromOwnPage(_ message: WKScriptMessage) -> Bool {
    let origin = message.frameInfo.securityOrigin
    return message.frameInfo.isMainFrame && origin.protocol == scheme && origin.host == host && message.webView?.url?.scheme == scheme
  }

  private let web: URL
  private let heavy: URL
  /// Path → Content-Security-Policy ("/index.html", "/html-sandbox", legal pages).
  private let csp: [String: String]
  private let sandboxHTML: Data
  private let fonts = GoogleFonts()
  /// Simmetrika's server, when one is set (ServerLink.swift): /api goes there.
  let server = ServerLink.configured()
  /// Files from Finder waiting for their page (`/?open=<token>` reads `/app-open/<token>` once).
  private var opens: [String: URL] = [:]
  private let opensLock = NSLock()

  /// A file from Finder for a new page to import: the token of its address.
  func offer(_ file: URL) -> String {
    let token = UUID().uuidString
    opensLock.lock()
    opens[token] = file
    opensLock.unlock()
    return token
  }
  /// Requests to the person's own neural network under way (OwnAi.swift), to stop with their task.
  private var ownAi: [ObjectIdentifier: OwnAi.Forward] = [:]
  /// Tasks WebKit has stopped (a page closed before its file was read).
  private var stopped = Set<ObjectIdentifier>()
  private let queue = DispatchQueue(label: "app-files", qos: .userInitiated, attributes: .concurrent)

  init(resources: URL) {
    web = resources.appendingPathComponent("web", isDirectory: true).standardizedFileURL
    heavy = resources.appendingPathComponent("heavy", isDirectory: true).standardizedFileURL
    let headers = (try? Data(contentsOf: resources.appendingPathComponent("headers.json")))
      .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    csp = headers["csp"] as? [String: String] ?? [:]
    sandboxHTML = (headers["sandbox"] as? String ?? "").data(using: .utf8)!
  }

  private static let mime: [String: String] = [
    "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
    "css": "text/css; charset=utf-8", "json": "application/json; charset=utf-8", "svg": "image/svg+xml",
    "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif", "webm": "video/webm",
    "ico": "image/x-icon", "webmanifest": "application/manifest+json", "woff2": "font/woff2", "woff": "font/woff",
    "ttf": "font/ttf", "otf": "font/otf", "wasm": "application/wasm", "onnx": "application/octet-stream",
    "txt": "text/plain; charset=utf-8", "md": "text/plain; charset=utf-8", "mp3": "audio/mpeg", "wav": "audio/wav",
  ]

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let id = ObjectIdentifier(task)
    guard let url = task.request.url else { return }
    let path = url.path.isEmpty ? "/" : url.path
    let deliver = { (answer: Answer) in
      DispatchQueue.main.async {
        if self.stopped.remove(id) != nil { return }
        var headers = answer.headers
        headers["Content-Type"] = answer.type
        headers["Content-Length"] = String(answer.body.count)
        headers["X-Content-Type-Options"] = "nosniff"
        headers["Referrer-Policy"] = "same-origin"
        let response = HTTPURLResponse(url: url, statusCode: answer.status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(answer.body)
        task.didFinish()
      }
    }
    // Google Fonts: from the disk, or from Google once (GoogleFonts.swift).
    if path == "/api/fonts/google" {
      guard let face = GoogleFonts.parse(URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []) else {
        return deliver(json(400, "Неверное название шрифта или начертание"))
      }
      return fonts.face(face) { result in
        switch result {
        case .font(let bytes): deliver(Answer(type: "font/ttf", headers: ["Cache-Control": "public, max-age=2592000"], body: bytes))
        case .missing: deliver(self.json(404, "Такого шрифта нет в Google Fonts"))
        case .failed: deliver(self.json(502, "Google Fonts сейчас не отвечает. Попробуйте позже."))
        }
      }
    }
    // The person's own neural network: the app adds the key from the Keychain (OwnAi.swift). Only the app's own page asks it.
    if path == "/ai-own/chat/completions" {
      let origin = task.request.value(forHTTPHeaderField: "Origin")
      guard task.request.httpMethod == "POST", task.request.value(forHTTPHeaderField: "X-CS") == "1", origin == nil || origin == "\(Self.scheme)://\(Self.host)" else {
        return deliver(json(403, "Запрос с чужой страницы отклонён"))
      }
      let forward = OwnAi.Forward(task: task, pageURL: url)
      ownAi[id] = forward
      forward.done = { [weak self] in self?.ownAi.removeValue(forKey: id) }
      forward.start()
      return
    }
    // The rest of /api: to the server, as it answers; no answer — the task fails, as fetch offline (the editor's offline mode).
    if let server, path == "/api" || path.hasPrefix("/api/") {
      // As the server's checkCsrf would, had it seen the page: a request of another origin — the HTML import
      // sandbox (Origin: null) or anything not the app's page — never goes to the server with the person's sign-in.
      if let origin = task.request.value(forHTTPHeaderField: "Origin"), origin != "\(Self.scheme)://\(Self.host)" {
        return deliver(json(403, "Запрос с чужой страницы отклонён"))
      }
      return server.forward(task.request) { response, body in
        DispatchQueue.main.async {
          if self.stopped.remove(id) != nil { return }
          guard let response, let body else { return task.didFailWithError(URLError(.notConnectedToInternet)) }
          // Data only, never a page of the app's origin, whatever the server sent (nosniff, a CSP of no rights).
          var headers: [String: String] = ["Content-Length": String(body.count), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'"]
          for key in ["Content-Type", "Retry-After", "ETag"] { if let v = response.value(forHTTPHeaderField: key) { headers[key] = v } }
          task.didReceive(HTTPURLResponse(url: url, statusCode: response.statusCode, httpVersion: "HTTP/1.1", headerFields: headers)!)
          task.didReceive(body)
          task.didFinish()
        }
      }
    }
    queue.async { deliver(self.answer(path)) }
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    if let forward = ownAi.removeValue(forKey: ObjectIdentifier(task)) { return forward.stop() }
    stopped.insert(ObjectIdentifier(task))
  }

  private struct Answer {
    var status = 200
    var type = "application/octet-stream"
    var headers: [String: String] = [:]
    var body = Data()
  }

  private func json(_ status: Int, _ error: String) -> Answer {
    let body = (try? JSONSerialization.data(withJSONObject: ["error": error])) ?? Data()
    return Answer(status: status, type: "application/json; charset=utf-8", body: body)
  }

  private func notFound(_ type: String = "text/plain; charset=utf-8", _ text: String = "Не найдено") -> Answer {
    Answer(status: 404, type: type, body: text.data(using: .utf8)!)
  }

  private func answer(_ path: String) -> Answer {
    // /b/<build>/… is the same file (tools/build.mjs): a new deploy changes the path.
    let path = path.replacingOccurrences(of: #"^/b/[0-9a-f]{12}(?=/)"#, with: "", options: .regularExpression)
    // No server inside the app: the editor takes this for "no server" and works with its own files.
    if path == "/api" || path.hasPrefix("/api/") { return notFound("application/json; charset=utf-8", "{\"error\":\"Нет сервера\"}") }
    if path == "/html-sandbox" {
      return Answer(type: "text/html; charset=utf-8", headers: ["Content-Security-Policy": csp["/html-sandbox"] ?? ""], body: sandboxHTML)
    }
    if path.hasPrefix("/app-open/") {
      let token = String(path.dropFirst("/app-open/".count))
      opensLock.lock()
      let file = opens.removeValue(forKey: token)
      opensLock.unlock()
      guard let file, let body = try? Data(contentsOf: file, options: .mappedIfSafe) else { return notFound() }
      let name = file.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "file"
      return Answer(type: "application/octet-stream", headers: ["X-File-Name": name, "Cache-Control": "no-store"], body: body)
    }
        if path.hasPrefix("/heavy/") { return file(in: heavy, String(path.dropFirst("/heavy/".count)), cspKey: nil) }
    // The legal pages, as the server maps them (static.ts legalFile).
    if let legal = Self.legal(path) { return file(in: web, legal, cspKey: "/" + legal) }
    let ext = (path as NSString).pathExtension
    if path == "/" || path == "/index.html" || ext.isEmpty { return file(in: web, "index.html", cspKey: "/index.html") }
    return file(in: web, String(path.dropFirst()), cspKey: nil)
  }

  private static func legal(_ path: String) -> String? {
    let parts = path.split(separator: "/").map(String.init)
    let en = parts.first == "en"
    let rest = en ? Array(parts.dropFirst()) : parts
    guard rest.count == 1, ["terms", "privacy", "consent"].contains(rest[0]) else { return nil }
    return "apps/web/legal/\(rest[0])\(en ? "-en" : "").html"
  }

  private func file(in base: URL, _ relative: String, cspKey: String?) -> Answer {
    let target = base.appendingPathComponent(relative).standardizedFileURL
    // Nothing outside its folder, no hidden files.
    guard target.path.hasPrefix(base.path + "/"), !target.path.dropFirst(base.path.count).contains("/.") else { return notFound() }
    guard let body = try? Data(contentsOf: target, options: .mappedIfSafe) else { return notFound() }
    var headers: [String: String] = ["Cache-Control": "no-cache"]
    if let key = cspKey, let policy = csp[key] { headers["Content-Security-Policy"] = policy }
    return Answer(type: Self.mime[target.pathExtension.lowercased()] ?? "application/octet-stream", headers: headers, body: body)
  }
}
