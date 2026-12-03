package ai.deepseek.harness.mobile.ui

import android.content.ComponentCallbacks2
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Base64

internal object NativeImageCache {
    private const val MAX_ENTRIES = 64
    private val cacheBytes: Int =
        (Runtime.getRuntime().maxMemory() / 12L)
            .toInt()
            .coerceIn(8 * 1024 * 1024, 48 * 1024 * 1024)

    private data class CacheEntry(val bitmap: ImageBitmap, val bytes: Int)

    private val lock = Any()
    private val entries = LinkedHashMap<String, CacheEntry>(MAX_ENTRIES + 1, 0.75f, true)
    private var totalBytes: Int = 0

    internal fun sha256Hex(data: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(data.toByteArray(StandardCharsets.UTF_8))
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            val v = b.toInt() and 0xFF
            sb.append(HEX_CHARS[v ushr 4])
            sb.append(HEX_CHARS[v and 0x0F])
        }
        return sb.toString()
    }

    private const val HEX_CHARS = "0123456789abcdef"

    internal fun cacheKey(image: NativeImage, maxEdge: Int): String =
        "${sha256Hex(image.data)}:${image.data.length}:$maxEdge"

    internal fun cacheCount(): Int = synchronized(lock) { entries.size }

    suspend fun loadDecoded(image: NativeImage, maxEdge: Int): ImageBitmap? {
        if (image.data.isEmpty()) return null
        val key = withContext(Dispatchers.Default) { cacheKey(image, maxEdge) }
        getDecoded(key)?.let { return it }
        val decoded = withContext(Dispatchers.Default) {
            runCatching { decodeWithExif(image.data, maxEdge) }.getOrNull()
        }
        if (decoded != null) {
            putDecoded(key, decoded)
        }
        return decoded
    }

    internal fun putDecoded(key: String, decoded: ImageBitmap) {
        val itemBytes = (decoded.width * decoded.height * 4).coerceAtLeast(1)
        synchronized(lock) {
            entries.remove(key)?.let { totalBytes -= it.bytes }
            if (itemBytes <= cacheBytes) {
                entries[key] = CacheEntry(decoded, itemBytes)
                totalBytes += itemBytes
            }
            evictToLimits(cacheBytes, MAX_ENTRIES)
        }
    }

    internal fun getDecoded(key: String): ImageBitmap? = synchronized(lock) {
        entries[key]?.bitmap
    }

    @Suppress("DEPRECATION")
    fun trimMemory(level: Int = ComponentCallbacks2.TRIM_MEMORY_MODERATE) {
        when {
            level >= ComponentCallbacks2.TRIM_MEMORY_MODERATE ||
                level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL -> clear()
            level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN ||
                level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW -> {
                synchronized(lock) {
                    evictToLimits(cacheBytes / 4, maxEntries = (entries.size / 2).coerceAtLeast(1))
                }
            }
            else -> {
                synchronized(lock) {
                    evictToLimits(cacheBytes / 2, maxEntries = MAX_ENTRIES)
                }
            }
        }
    }

    fun clear() {
        synchronized(lock) {
            entries.clear()
            totalBytes = 0
        }
    }

    private fun evictToLimits(maxBytes: Int, maxEntries: Int) {
        val it = entries.entries.iterator()
        while ((totalBytes > maxBytes || entries.size > maxEntries) && it.hasNext()) {
            val evicted = it.next()
            totalBytes -= evicted.value.bytes
            it.remove()
        }
        if (entries.isEmpty()) totalBytes = 0
    }

    private fun decodeWithExif(dataB64: String, maxEdge: Int): ImageBitmap? {
        val bytes = Base64.getDecoder().decode(dataB64)
        val orientation = runCatching {
            ExifInterface(ByteArrayInputStream(bytes))
                .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val longest = maxOf(bounds.outWidth, bounds.outHeight)
        if (longest <= 0) return null

        var sample = 1
        while (longest / (sample * 2) >= maxEdge) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        val raw = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: return null
        val oriented = rotateIfNeeded(raw, orientation)
        if (oriented !== raw) raw.recycle()
        return oriented.asImageBitmap()
    }

    private fun rotateIfNeeded(bitmap: Bitmap, orientation: Int): Bitmap {
        val matrix = Matrix()
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> {
                matrix.setRotate(180f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                matrix.setRotate(90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                matrix.setRotate(-90f)
                matrix.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    }
}
