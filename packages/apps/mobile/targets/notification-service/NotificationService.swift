import UserNotifications

/// Every SlayZone push passes here before iOS shows it (the hub sets
/// `mutable-content`). The push's data is Expo's `body` dictionary
/// (`AttentionPushData` in `@slayzone/push`).
///
/// - Each agent (`style: each`): grouped per hub; an older notification of the same
///   task is replaced.
/// - Summary (`style: summary`): merged with the tasks already in the tray into one
///   notification ("3 agents waiting"); the ones it replaces are removed.
///
/// Either way the badge is the number of tasks in the tray. The open app keeps the
/// tray in step with the hubs (`src/push/tray.ts`): keep `summary(of:)` equal to
/// `summaryContent` there.
class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var content: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    self.contentHandler = contentHandler
    guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    self.content = content
    guard let body = content.userInfo["body"] as? [String: Any],
      body["kind"] as? String == "attention",
      let task = TrayTask(body)
    else {
      contentHandler(content)
      return
    }

    let center = UNUserNotificationCenter.current()
    center.getDeliveredNotifications { delivered in
      var inTray: [TrayTask] = []
      var replaced: [String] = []
      let summary = body["style"] as? String == "summary"
      for n in delivered {
        guard let b = n.request.content.userInfo["body"] as? [String: Any],
          b["kind"] as? String == "attention"
        else { continue }
        let tasks = TrayTask.all(b)
        for t in tasks where !inTray.contains(t) { inTray.append(t) }
        // Summary: every notification of ours folds into the new one. Each agent: only
        // an older one of this same task goes.
        if summary || tasks == [task] { replaced.append(n.request.identifier) }
      }
      let tasks = [task] + inTray.filter { $0 != task }
      if !replaced.isEmpty { center.removeDeliveredNotifications(withIdentifiers: replaced) }

      if summary {
        let text = TrayTask.summary(of: tasks)
        content.title = text.title
        content.body = text.body
        content.threadIdentifier = "slayzone-summary"
        var merged = body
        merged["tasks"] = tasks.map { $0.dictionary }
        merged["redacted"] = (body["redacted"] as? Bool ?? false) || tasks.contains { $0.title == nil }
        var userInfo = content.userInfo
        userInfo["body"] = merged
        content.userInfo = userInfo
      } else {
        content.threadIdentifier = task.hubRef
      }
      content.badge = NSNumber(value: tasks.count)
      self.contentHandler?(content)
      self.contentHandler = nil
    }
  }

  override func serviceExtensionTimeWillExpire() {
    if let contentHandler, let content { contentHandler(content) }
    contentHandler = nil
  }
}

/// One task a notification is about (`TrayTask` in `src/push/tray.ts`).
struct TrayTask: Equatable {
  let hubRef: String
  let taskId: String
  let error: Bool
  let title: String?
  /// A blocker, not a stop: reads "Needs your input" (`AttentionPushData.asks`).
  let asks: Bool

  init?(_ d: [String: Any]) {
    guard let hubRef = d["hubRef"] as? String, let taskId = d["taskId"] as? String else {
      return nil
    }
    self.hubRef = hubRef
    self.taskId = taskId
    self.error = d["state"] as? String == "error"
    self.title = d["title"] as? String
    self.asks = d["asks"] as? Bool == true
  }

  /// The tasks of one notification's data: a summary's list, else the one it names.
  static func all(_ d: [String: Any]) -> [TrayTask] {
    if d["style"] as? String == "summary", let list = d["tasks"] as? [[String: Any]] {
      return list.compactMap { TrayTask($0) }
    }
    return TrayTask(d).map { [$0] } ?? []
  }

  static func == (a: TrayTask, b: TrayTask) -> Bool {
    a.hubRef == b.hubRef && a.taskId == b.taskId
  }

  var dictionary: [String: Any] {
    var d: [String: Any] = ["hubRef": hubRef, "taskId": taskId, "state": error ? "error" : "ready"]
    if let title { d["title"] = title }
    if asks { d["asks"] = true }
    return d
  }

  static func summary(of tasks: [TrayTask]) -> (title: String, body: String) {
    if tasks.count == 1, let t = tasks.first {
      if t.asks {
        if let title = t.title { return (title, "Needs your input") }
        return ("SlayZone", "An agent needs your input")
      }
      if let title = t.title { return (title, t.error ? "Error" : "Ready for review") }
      return ("SlayZone", t.error ? "An agent hit an error" : "An agent is ready for review")
    }
    let titles = tasks.compactMap { $0.title }
    return (
      "\(tasks.count) agents waiting",
      titles.count == tasks.count ? titles.joined(separator: " · ") : "Tap to see them"
    )
  }
}
