package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.ui.NativeImage
import ai.deepseek.harness.mobile.ui.NativeImageCache
import android.content.ComponentCallbacks2
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.ImageBitmapConfig
import androidx.compose.ui.graphics.colorspace.ColorSpace
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class NativeImageCacheTest {
    private class StubImageBitmap(
        override val width: Int = 10,
        override val height: Int = 10,
    ) : ImageBitmap {
        override val colorSpace: ColorSpace = ColorSpaces.Srgb
        override val config: ImageBitmapConfig = ImageBitmapConfig.Argb8888
        override val hasAlpha: Boolean = true
        override fun prepareToDraw() {}
        override fun readPixels(
            buffer: IntArray,
            startX: Int,
            startY: Int,
            width: Int,
            height: Int,
            bufferOffset: Int,
            stride: Int,
        ) {}
    }

    @Before
    fun resetCache() {
        NativeImageCache.clear()
    }

    @Test
    fun sha256CacheKeyDistinguishesIdenticalPrefixSuffixLengthWithMiddleDifference() {
        val prefix = "A".repeat(40_000)
        val suffix = "Z".repeat(40_000)
        val imgA = NativeImage("image/png", "${prefix}1${suffix}")
        val imgB = NativeImage("image/png", "${prefix}2${suffix}")
        val keyA = NativeImageCache.cacheKey(imgA, 1024)
        val keyB = NativeImageCache.cacheKey(imgB, 1024)
        assertNotEquals(keyA, keyB)
        assertEquals(keyA, NativeImageCache.cacheKey(imgA, 1024))
        assertNotEquals(keyA, NativeImageCache.cacheKey(imgA, 512))
    }

    @Suppress("DEPRECATION")
    @Test
    fun cacheRespectsMaxEntriesAndTrimMemoryLevels() {
        for (i in 0 until 70) {
            NativeImageCache.putDecoded("k-$i", StubImageBitmap())
        }
        assertEquals(64, NativeImageCache.cacheCount())
        assertNull(NativeImageCache.getDecoded("k-0"))
        assertNotNull(NativeImageCache.getDecoded("k-69"))

        NativeImageCache.trimMemory(ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN)
        assertTrue(NativeImageCache.cacheCount() in 1..64)

        NativeImageCache.trimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL)
        assertEquals(0, NativeImageCache.cacheCount())

        NativeImageCache.putDecoded("k-final", StubImageBitmap())
        assertEquals(1, NativeImageCache.cacheCount())
        NativeImageCache.trimMemory(ComponentCallbacks2.TRIM_MEMORY_MODERATE)
        assertEquals(0, NativeImageCache.cacheCount())
    }
}
