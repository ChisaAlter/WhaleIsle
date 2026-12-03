package ai.deepseek.harness.mobile

import androidx.exifinterface.media.ExifInterface
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.file.Files

class NativeImagePickerTest {
    @Test
    fun cleanupOrphanCaptureFilesRemovesOnlyExpiredPhotosOutsideActiveFile() {
        val dir = Files.createTempDirectory("capture-cleanup-test").toFile()
        try {
            val now = 10_000_000L
            val expired = File(dir, "photo-old.jpg").apply {
                writeText("old")
                setLastModified(now - 3_600_001L)
            }
            val activeExpired = File(dir, "photo-active.jpg").apply {
                writeText("active")
                setLastModified(now - 7_200_000L)
            }
            val fresh = File(dir, "photo-fresh.jpg").apply {
                writeText("fresh")
                setLastModified(now - 1_000L)
            }
            val unrelated = File(dir, "keep.txt").apply {
                writeText("other")
                setLastModified(now - 9_000_000L)
            }

            val deleted = cleanupOrphanCaptureFiles(
                captureDir = dir,
                nowMs = now,
                maxAgeMs = 3_600_000L,
                activeFile = activeExpired,
            )

            assertEquals(1, deleted)
            assertFalse(expired.exists())
            assertTrue(activeExpired.exists())
            assertTrue(fresh.exists())
            assertTrue(unrelated.exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun decidePendingCaptureDeliveryWaitsUntilSessionRestoredAndMatchesOwner() {
        assertEquals(
            PendingCaptureDecision.WAIT,
            decidePendingCaptureDelivery("srv" to "s1", "srv" to ""),
        )
        assertEquals(
            PendingCaptureDecision.DELIVER,
            decidePendingCaptureDelivery("srv" to "s1", "srv" to "s1"),
        )
        assertEquals(
            PendingCaptureDecision.DELIVER,
            decidePendingCaptureDelivery("srv" to "", "srv" to "s2"),
        )
        assertEquals(
            PendingCaptureDecision.DISCARD,
            decidePendingCaptureDelivery("srv" to "s1", "srv" to "s2"),
        )
        assertEquals(
            PendingCaptureDecision.DISCARD,
            decidePendingCaptureDelivery("srv1" to "s1", "srv2" to "s1"),
        )
    }

    @Test
    fun targetDimensionsAndReencodePolicyScaleOversizedOrRotatedImagesAndSkipGifExif() {
        assertEquals(TargetImageSize(2048, 1024), computeTargetDimensions(4096, 2048))
        assertEquals(TargetImageSize(800, 600), computeTargetDimensions(800, 600))
        assertEquals(2, computeInSampleSize(4000, 3000, 1000, 1000))
        assertFalse(
            needsImageReencode(
                rawByteCount = 100_000,
                width = 640,
                height = 480,
                exifOrientation = ExifInterface.ORIENTATION_ROTATE_90,
                mediaType = "image/gif",
            ),
        )
        assertTrue(
            needsImageReencode(
                rawByteCount = 100_000,
                width = 640,
                height = 480,
                exifOrientation = ExifInterface.ORIENTATION_ROTATE_90,
                mediaType = "image/jpeg",
            ),
        )
        assertTrue(
            needsImageReencode(
                rawByteCount = IMAGE_MAX_RAW_PAYLOAD_BYTES + 1,
                width = 800,
                height = 600,
                exifOrientation = ExifInterface.ORIENTATION_NORMAL,
                mediaType = "image/png",
            ),
        )
    }
}
