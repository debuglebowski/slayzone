// keychain-handover <service> <account> <app>...
//
// One-time helper for the Mac bundle-id move (src/main/mac-bundle-move.ts). Electron
// safeStorage keeps its key in a login-keychain item that trusts only the app that made
// it, by code signature (identifier + team). After the move to the new bundle id the app
// no longer matches, so macOS asks for the login password; Deny loses every saved login.
//
// This binary is signed with the OLD app's identifier (embedded Info.plist, see
// build.cjs), so the item trusts it and it reads the key without a prompt. It then
// re-makes the item, same key, trusting the given apps (old app + staged new app).
// Changing the ACL in place is not an option: macOS always prompts for that
// (ACLAuthorizationChangeACL lists no app). Proven on a clean Mac 2026-12-12.
//
// Exit: 0 handed over, 3 no such item (nothing to do), 1 failed but the key is back
// (old app trusted), 4 failed and the key could not be put back, 2 usage.
import Foundation
import Security

func say(_ s: String) {
  FileHandle.standardError.write("[keychain-handover] \(s)\n".data(using: .utf8)!)
}
func text(_ st: OSStatus) -> String {
  "\(st) \(SecCopyErrorMessageString(st, nil) as String? ?? "")"
}

let args = CommandLine.arguments
guard args.count >= 4 else {
  say("usage: keychain-handover <service> <account> <app>...")
  exit(2)
}
let service = args[1], account = args[2]
let apps = Array(args.dropFirst(3))

var item: SecKeychainItem?
var length: UInt32 = 0
var bytes: UnsafeMutableRawPointer?
let found = SecKeychainFindGenericPassword(
  nil, UInt32(service.utf8.count), service, UInt32(account.utf8.count), account,
  &length, &bytes, &item)
if found == errSecItemNotFound {
  say("no item \(service)")
  exit(3)
}
guard found == errSecSuccess, let item, let bytes else {
  say("read: \(text(found))")
  exit(1)
}
let secret = Data(bytes: bytes, count: Int(length))
SecKeychainItemFreeContent(nil, bytes)

func trusted(_ path: String?) -> SecTrustedApplication? {
  var app: SecTrustedApplication?
  let st = SecTrustedApplicationCreateFromPath(path, &app)
  if st != errSecSuccess { say("trust \(path ?? "self"): \(text(st))") }
  return app
}

/// Make the item with exactly this access, in one call.
func create(trusting paths: [String]) -> OSStatus {
  let list = ([trusted(nil)] + paths.map { trusted($0) }).compactMap { $0 }
  var access: SecAccess?
  let made = SecAccessCreate(service as CFString, list as CFArray, &access)
  guard made == errSecSuccess, let access else { return made }
  var svc = Array(service.utf8), acc = Array(account.utf8)
  return svc.withUnsafeMutableBytes { sp in
    acc.withUnsafeMutableBytes { ap in
      var attrs = [
        SecKeychainAttribute(
          tag: SecItemAttr.serviceItemAttr.rawValue, length: UInt32(sp.count), data: sp.baseAddress),
        SecKeychainAttribute(
          tag: SecItemAttr.accountItemAttr.rawValue, length: UInt32(ap.count), data: ap.baseAddress),
      ]
      return attrs.withUnsafeMutableBufferPointer { ab in
        var attrList = SecKeychainAttributeList(count: 2, attr: ab.baseAddress)
        return secret.withUnsafeBytes { p in
          SecKeychainItemCreateFromContent(
            .genericPasswordItemClass, &attrList, UInt32(secret.count), p.baseAddress, nil, access,
            nil)
        }
      }
    }
  }
}

let deleted = SecKeychainItemDelete(item)
guard deleted == errSecSuccess else {
  say("delete: \(text(deleted))")
  exit(1)
}
let made = create(trusting: apps)
if made == errSecSuccess {
  say("handed over to \(apps.joined(separator: ", "))")
  exit(0)
}
say("create: \(text(made)); putting the key back for the old app")
// The old app is apps[0]: it keeps working; the moved app then gets the one prompt.
let restored = create(trusting: Array(apps.prefix(1)))
if restored == errSecSuccess { exit(1) }
say("restore: \(text(restored))")
exit(4)
