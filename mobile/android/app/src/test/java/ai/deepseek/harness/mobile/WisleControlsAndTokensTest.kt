package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.obj
import ai.deepseek.harness.mobile.ui.PROSE_SCALE_STEPS
import ai.deepseek.harness.mobile.ui.buildUnifiedHunkPatch
import ai.deepseek.harness.mobile.ui.foldNativeHistory
import ai.deepseek.harness.mobile.ui.localizeTimelineError
import ai.deepseek.harness.mobile.ui.nearestProseScaleIndex
import ai.deepseek.harness.mobile.ui.theme.DshTokens
import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WisleControlsAndTokensTest {
    @Test fun warmPaperEditorialPalettesAvoidPureBlackAndKeepMonochromeSwitches() {
        val light = DshTokens.palette(dark = false, family = "claude")
        val dark = DshTokens.palette(dark = true, family = "claude")
        assertEquals(Color(0xFFFAF9F5), light.bgBase)
        assertEquals(Color(0xFF1E1D1B), dark.bgBase)
        assertNotEquals(Color.Black, dark.bgBase)
        assertNotEquals(light.bgBase, light.cardFill)
        assertNotEquals(dark.bgBase, dark.cardFill)
        // Strict monochrome WisleSwitch invariant across every palette family
        for (family in listOf("claude", "wisle", "slate")) {
            val l = DshTokens.palette(dark = false, family = family)
            val d = DshTokens.palette(dark = true, family = family)
            assertEquals(l.switchTrackChecked.red, l.switchTrackChecked.green, 0.05f)
            assertEquals(l.switchTrackChecked.green, l.switchTrackChecked.blue, 0.05f)
            assertEquals(d.switchTrackChecked.red, d.switchTrackChecked.green, 0.05f)
            assertEquals(d.switchTrackChecked.green, d.switchTrackChecked.blue, 0.05f)
        }
    }

    @Test fun proseScaleSnapsCleanlyToFourSteppedSizes() {
        assertEquals(4, PROSE_SCALE_STEPS.size)
        assertEquals(0, nearestProseScaleIndex(0.85f))
        assertEquals(1, nearestProseScaleIndex(1.0f))
        assertEquals(2, nearestProseScaleIndex(1.07f))
        assertEquals(3, nearestProseScaleIndex(1.30f))
    }

    @Test fun foldHistoryPopulatesSemanticMetaKindsAndChangedFiles() {
        val rows = foldNativeHistory(
            listOf(
                obj(
                    "seqStart" to 1,
                    "item" to obj(
                        "type" to "turn_changes",
                        "messageId" to "chg-1",
                        "changeSummary" to "更新主题配色",
                        "changedFiles" to listOf(
                            obj("path" to "src/Tokens.kt", "additions" to 14, "deletions" to 3),
                        ),
                    ),
                ),
                obj(
                    "seqStart" to 2,
                    "item" to obj(
                        "type" to "compaction",
                        "messageId" to "cmp-1",
                        "status" to "completed",
                    ),
                ),
                obj(
                    "seqStart" to 3,
                    "event" to obj(
                        "seq" to 3,
                        "type" to "turn/interrupt",
                        "data" to obj("id" to "int-1"),
                    ),
                ),
            ),
        )
        assertEquals("turn_changes", rows[0].metaKind)
        assertEquals(1, rows[0].changedFiles.size)
        assertEquals("src/Tokens.kt", rows[0].changedFiles.single().path)
        assertEquals(14L, rows[0].changedFiles.single().additions)
        assertEquals("compaction", rows[1].metaKind)
        assertEquals("stopped", rows[2].metaKind)
    }

    @Test fun buildUnifiedHunkPatchProducesValidPatchText() {
        val hunk = obj(
            "header" to "@@ -10,2 +10,2 @@",
            "lines" to listOf(
                obj("kind" to "context", "text" to "val a = 1"),
                obj("kind" to "del", "text" to "val b = 2"),
                obj("kind" to "add", "text" to "val b = 3"),
            ),
        )
        val patch = buildUnifiedHunkPatch("app/Demo.kt", hunk)
        assertEquals(
            "--- a/app/Demo.kt\n+++ b/app/Demo.kt\n@@ -10,2 +10,2 @@\n val a = 1\n-val b = 2\n+val b = 3\n",
            patch,
        )
    }

    @Test fun localizeTimelineErrorMapsCommonAccountAndQuotaErrors() {
        assertTrue(localizeTimelineError("HTTP 429 insufficient quota").contains("额度"))
        assertTrue(localizeTimelineError("Account not signed in").contains("登录"))
        assertTrue(localizeTimelineError("401 invalid_api_key").contains("未授权"))
    }
}
