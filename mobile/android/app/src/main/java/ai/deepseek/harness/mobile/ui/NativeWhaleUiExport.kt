package ai.deepseek.harness.mobile.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

private const val MAX_WHALE_EXPORT_FILES = 10

internal fun openExternalWhaleUiUrl(
    context: Context,
    rawUrl: String,
    onNotify: ((String) -> Unit)? = null,
) {
    val uri = runCatching { Uri.parse(rawUrl.trim()) }.getOrNull() ?: return
    val scheme = uri.scheme?.lowercase() ?: return
    if (scheme !in setOf("http", "https")) {
        onNotify?.invoke("链接不是可打开的网页")
        return
    }
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
        onNotify?.invoke("未找到可打开链接的应用")
    }
}

internal suspend fun shareWhaleUiDownload(
    context: Context,
    filename: String,
    mimeType: String,
    content: String,
    encoding: String,
    onNotify: ((String) -> Unit)? = null,
) {
    try {
        val (safeName, file) = withContext(Dispatchers.IO) {
            val cleanName = filename.substringAfterLast('/').substringAfterLast('\\')
                .replace(Regex("""[^a-zA-Z0-9._-]"""), "_")
                .ifBlank { "whale-ui-export.txt" }
            val bytes = when {
                encoding == "base64" -> Base64.decode(content, Base64.DEFAULT)
                content.startsWith("data:") && content.contains(",") -> {
                    val header = content.substringBefore(',')
                    val payload = content.substringAfter(',')
                    if (header.endsWith(";base64", ignoreCase = true)) {
                        Base64.decode(payload, Base64.DEFAULT)
                    } else {
                        Uri.decode(payload).toByteArray(Charsets.UTF_8)
                    }
                }
                else -> content.toByteArray(Charsets.UTF_8)
            }
            val dir = File(context.cacheDir, "whale-ui-exports").apply { mkdirs() }
            pruneOldExports(dir, MAX_WHALE_EXPORT_FILES - 1)
            val outFile = File(dir, cleanName)
            outFile.writeBytes(bytes)
            cleanName to outFile
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.native-capture", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mimeType.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(Intent.createChooser(intent, safeName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (error: Exception) {
        if (error is CancellationException) throw error
        onNotify?.invoke(error.message ?: "导出文件失败")
    }
}

private fun pruneOldExports(dir: File, keepCount: Int) {
    val existing = dir.listFiles()?.sortedBy { it.lastModified() }.orEmpty()
    val excess = existing.size - keepCount
    if (excess <= 0) return
    for (i in 0 until excess) {
        runCatching { existing[i].delete() }
    }
}
