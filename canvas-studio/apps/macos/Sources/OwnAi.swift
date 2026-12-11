// The person's own neural network (editor/own-ai.ts, «Настройки → Нейросеть»):
// the address and the model in the app's defaults, the key in the Keychain. The
// page saves them through the `csAi` handler and then never sees the key again:
// it asks simmetrika://app/ai-own/chat/completions, and the app adds the key and
// passes the request on to that address, the answer streamed back piece by piece
// (a layout grows in the preview as the model writes it). No CORS and no CSP in
// the way: to the page it is its own origin.

import Foundation
import Security
import WebKit

final class OwnAi: NSObject, WKScriptMessageHandlerWithReply {
  // Regress (`--drive`) keeps its own entry and defaults: the person's key is never touched by a run.
  private static let service = Drive.enabled ? "online.simmetrika.app.ai.regress" : "online.simmetrika.app.ai"
  private static let account = "key"
  private static let urlKey = Drive.enabled ? "regressAiUrl" : "aiUrl"
  private static let modelKey = Drive.enabled ? "regressAiModel" : "aiModel"
  private static let expiresKey = Drive.enabled ? "regressAiExpiresAt" : "aiExpiresAt"

  // MARK: settings

  static var url: String? { UserDefaults.standard.string(forKey: urlKey) }
  static var model: String? { UserDefaults.standard.string(forKey: modelKey) }

  static func readKey() -> String? {
    let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account, kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  @discardableResult
  static func writeKey(_ key: String?) -> Bool {
    let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    guard let key, !key.isEmpty else {
      let status = SecItemDelete(base as CFDictionary)
      return status == errSecSuccess || status == errSecItemNotFound
    }
    let data = Data(key.utf8)
    let status = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecSuccess { return true }
    guard status == errSecItemNotFound else { return false }
    var add = base
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }

  /// https anywhere, http only to this very Mac (a model run locally): a key never travels unencrypted.
  static func isSafe(_ text: String) -> Bool {
    guard let url = URL(string: text) else { return false }
    return ServerLink.isSafe(url)
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    guard AppFiles.fromOwnPage(message), let body = message.body as? [String: Any], let op = body["op"] as? String else {
      return replyHandler(nil, "csAi: bad message")
    }
    let defaults = UserDefaults.standard
    switch op {
    case "get":
      var settings: [String: Any] = ["url": Self.url ?? "", "model": Self.model ?? "", "hasKey": Self.readKey() != nil]
      settings["expiresAt"] = defaults.object(forKey: Self.expiresKey)
      replyHandler(settings, nil)
    case "set":
      guard let url = body["url"] as? String, Self.isSafe(url), let model = body["model"] as? String, !model.isEmpty else {
        return replyHandler(nil, "Адрес должен начинаться с https://")
      }
      if let key = body["key"] as? String, !key.isEmpty, !Self.writeKey(key) { return replyHandler(nil, "Связка ключей не приняла ключ") }
      defaults.set(url, forKey: Self.urlKey)
      defaults.set(model, forKey: Self.modelKey)
      if let expiresAt = body["expiresAt"] as? Double {
        defaults.set(expiresAt, forKey: Self.expiresKey)
      } else if body["expiresAt"] is NSNull || body["key"] is String {
        defaults.removeObject(forKey: Self.expiresKey)
      }
      replyHandler(true, nil)
    case "clear":
      guard Self.writeKey(nil) else { return replyHandler(nil, "Связка ключей не удалила ключ") }
      defaults.removeObject(forKey: Self.urlKey)
      defaults.removeObject(forKey: Self.modelKey)
      defaults.removeObject(forKey: Self.expiresKey)
      replyHandler(true, nil)
    default:
      replyHandler(nil, "csAi: unknown op")
    }
  }

  // MARK: requests

  /// One request of the page, passed on with the key; the answer goes to `task` as it comes.
  final class Forward: NSObject, URLSessionDataDelegate {
    private let task: WKURLSchemeTask
    private let pageURL: URL
    private var session: URLSession?
    private var stopped = false
    /// Called once the request is over (finished, failed or stopped): the owner forgets it.
    var done: (() -> Void)?

    init(task: WKURLSchemeTask, pageURL: URL) {
      self.task = task
      self.pageURL = pageURL
    }

    func start() {
      guard let base = OwnAi.url, OwnAi.isSafe(base), let target = URL(string: "chat/completions", relativeTo: URL(string: base.hasSuffix("/") ? base : base + "/"))?.absoluteURL, let key = OwnAi.readKey() else {
        return answer(404, "{\"error\":{\"message\":\"Своя нейросеть не настроена\"}}")
      }
      var request = URLRequest(url: target)
      request.httpMethod = "POST"
      request.httpBody = task.request.httpBody ?? Self.read(task.request.httpBodyStream)
      request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(task.request.value(forHTTPHeaderField: "Accept") ?? "application/json", forHTTPHeaderField: "Accept")
      request.timeoutInterval = 120
      let config = URLSessionConfiguration.ephemeral
      config.timeoutIntervalForResource = 600
      let session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
      self.session = session
      session.dataTask(with: request).resume()
    }

    func stop() {
      stopped = true
      session?.invalidateAndCancel()
      finish()
    }

    private func finish() {
      session?.finishTasksAndInvalidate()
      session = nil
      done?()
      done = nil
    }

    private func answer(_ status: Int, _ json: String) {
      let body = Data(json.utf8)
      task.didReceive(HTTPURLResponse(url: pageURL, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json; charset=utf-8", "Content-Length": String(body.count), "Cache-Control": "no-store"])!)
      task.didReceive(body)
      task.didFinish()
      finish()
    }

    private static func read(_ stream: InputStream?) -> Data? {
      guard let stream else { return nil }
      stream.open()
      defer { stream.close() }
      var data = Data()
      var buffer = [UInt8](repeating: 0, count: 64 * 1024)
      while stream.hasBytesAvailable {
        let n = stream.read(&buffer, maxLength: buffer.count)
        if n <= 0 { break }
        data.append(buffer, count: n)
      }
      return data
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
      guard !stopped else { return completionHandler(.cancel) }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 502
      let type = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? "application/json"
      // Data only, never a page of the app's origin.
      task.didReceive(HTTPURLResponse(url: pageURL, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'"])!)
      completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
      if !stopped { task.didReceive(data) }
    }

    func urlSession(_ session: URLSession, task _: URLSessionTask, didCompleteWithError error: Error?) {
      guard !stopped else { return }
      if let error { task.didFailWithError(error) } else { task.didFinish() }
      finish()
    }
  }
}
