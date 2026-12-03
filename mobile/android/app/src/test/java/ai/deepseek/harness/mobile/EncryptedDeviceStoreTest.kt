package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.store.EncryptedDeviceStore
import android.content.SharedPreferences
import org.junit.Assert.*
import org.junit.Test
import java.security.GeneralSecurityException

class EncryptedDeviceStoreTest {
    private class InMemorySharedPreferences : SharedPreferences {
        private val data = linkedMapOf<String, Any?>()
        var commitCount = 0
            private set
        var applyCount = 0
            private set

        override fun getAll(): MutableMap<String, *> = data.toMutableMap()
        override fun getString(key: String?, defValue: String?): String? = data[key] as? String ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? =
            @Suppress("UNCHECKED_CAST") (data[key] as? MutableSet<String>) ?: defValues
        override fun getInt(key: String?, defValue: Int): Int = data[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = data[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = data[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = data[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = key in data
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        override fun edit(): SharedPreferences.Editor = object : SharedPreferences.Editor {
            private val ops = mutableMapOf<String, Any?>()
            private var clearAll = false

            override fun putString(key: String?, value: String?): SharedPreferences.Editor = apply { if (key != null) ops[key] = value }
            override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor = apply { if (key != null) ops[key] = values }
            override fun putInt(key: String?, value: Int): SharedPreferences.Editor = apply { if (key != null) ops[key] = value }
            override fun putLong(key: String?, value: Long): SharedPreferences.Editor = apply { if (key != null) ops[key] = value }
            override fun putFloat(key: String?, value: Float): SharedPreferences.Editor = apply { if (key != null) ops[key] = value }
            override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor = apply { if (key != null) ops[key] = value }
            override fun remove(key: String?): SharedPreferences.Editor = apply { if (key != null) ops[key] = null }
            override fun clear(): SharedPreferences.Editor = apply { clearAll = true; ops.clear() }

            private fun flush() {
                if (clearAll) data.clear()
                for ((k, v) in ops) {
                    if (v == null) data.remove(k) else data[k] = v
                }
            }

            override fun commit(): Boolean {
                flush()
                commitCount++
                return true
            }

            override fun apply() {
                flush()
                applyCount++
            }
        }
    }

    @Test
    fun corruptedKeystoreRecoveryResetsOnceSetsNoticeAndContinuesWorking() {
        var openAttempts = 0
        var resets = 0
        val recoveredPrefs = InMemorySharedPreferences()
        val store = EncryptedDeviceStore(
            prefsProvider = {
                openAttempts++
                if (openAttempts == 1) throw GeneralSecurityException("AEADBadTagException")
                recoveredPrefs
            },
            onResetStorage = { resets++ },
        )

        store.warmUp()
        assertEquals(2, openAttempts)
        assertEquals(1, resets)
        assertTrue(store.recoveryNotice.contains("安全存储已重置"))

        store.scheme = "dark"
        assertEquals("dark", store.scheme)
        store.flushDraftsSync("""{"srv/s1":"saved sync"}""")
        assertEquals(1, recoveredPrefs.commitCount)
        assertEquals("""{"srv/s1":"saved sync"}""", store.draftsJson)
    }

    @Test
    fun clearLegacyHttpCredentialsAndIceConfigPersistAcrossReads() {
        val prefs = InMemorySharedPreferences()
        prefs.edit().putString("origin", "http://bad").putString("deviceToken", "secret").commit()
        val store = EncryptedDeviceStore(prefsProvider = { prefs })

        store.clearLegacyHttpCredentials()
        assertFalse(prefs.contains("origin"))
        assertFalse(prefs.contains("deviceToken"))

        store.iceConfigJson = """[{"urls":["stun:stun.example:3478"]}]"""
        assertTrue(store.iceConfigJson.contains("stun.example"))
        assertEquals("", store.recoveryNotice)
    }
}
