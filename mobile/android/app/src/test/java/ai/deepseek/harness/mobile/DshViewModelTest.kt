package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.store.DeviceStore
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.*
import kotlinx.serialization.json.*
import kotlinx.serialization.encodeToString
import org.junit.Assert.*
import org.junit.After
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DshViewModelTest {
    @Before fun mainDispatcher() { Dispatchers.setMain(StandardTestDispatcher()) }
    @After fun resetDispatcher() { Dispatchers.resetMain() }
    @Test fun oldLandingTriggersMigrationAndBareLandingNeverChangesRoute() {
        val store = FakeStore(webAppUrl="https://appassets.androidplatform.net/assets/web/index.html")
        val vm = DshViewModel(store)
        assertTrue(vm.needsLegacyMigration)
        assertEquals(Route.Connect,vm.route)
        assertEquals(1,store.legacyClearCalls)
        vm.openPairingLink("android.intent.action.VIEW","http://192.168.1.8:3180/")
        assertEquals(Route.Connect,vm.route)
        assertTrue(vm.error.contains("配对密钥"))
        assertEquals("[]",store.computersJson)
        vm.route=Route.Chat
        vm.openPairingLink("android.intent.action.VIEW","http://192.168.1.8:3180/")
        assertEquals(Route.Chat,vm.route)
    }
    @Test fun migrationPreservesExistingNativeSecretsAndDraftsAndImportsEveryLegacyComputer() {
        val existing=SavedComputer("computer1","native-device","native-secret","key","relay:443",true,"Native computer")
        val store=FakeStore(computersJson=Json.encodeToString(listOf(existing)),draftsJson="""{"computer1/s1":"new draft"}""")
        val vm=DshViewModel(store)
        vm.route=Route.Scan // Import data without opening a network connection in this store test.
        val legacy=obj("computer1" to obj("deviceId" to "old-device","deviceSecret" to "old-secret","daemonPublicKeyB64" to "key","relayEndpoint" to "relay:443","useTls" to true),
            "computer2" to obj("deviceId" to "other-device","deviceSecret" to "other-secret","daemonPublicKeyB64" to "key","relayEndpoint" to "relay:80","useTls" to false,"computerName" to "Second"))
        vm.importLegacy(obj("computers" to legacy.toString(),"drafts" to obj("computer1" to obj("s1" to "old draft","s2" to "older draft").toString(),
            "computer2" to obj("s1" to "other computer draft").toString())).toString())
        val computers=Json.decodeFromString<List<SavedComputer>>(store.computersJson)
        assertEquals(2,computers.size)
        assertEquals("native-secret",computers.find {it.serverId=="computer1"}!!.deviceSecret)
        assertFalse(computers.find {it.serverId=="computer2"}!!.relayUseTls)
        val drafts=Json.parseToJsonElement(store.draftsJson).objectValue()
        assertEquals("new draft",drafts.string("computer1/s1"))
        assertEquals("older draft",drafts.string("computer1/s2"))
        assertEquals("other computer draft",drafts.string("computer2/s1"))
        assertTrue(store.nativeMigrationDone)
    }
    @Test fun scanPasteActionFocusesNativePasteEntry() {
        val vm=DshViewModel(FakeStore()); vm.route=Route.Scan; vm.openPasteEntry()
        assertEquals(Route.Connect,vm.route); assertTrue(vm.pasteExpanded); assertEquals(1L,vm.pasteFocusRequestId)
    }
    @Test fun corruptedStorageJsonDoesNotCrashAndForgetComputerCleansDraftsAndCatalogCache() {
        val store = FakeStore(
            computersJson = "{not-valid-json",
            draftsJson = "invalid-drafts",
            catalogCacheJson = "invalid-cache",
            recoveryNotice = "安全存储已重置",
        )
        val corruptedVm = DshViewModel(store)
        assertTrue(corruptedVm.computers.isEmpty())
        assertTrue(corruptedVm.error.contains("安全存储已重置"))

        val saved1 = SavedComputer("c1", "d1", "s1", "k1", "relay1:443", true)
        val saved2 = SavedComputer("c2", "d2", "s2", "k2", "relay2:443", true)
        val cleanStore = FakeStore(
            computersJson = Json.encodeToString(listOf(saved1, saved2)),
            draftsJson = """{"c1/s1":"draft1","c2/s1":"draft2"}""",
            catalogCacheJson = """{"c1":{"models":[]},"c2":{"models":[]}}""",
        )
        val vm = DshViewModel(cleanStore)
        vm.forgetComputer("c1")
        assertEquals(listOf("c2"), vm.computers.map { it.serverId })
        val remDrafts = Json.parseToJsonElement(cleanStore.draftsJson).objectValue()
        assertFalse("c1/s1" in remDrafts)
        assertEquals("draft2", remDrafts.string("c2/s1"))
        val remCache = Json.parseToJsonElement(cleanStore.catalogCacheJson).objectValue()
        assertFalse("c1" in remCache)
        assertTrue("c2" in remCache)
    }
    @Test fun malformedLegacyPayloadsDoNotCrashOrOverwriteValidNativeDataAndClearNeedsMigration() {
        val existing = SavedComputer("c1", "dev", "sec", "key", "relay:443", true, "Existing")
        val store = FakeStore(
            webAppUrl = "https://appassets.androidplatform.net/assets/web/index.html",
            computersJson = Json.encodeToString(listOf(existing)),
            draftsJson = """{"c1/s1":"keep-native"}""",
        )
        val vm = DshViewModel(store)
        assertTrue(vm.needsLegacyMigration)
        vm.route = Route.Scan

        // Corrupted outer JSON should still mark migration done cleanly without destroying native data
        vm.importLegacy("{not-json-at-all")
        assertTrue(store.nativeMigrationDone)
        assertFalse(vm.needsLegacyMigration)
        assertEquals(listOf("c1"), vm.computers.map { it.serverId })

        // Mixed valid/invalid computer items and invalid nested drafts string
        val partialComputers = obj(
            "bad" to obj("deviceId" to "only-id"),
            "c2" to obj("deviceId" to "d2", "deviceSecret" to "s2", "daemonPublicKeyB64" to "k2", "relayEndpoint" to "relay2:443", "useTls" to false),
        ).toString()
        val partialDrafts = obj(
            "bad-draft-entry" to "not-json-object",
            "c1" to obj("s1" to "stale-old", "s2" to "migrated-s2").toString(),
        )
        vm.importLegacy(obj("computers" to partialComputers, "drafts" to partialDrafts).toString())
        assertEquals(setOf("c1", "c2"), vm.computers.map { it.serverId }.toSet())
        val drafts = Json.parseToJsonElement(store.draftsJson).objectValue()
        assertEquals("keep-native", drafts.string("c1/s1"))
        assertEquals("migrated-s2", drafts.string("c1/s2"))
    }
    private class FakeStore(
        override var webAppUrl:String="",override var scheme:String="system",override var computersJson:String="[]",
        override var draftsJson:String="{}",override var catalogCacheJson:String="{}",override var selectedComputer:String="",override var nativeMigrationDone:Boolean=false,
        override val recoveryNotice:String=""
    ):DeviceStore { var legacyClearCalls=0; override fun clearLegacyHttpCredentials() {legacyClearCalls++} }
}
