package ai.deepseek.harness.mobile.store

interface DeviceStore {
    var webAppUrl: String
    var scheme: String
    var computersJson: String
    var draftsJson: String
    var selectedComputer: String
    var nativeMigrationDone: Boolean
    val recoveryNotice: String
        get() = ""
    var catalogCacheJson: String
        get() = ""
        set(_) {}
    var iceConfigJson: String
        get() = ""
        set(_) {}
    var cloudSessionJson: String
        get() = ""
        set(_) {}
    var cloudLinkedServersJson: String
        get() = ""
        set(_) {}
    fun warmUp() {}
    fun flushDraftsSync(json: String) {
        draftsJson = json
    }
    fun clearLegacyHttpCredentials()
}
