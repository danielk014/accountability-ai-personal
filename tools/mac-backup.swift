import AppKit
import CryptoKit
import Security

typealias Object = [String:Any]
enum Failure: Error { case keychain, signIn, request, format, verification, cancelled }
let files = FileManager.default
let folder = files.homeDirectoryForCurrentUser.appendingPathComponent("Accountable Backups")
let base = URL(fileURLWithPath:CommandLine.arguments[0]).deletingLastPathComponent()
let service = "Accountable local backup"
let mode = CommandLine.arguments.dropFirst().first ?? "scheduled"
umask(0o077)

func query(_ name:String) -> Object {
    [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:service,kSecAttrAccount as String:name]
}
func read(_ name:String) throws -> Data? {
    var q = query(name)
    q[kSecReturnData as String] = true
    var item:CFTypeRef?
    let status = SecItemCopyMatching(q as CFDictionary,&item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let d = item as? Data else { throw Failure.keychain }
    return d
}
func save(_ name:String,_ data:Data) throws {
    var q = query(name)
    let change = [kSecValueData as String:data]
    let status = SecItemUpdate(q as CFDictionary,change as CFDictionary)
    if status == errSecSuccess { return }
    guard status == errSecItemNotFound else { throw Failure.keychain }
    q[kSecValueData as String] = data
    guard SecItemAdd(q as CFDictionary,nil) == errSecSuccess else { throw Failure.keychain }
}
func object(_ data:Data) throws -> Object {
    guard let o = try JSONSerialization.jsonObject(with:data) as? Object else { throw Failure.format }
    return o
}
func post(_ path:String, _ body:Object, _ token:String? = nil) async throws -> Data {
    let config = try object(Data(contentsOf:base.appendingPathComponent("project.json")))
    guard let host = config["url"] as? String, let key = config["key"] as? String,
          let url = URL(string:host+path), url.scheme == "https", url.host?.hasSuffix(".supabase.co") == true else { throw Failure.format }
    var r = URLRequest(url:url)
    r.httpMethod = "POST"
    r.setValue(key,forHTTPHeaderField:"apikey")
    if let t = token { r.setValue("Bearer "+t,forHTTPHeaderField:"Authorization") }
    r.setValue("application/json",forHTTPHeaderField:"Content-Type")
    r.httpBody = try JSONSerialization.data(withJSONObject:body)
    let (data,response) = try await URLSession(configuration:.ephemeral).data(for:r)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
        throw token == nil ? Failure.signIn : Failure.request
    }
    return data
}
@MainActor func login() throws -> Object {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.activate(ignoringOtherApps:true)
    let a = NSAlert()
    a.messageText = "Accountable • Mac backups"
    a.informativeText = "Sign in with your app email and password to back up synced data weekly. Only the session and encryption key are saved in Keychain. Your password goes directly to your Supabase project."
    let panel = NSView(frame:NSRect(x:0,y:0,width:330,height:72))
    let email = NSTextField(frame:NSRect(x:0,y:40,width:330,height:26))
    let password = NSSecureTextField(frame:NSRect(x:0,y:4,width:330,height:26))
    email.placeholderString = "App email"
    password.placeholderString = "App password"
    panel.addSubview(email)
    panel.addSubview(password)
    email.nextKeyView = password
    a.accessoryView = panel
    a.window.initialFirstResponder = email
    a.addButton(withTitle:"Sign in & back up")
    a.addButton(withTitle:"Cancel")
    guard a.runModal() == .alertFirstButtonReturn else { throw Failure.cancelled }
    return ["email":email.stringValue.trimmingCharacters(in:.whitespacesAndNewlines),"password":password.stringValue]
}
func openCopy(_ data:Data,_ key:SymmetricKey) throws -> Data {
    try AES.GCM.open(AES.GCM.SealedBox(combined:data),using:key)
}
func seal(_ data:Data,_ key:SymmetricKey) throws -> Data {
    guard let box = try AES.GCM.seal(data,using:key).combined, try openCopy(box,key) == data else {throw Failure.verification}
    return box
}
@MainActor func main() async throws {
    if mode == "test" {
        let k = SymmetricKey(size:.bits256)
        var box = try seal(Data("fixture".utf8),k)
        box[14] ^= 1
        guard (try? openCopy(box,k)) == nil else {throw Failure.verification}
        print("Encryption round trip and tamper rejection passed")
        return
    }
    try files.createDirectory(at:folder,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
    let previous = try read("encryption")
    if mode == "decrypt" {
        guard CommandLine.arguments.count == 4, let key = previous else {throw Failure.keychain}
        let data = try openCopy(Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[2])),SymmetricKey(data:key))
        try data.write(to:URL(fileURLWithPath:CommandLine.arguments[3]),options:.withoutOverwriting)
        return
    }
    if mode == "scheduled",let last = try? Data(contentsOf:base.appendingPathComponent("verified")),
       let seconds = Double(String(decoding:last,as:UTF8.self)), Date().timeIntervalSince1970-seconds < 604800 {return}
    let body:Object
    let grant:String
    if mode == "login" {
        body = try login()
        grant = "password"
    } else {
        guard let session = try read("session") else {throw Failure.signIn}
        body = ["refresh_token":String(decoding:session,as:UTF8.self)]
        grant = "refresh_token"
    }
    let session = try object(await post("/auth/v1/token?grant_type="+grant,body))
    guard let token = session["access_token"] as? String, let refresh = session["refresh_token"] as? String,
          let owner = (session["user"] as? Object)?["id"] as? String else {throw Failure.signIn}
    try save("session",Data(refresh.utf8))
    let data = try await post("/rest/v1/rpc/tracker_export",["use_backup":false],token)
    let export = try object(data)
    guard export["user_id"] as? String == owner, export["version"] as? Int == 1,
          let entities = export["user_entities"] as? [Object], let groups = export["user_kv"] as? [Object],
          !(entities.isEmpty && groups.isEmpty), (entities+groups).allSatisfy({$0["user_id"] as? String == owner}) else {throw Failure.format}
    if previous == nil {
        guard try files.contentsOfDirectory(atPath:folder.path).allSatisfy({!$0.hasSuffix(".sealed")}) else {throw Failure.keychain}
        try save("encryption",SymmetricKey(size:.bits256).withUnsafeBytes {Data($0)})
    }
    guard let raw = try read("encryption") else {throw Failure.keychain}
    let key = SymmetricKey(data:raw)
    let stamp = ISO8601DateFormatter().string(from:Date()).replacingOccurrences(of:":",with:"-")
    let target = folder.appendingPathComponent("Accountable-"+stamp+".sealed")
    let box = try seal(data,key)
    try box.write(to:target,options:.withoutOverwriting)
    guard try openCopy(Data(contentsOf:target),key) == data else {throw Failure.verification}
    try Data(String(Date().timeIntervalSince1970).utf8).write(to:base.appendingPathComponent("verified"),options:.atomic)
    print("Verified \(entities.count) records and \(groups.count) groups")
}
do { try await main() }
catch Failure.cancelled { print("Sign-in cancelled"); exit(2) }
catch {
    let reason = (error as? Failure).map {String(describing:$0)} ?? "connection or file error"
    print("Backup failed (\(reason))")
    if mode == "scheduled" {
        let task = Process()
        task.executableURL = URL(fileURLWithPath:"/usr/bin/osascript")
        task.arguments = ["-e","display notification \"Check your connection or run Reconnect.command in Accountable Backups.\" with title \"Accountable backup failed\""]
        try? task.run()
    }
    exit(1)
}
