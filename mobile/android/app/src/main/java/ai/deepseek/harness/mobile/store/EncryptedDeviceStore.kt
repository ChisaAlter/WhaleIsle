package ai.deepseek.harness.mobile.store

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStore

class EncryptedDeviceStore private constructor(
    private val appContext: Context?,
    private val prefsProvider: ((Context?) -> SharedPreferences)?,
    private val resetStorageHook: (() -> Unit)?,
) : DeviceStore {
    constructor(context: Context) : this(context.applicationContext, null, null)

    internal constructor(
        prefsProvider: () -> SharedPreferences,
        onResetStorage: () -> Unit = {},
    ) : this(null, { _ -> prefsProvider() }, onResetStorage)

    @Volatile private var recoveredNotice = ""
    private val initLock = Any()
    @Volatile private var initializedPrefs: SharedPreferences? = null

    private val prefs: SharedPreferences
        get() = initializedPrefs ?: synchronized(initLock) {
            initializedPrefs ?: openEncryptedPrefs(appContext).also { initializedPrefs = it }
        }

    override fun warmUp() {
        prefs
    }

    override val recoveryNotice: String
        get() {
            prefs
            return recoveredNotice
        }

    private fun openEncryptedPrefs(ctx: Context?): SharedPreferences {
        fun createPrefs(): SharedPreferences = prefsProvider?.invoke(ctx) ?: EncryptedSharedPreferences.create(
            requireNotNull(ctx),
            PREFS_NAME,
            MasterKey.Builder(ctx).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )

        return try {
            createPrefs()
        } catch (error: Throwable) {
            if (error !is GeneralSecurityException && error !is IllegalStateException && error !is IOException) {
                throw error
            }
            resetCorruptedStorage(ctx)
            recoveredNotice = "安全存储已重置，请重新配对电脑或登录 Wisle 云账号"
            createPrefs()
        }
    }

    private fun resetCorruptedStorage(ctx: Context?) {
        val hook = resetStorageHook
        if (hook != null) {
            runCatching { hook() }
            return
        }
        val context = ctx ?: return
        runCatching { context.deleteSharedPreferences(PREFS_NAME) }
        runCatching {
            val keyStore = KeyStore.getInstance("AndroidKeyStore")
            keyStore.load(null)
            if (keyStore.containsAlias(MasterKey.DEFAULT_MASTER_KEY_ALIAS)) {
                keyStore.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
            }
        }
    }

    override var webAppUrl: String
        get() = prefs.getString("webAppUrl", "").orEmpty()
        set(value) { prefs.edit().putString("webAppUrl", value).apply() }

    override var scheme: String
        get() = prefs.getString("scheme", "system").orEmpty().ifEmpty { "system" }
        set(value) { prefs.edit().putString("scheme", value).apply() }

    override var computersJson: String
        get() = prefs.getString("nativeComputers", "[]").orEmpty()
        set(value) { check(prefs.edit().putString("nativeComputers", value).commit()) { "无法保存配对凭据" } }

    override var draftsJson: String
        get() = prefs.getString("nativeDrafts", "{}").orEmpty()
        set(value) { prefs.edit().putString("nativeDrafts", value).apply() }

    override fun flushDraftsSync(json: String) {
        prefs.edit().putString("nativeDrafts", json).commit()
    }

    override var selectedComputer: String
        get() = prefs.getString("nativeSelectedComputer", "").orEmpty()
        set(value) { prefs.edit().putString("nativeSelectedComputer", value).apply() }

    override var nativeMigrationDone: Boolean
        get() = prefs.getBoolean("nativeMigrationDone", false)
        set(value) { check(prefs.edit().putBoolean("nativeMigrationDone", value).commit()) }

    override var catalogCacheJson: String
        get() = prefs.getString("nativeCatalogCache", "{}").orEmpty()
        set(value) { prefs.edit().putString("nativeCatalogCache", value).apply() }

    override var iceConfigJson: String
        get() = prefs.getString("nativeIceConfig", "").orEmpty()
        set(value) { prefs.edit().putString("nativeIceConfig", value).apply() }

    override var cloudSessionJson: String
        get() = prefs.getString("wisleCloudSession", "").orEmpty()
        set(value) { check(prefs.edit().putString("wisleCloudSession", value).commit()) { "无法保存 Wisle 云账号凭据" } }

    override var cloudLinkedServersJson: String
        get() = prefs.getString("wisleCloudLinkedServers", "").orEmpty()
        set(value) { prefs.edit().putString("wisleCloudLinkedServers", value).commit() }

    override fun clearLegacyHttpCredentials() {
        if (prefs.getBoolean("httpV1CredentialsCleared", false)) return
        prefs.edit()
            .remove("origin")
            .remove("deviceToken")
            .putBoolean("httpV1CredentialsCleared", true)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "dsh_remote_device"
    }
}
