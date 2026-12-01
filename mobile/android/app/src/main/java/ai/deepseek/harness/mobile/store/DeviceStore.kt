package ai.deepseek.harness.mobile.store

interface DeviceStore {
    var webAppUrl: String
    var scheme: String
    var computersJson: String
    var draftsJson: String
    var selectedComputer: String
    var nativeMigrationDone: Boolean
    var catalogCacheJson: String
        get() = ""
        set(_) {}
    var iceConfigJson: String
        get() = ""
        set(_) {}
    var cloudSessionJson: String
        get() = ""
        set(_) {}
    fun clearLegacyHttpCredentials()
}
