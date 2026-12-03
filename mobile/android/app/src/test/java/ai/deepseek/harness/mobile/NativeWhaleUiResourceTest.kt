package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.obj
import ai.deepseek.harness.mobile.ui.resolveWhaleUiResource
import ai.deepseek.harness.mobile.ui.whaleUiHttpGetJson
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.*
import org.junit.Test

class NativeWhaleUiResourceTest {
    @Test
    fun wikiRejectsInvalidTitle() {
        val (emptyStatus, _) = resolveWhaleUiResource("/api/wiki", obj("title" to ""))
        assertEquals(400, emptyStatus)
        val (longStatus, _) = resolveWhaleUiResource("/api/wiki", obj("title" to "x".repeat(201)))
        assertEquals(400, longStatus)
        val (missingStatus, _) = resolveWhaleUiResource("/api/wiki", null)
        assertEquals(400, missingStatus)
    }

    @Test
    fun imageSearchRejectsInvalidQuery() {
        val (shortStatus, _) = resolveWhaleUiResource("/api/image-search", obj("q" to "a"))
        assertEquals(400, shortStatus)
        val (longStatus, _) = resolveWhaleUiResource("/api/image-search", obj("q" to "x".repeat(201)))
        assertEquals(400, longStatus)
    }

    @Test
    fun streetRouteRejectsInvalidCoordinates() {
        val (onePoint, _) = resolveWhaleUiResource("/api/street-route", obj("coords" to "10.0,20.0"))
        assertEquals(400, onePoint)
        val (nonNumeric, _) = resolveWhaleUiResource("/api/street-route", obj("coords" to "a,b;c,d"))
        assertEquals(400, nonNumeric)
        val (triplet, _) = resolveWhaleUiResource("/api/street-route", obj("coords" to "1,2,3;4,5,6"))
        assertEquals(400, triplet)
        val tooMany = (1..26).joinToString(";") { "$it,$it" }
        val (tooManyStatus, _) = resolveWhaleUiResource("/api/street-route", obj("coords" to tooMany))
        assertEquals(400, tooManyStatus)
    }

    @Test
    fun unknownPathReturns404() {
        val (status, body) = resolveWhaleUiResource("/api/nope", null)
        assertEquals(404, status)
        assertTrue(body.toString().contains("Unknown resource path"))
    }

    @Test
    fun failedResourcesAreReportedAndNotCached() {
        for ((path, query) in listOf(
            "/api/wiki" to obj("title" to "Whale failure regression"),
            "/api/image-search" to obj("q" to "Whale failure regression"),
        )) {
            var calls = 0
            val (failedStatus, failedBody) = resolveWhaleUiResource(path, query) {
                calls += 1
                throw java.io.IOException("Resource service returned HTTP 503")
            }
            assertEquals(502, failedStatus)
            assertTrue(failedBody.toString().contains("HTTP 503"))
            val (retryStatus, _) = resolveWhaleUiResource(path, query) {
                calls += 1
                obj()
            }
            assertEquals(200, retryStatus)
            assertTrue(calls >= 2)
            val callsAfterSuccess = calls
            val (cachedStatus, _) = resolveWhaleUiResource(path, query) {
                calls += 1
                throw java.io.IOException("cached success must not refetch")
            }
            assertEquals(200, cachedStatus)
            assertEquals(callsAfterSuccess, calls)
        }
    }

    @Test
    fun httpFailuresAndMalformedResponsesDoNotBecomeEmptySuccesses() {
        for ((code, body) in listOf(503 to "{}", 200 to "invalid JSON", 200 to "[]", 200 to "")) {
            val client = OkHttpClient.Builder().addInterceptor { chain ->
                Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
                    .code(code).message("fixture").body(body.toResponseBody()).build()
            }.build()
            assertThrows(Exception::class.java) {
                whaleUiHttpGetJson("https://resource.invalid/", client)
            }
        }
        val client = OkHttpClient.Builder().addInterceptor {
            throw java.io.IOException("fixture disconnected")
        }.build()
        assertThrows(java.io.IOException::class.java) {
            whaleUiHttpGetJson("https://resource.invalid/", client)
        }
    }

    @Test
    fun formStateLruEvictsOldestAndClearsByServerPrefix() {
        val srv1 = "srv-lru-test-1"
        val srv2 = "srv-lru-test-2"
        ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.clearForServer(srv1)
        ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.clearForServer(srv2)
        for (i in 0 until 70) {
            ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.putFormState("$srv1/s1", "item-$i", obj("i" to i))
        }
        assertNull(ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.getFormState("$srv1/s1", "item-0"))
        assertNotNull(ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.getFormState("$srv1/s1", "item-69"))
        ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.putFormState("$srv2/s1", "keep", obj("k" to 1))
        ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.clearForServer(srv1)
        assertNull(ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.getFormState("$srv1/s1", "item-69"))
        assertNotNull(ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.getFormState("$srv2/s1", "keep"))
        ai.deepseek.harness.mobile.ui.WhaleUiStateMemory.clearForServer(srv2)
    }

    @Test
    fun whaleBundleAllowlistIncludesMapLibreAndBootstrapInjectsInlineFavicon() {
        assertTrue(ai.deepseek.harness.mobile.ui.ALLOWED_WHALE_BUNDLES.contains("maplibre.js"))
        assertTrue(ai.deepseek.harness.mobile.ui.ALLOWED_WHALE_BUNDLES.contains("echarts-core.js"))
        assertFalse(ai.deepseek.harness.mobile.ui.ALLOWED_WHALE_BUNDLES.contains("../secret.js"))

        val injected = ai.deepseek.harness.mobile.ui.injectWhaleUiBootstrap(
            "<html><head><title>x</title></head><body><script src=\"app.js\"></script></body></html>",
            "inst-1",
        )
        assertTrue(injected.contains("""<link rel="icon" href="data:,">"""))
        assertTrue(injected.contains("window.name = \"whale-ui:\" + instanceId"))
    }

    @Suppress("DEPRECATION")
    @Test
    fun whaleUiMemoryTrimRespectsLevelsAndScopePrefixCleanup() {
        val mem = ai.deepseek.harness.mobile.ui.WhaleUiStateMemory
        mem.viewerHtmlCache["whale-ui/viewer.html"] = "<html></html>"
        mem.bundleBase64Cache["whale-ui/assets/a.js"] = "YQ=="
        mem.bundleBase64Cache["whale-ui/assets/b.js"] = "Yg=="
        mem.bundleBase64Cache["whale-ui/assets/c.js"] = "Yw=="
        mem.putFormState("srv/1:0/s1", "k1", obj("v" to 1))
        mem.putFormState("srv/1:1/s1", "k2", obj("v" to 2))

        mem.clearForScopePrefix("srv/1:0/")
        assertNull(mem.getFormState("srv/1:0/s1", "k1"))
        assertNotNull(mem.getFormState("srv/1:1/s1", "k2"))

        mem.trimMemory(android.content.ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN)
        assertEquals(2, mem.bundleBase64Cache.size())
        assertEquals(1, mem.viewerHtmlCache.size())

        mem.trimMemory(android.content.ComponentCallbacks2.TRIM_MEMORY_MODERATE)
        assertEquals(0, mem.viewerHtmlCache.size())
        assertEquals(0, mem.bundleBase64Cache.size())
        assertEquals(0, mem.assetBytesCache.size())
        mem.clearForScopePrefix("srv/1:1/")
    }
}
