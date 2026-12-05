package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.ui.NativeImage
import android.Manifest
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Base64

internal const val IMAGE_PICK_MAX_INPUT_BYTES: Int = 10 * 1024 * 1024
internal const val IMAGE_MAX_RAW_PAYLOAD_BYTES: Int = 2_200_000
internal const val IMAGE_MAX_EDGE_PX: Int = 2048

internal data class TargetImageSize(
    val width: Int,
    val height: Int,
)

internal fun computeTargetDimensions(
    width: Int,
    height: Int,
    maxEdge: Int = IMAGE_MAX_EDGE_PX,
): TargetImageSize {
    if (width <= 0 || height <= 0 || maxEdge <= 0) return TargetImageSize(width.coerceAtLeast(1), height.coerceAtLeast(1))
    val longest = maxOf(width, height)
    if (longest <= maxEdge) return TargetImageSize(width, height)
    val scale = maxEdge.toDouble() / longest.toDouble()
    return TargetImageSize(
        width = (width * scale).toInt().coerceAtLeast(1),
        height = (height * scale).toInt().coerceAtLeast(1),
    )
}

internal fun computeInSampleSize(
    srcWidth: Int,
    srcHeight: Int,
    reqWidth: Int,
    reqHeight: Int,
): Int {
    var inSampleSize = 1
    if (srcHeight > reqHeight || srcWidth > reqWidth) {
        var halfHeight = srcHeight / 2
        var halfWidth = srcWidth / 2
        while (halfHeight / inSampleSize >= reqHeight && halfWidth / inSampleSize >= reqWidth) {
            inSampleSize *= 2
        }
    }
    return inSampleSize.coerceAtLeast(1)
}

internal fun needsImageReencode(
    rawByteCount: Int,
    width: Int,
    height: Int,
    exifOrientation: Int,
    mediaType: String,
    maxRawBytes: Int = IMAGE_MAX_RAW_PAYLOAD_BYTES,
    maxEdge: Int = IMAGE_MAX_EDGE_PX,
): Boolean {
    if (rawByteCount > maxRawBytes) return true
    if (maxOf(width, height) > maxEdge) return true
    if (mediaType != "image/gif" &&
        exifOrientation != ExifInterface.ORIENTATION_UNDEFINED &&
        exifOrientation != ExifInterface.ORIENTATION_NORMAL
    ) {
        return true
    }
    return false
}

internal fun processPickedImageBytes(rawBytes: ByteArray, mediaType: String): NativeImage {
    val orientation = if (mediaType == "image/gif") {
        ExifInterface.ORIENTATION_NORMAL
    } else {
        runCatching {
            ExifInterface(ByteArrayInputStream(rawBytes))
                .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
    val srcWidth = bounds.outWidth
    val srcHeight = bounds.outHeight
    require(srcWidth > 0 && srcHeight > 0) { "无法解析所选图片" }

    if (mediaType == "image/gif" && rawBytes.size <= IMAGE_MAX_RAW_PAYLOAD_BYTES) {
        return NativeImage(mediaType, Base64.getEncoder().encodeToString(rawBytes))
    }

    if (!needsImageReencode(rawBytes.size, srcWidth, srcHeight, orientation, mediaType)) {
        return NativeImage(mediaType, Base64.getEncoder().encodeToString(rawBytes))
    }

    val target = computeTargetDimensions(srcWidth, srcHeight, IMAGE_MAX_EDGE_PX)
    val decodeOpts = BitmapFactory.Options().apply {
        inSampleSize = computeInSampleSize(srcWidth, srcHeight, target.width, target.height)
    }
    val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, decodeOpts)
        ?: error("图片解码失败")
    var working: Bitmap = applyExifTransform(decoded, orientation)
    if (working !== decoded) decoded.recycle()

    val scaledTarget = computeTargetDimensions(working.width, working.height, IMAGE_MAX_EDGE_PX)
    if (working.width != scaledTarget.width || working.height != scaledTarget.height) {
        val scaled = Bitmap.createScaledBitmap(working, scaledTarget.width, scaledTarget.height, true)
        if (scaled !== working) {
            working.recycle()
            working = scaled
        }
    }

    return try {
        val encoded = compressBitmapWithinBudget(working)
        NativeImage("image/jpeg", Base64.getEncoder().encodeToString(encoded))
    } finally {
        working.recycle()
    }
}

private fun applyExifTransform(bitmap: Bitmap, orientation: Int): Bitmap {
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

private fun compressBitmapWithinBudget(bitmap: Bitmap): ByteArray {
    var current = bitmap
    var ownsCurrent = false
    val qualities = intArrayOf(85, 75, 65, 55)
    try {
        for (attempt in 0..2) {
            for (quality in qualities) {
                val out = ByteArrayOutputStream()
                current.compress(Bitmap.CompressFormat.JPEG, quality, out)
                val candidate = out.toByteArray()
                if (candidate.size <= IMAGE_MAX_RAW_PAYLOAD_BYTES) {
                    return candidate
                }
            }
            val nextW = (current.width * 0.72f).toInt().coerceAtLeast(256)
            val nextH = (current.height * 0.72f).toInt().coerceAtLeast(256)
            if (nextW == current.width && nextH == current.height) break
            val shrunk = Bitmap.createScaledBitmap(current, nextW, nextH, true)
            if (ownsCurrent && shrunk !== current) current.recycle()
            current = shrunk
            ownsCurrent = true
        }
        val fallbackOut = ByteArrayOutputStream()
        current.compress(Bitmap.CompressFormat.JPEG, 50, fallbackOut)
        val result = fallbackOut.toByteArray()
        require(result.size <= IMAGE_MAX_RAW_PAYLOAD_BYTES) { "图片压缩后仍超过传输上限，请选择更小的图片" }
        return result
    } finally {
        if (ownsCurrent && current !== bitmap) current.recycle()
    }
}

internal fun cleanupOrphanCaptureFiles(
    captureDir: File,
    nowMs: Long = System.currentTimeMillis(),
    maxAgeMs: Long = 60 * 60 * 1_000L,
    activeFile: File? = null,
): Int {
    if (!captureDir.isDirectory) return 0
    val activeCanonical = runCatching { activeFile?.canonicalFile }.getOrNull()
    var removed = 0
    val children = captureDir.listFiles() ?: return 0
    for (file in children) {
        if (!file.isFile) continue
        if (!file.name.startsWith("photo-") || !file.name.endsWith(".jpg")) continue
        val canonical = runCatching { file.canonicalFile }.getOrNull() ?: continue
        if (activeCanonical != null && canonical == activeCanonical) continue
        if (nowMs - file.lastModified() >= maxAgeMs && file.delete()) {
            removed++
        }
    }
    return removed
}

internal enum class PendingCaptureDecision { WAIT, DELIVER, DISCARD }

internal fun decidePendingCaptureDelivery(
    pendingOwner: Pair<String, String>,
    liveOwner: Pair<String, String>,
): PendingCaptureDecision {
    if (liveOwner.second.isBlank()) return PendingCaptureDecision.WAIT
    val serverMatches = pendingOwner.first.isBlank() || pendingOwner.first == liveOwner.first
    val sessionMatches = pendingOwner.second.isBlank() || pendingOwner.second == liveOwner.second
    return if (serverMatches && sessionMatches) PendingCaptureDecision.DELIVER else PendingCaptureDecision.DISCARD
}

class NativeCaptureProvider : FileProvider()

internal class NativeImagePicker(
    private val activity: ComponentActivity,
    private val currentOwner: () -> Pair<String, String>,
    private val onImage: (String, String, NativeImage) -> Unit,
    private val onError: (String) -> Unit,
    private val onFile: (String, String, String, ByteArray) -> Unit = { _, _, _, _ -> },
) {
    private var owner: Pair<String, String>? = null
    private var fileOwner: Pair<String, String>? = null
    private var captureFile: File? = null
    private var pendingCaptureUri: Uri? = null
    private var pendingCaptureOwner: Pair<String, String>? = null
    private var pendingCaptureFile: File? = null
    private val gallery = activity.registerForActivityResult(ActivityResultContracts.GetContent()) { uri -> consume(uri) }
    private val documentPicker = activity.registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> consumeDocument(uri) }
    private val camera = activity.registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = captureFile?.let { FileProvider.getUriForFile(activity, "${activity.packageName}.native-capture", it) }
        consume(if (ok) uri else null)
    }
    private val permission = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted && owner == currentOwner()) launchCamera() else { owner = null; if (!granted) onError("相机权限未开启，可从相册添加图片") }
    }

    init {
        activity.lifecycleScope.launch(Dispatchers.IO) {
            cleanupOrphanCaptureFiles(File(activity.cacheDir, "capture"), activeFile = captureFile ?: pendingCaptureFile)
        }
    }

    private fun validatedCaptureFile(path: String?): File? = path?.let { raw ->
        runCatching {
            val file = File(raw).canonicalFile
            val directory = File(activity.cacheDir, "capture").canonicalFile
            file.takeIf { it.parentFile == directory }
        }.getOrNull()
    }

    fun saveState(state: Bundle) {
        owner?.let { state.putString("mediaServer", it.first); state.putString("mediaSession", it.second) }
        captureFile?.let { state.putString("mediaCapture", it.absolutePath) }
        pendingCaptureUri?.let { state.putString("mediaPendingUri", it.toString()) }
        pendingCaptureOwner?.let { state.putString("mediaPendingServer", it.first); state.putString("mediaPendingSession", it.second) }
        pendingCaptureFile?.let { state.putString("mediaPendingCapture", it.absolutePath) }
    }
    fun restoreState(state: Bundle?) {
        if (state == null) return
        state.getString("mediaServer")?.let { server ->
            owner = server to state.getString("mediaSession").orEmpty()
            captureFile = validatedCaptureFile(state.getString("mediaCapture"))
        }
        state.getString("mediaPendingUri")?.let { rawUri ->
            pendingCaptureUri = runCatching { Uri.parse(rawUri) }.getOrNull()
            pendingCaptureOwner = state.getString("mediaPendingServer").orEmpty() to state.getString("mediaPendingSession").orEmpty()
            pendingCaptureFile = validatedCaptureFile(state.getString("mediaPendingCapture"))
        }
    }
    fun selectGallery() { owner = currentOwner(); gallery.launch("image/*") }
    fun selectFile() { fileOwner = currentOwner(); documentPicker.launch(arrayOf("*/*")) }
    fun takePhoto() {
        owner = currentOwner()
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) launchCamera()
        else permission.launch(Manifest.permission.CAMERA)
    }
    fun onOwnerAvailable() {
        val uri = pendingCaptureUri ?: return
        val pendingOwner = pendingCaptureOwner ?: return
        val liveOwner = currentOwner()
        when (decidePendingCaptureDelivery(pendingOwner, liveOwner)) {
            PendingCaptureDecision.WAIT -> Unit
            PendingCaptureDecision.DELIVER -> {
                val file = pendingCaptureFile
                val targetOwner = (pendingOwner.first.ifBlank { liveOwner.first }) to (pendingOwner.second.ifBlank { liveOwner.second })
                pendingCaptureUri = null; pendingCaptureOwner = null; pendingCaptureFile = null
                deliverUri(targetOwner, uri, file)
            }
            PendingCaptureDecision.DISCARD -> {
                val file = pendingCaptureFile
                pendingCaptureUri = null; pendingCaptureOwner = null; pendingCaptureFile = null
                file?.delete()
            }
        }
    }
    private fun launchCamera() {
        val directory = File(activity.cacheDir, "capture").apply { mkdirs() }
        val file = File.createTempFile("photo-", ".jpg", directory)
        captureFile = file
        camera.launch(FileProvider.getUriForFile(activity, "${activity.packageName}.native-capture", file))
    }
    private fun consume(uri: Uri?) {
        val requestOwner = owner
        val file = captureFile
        owner = null; captureFile = null
        if (uri == null || requestOwner == null) { file?.delete(); return }
        val liveOwner = currentOwner()
        if (liveOwner.second.isBlank()) {
            pendingCaptureFile?.takeIf { it !== file }?.delete()
            pendingCaptureUri = uri
            pendingCaptureOwner = requestOwner
            pendingCaptureFile = file
            return
        }
        deliverUri(requestOwner, uri, file)
    }
    private fun deliverUri(requestOwner: Pair<String, String>, uri: Uri, file: File?) {
        activity.lifecycleScope.launch {
            try {
                val image = withContext(Dispatchers.IO) {
                    val type = activity.contentResolver.getType(uri) ?: "image/jpeg"
                    require(type in setOf("image/png", "image/jpeg", "image/webp", "image/gif")) { "此图片格式不受支持" }
                    val bytes = activity.contentResolver.openInputStream(uri)?.use { stream ->
                        val output = ByteArrayOutputStream()
                        val buffer = ByteArray(8192)
                        while (true) {
                            val count = stream.read(buffer)
                            if (count < 0) break
                            require(output.size() + count <= IMAGE_PICK_MAX_INPUT_BYTES) { "图片超过 10 MB" }
                            output.write(buffer, 0, count)
                        }
                        output.toByteArray()
                    } ?: error("无法读取图片")
                    processPickedImageBytes(bytes, type)
                }
                if (requestOwner == currentOwner()) onImage(requestOwner.first, requestOwner.second, image)
            } catch (error: Exception) { if (requestOwner == currentOwner()) onError(error.message ?: "读取图片失败") }
            finally { file?.delete() }
        }
    }
    private fun consumeDocument(uri: Uri?) {
        val requestOwner = fileOwner
        fileOwner = null
        if (uri == null || requestOwner == null || requestOwner != currentOwner()) return
        activity.lifecycleScope.launch {
            try {
                val (fileName, bytes) = withContext(Dispatchers.IO) {
                    val resolvedName = runCatching {
                        activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                            val col = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            if (col >= 0 && cursor.moveToFirst()) cursor.getString(col).orEmpty() else ""
                        }.orEmpty()
                    }.getOrDefault("").ifBlank {
                        uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { "attachment" } ?: "attachment"
                    }
                    val data = activity.contentResolver.openInputStream(uri)?.use { stream ->
                        val output = ByteArrayOutputStream()
                        val buffer = ByteArray(8192)
                        while (true) {
                            val count = stream.read(buffer)
                            if (count < 0) break
                            require(output.size() + count <= IMAGE_PICK_MAX_INPUT_BYTES) { "文件大小超过 10 MB 上限" }
                            output.write(buffer, 0, count)
                        }
                        output.toByteArray()
                    } ?: error("无法读取所选文件")
                    require(data.isNotEmpty()) { "不能上传空文件" }
                    resolvedName to data
                }
                if (requestOwner == currentOwner()) onFile(requestOwner.first, requestOwner.second, fileName, bytes)
            } catch (error: Exception) {
                if (requestOwner == currentOwner()) onError(error.message ?: "读取文件失败")
            }
        }
    }
}
