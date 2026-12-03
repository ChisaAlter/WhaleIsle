package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.*
import org.junit.Assert.*
import org.junit.Test

class NativeChatStateTest {
    @Test fun sidebarGroupsPreserveWorkspaceOrderFilterEmptyGroupsAndKeepUnregisteredSessions() {
        val workspaces = listOf(
            NativeWorkspace("w2", "Second", "C:/two"),
            NativeWorkspace("w1", "", "C:\\first"),
            NativeWorkspace("empty", "Empty", "/empty"),
            NativeWorkspace("subonly", "SubOnly", "/subonly"),
        )
        val sessions = listOf(
            NativeSession("s1", "One", "", false, false, cwd = "C:\\first", workspaceId = "w1"),
            NativeSession("s2", "Two", "Second", true, false, cwd = "C:/two", workspaceId = "w2"),
            NativeSession("sub-1", "Child", "SubOnly", false, true, cwd = "/subonly", workspaceId = "subonly", origin = "subagent", parentSessionId = "s1"),
            NativeSession("sub-orphan", "Orphan", "SubOnly", false, true, cwd = "/subonly", workspaceId = "subonly", origin = "subagent", parentSessionId = "missing"),
            NativeSession("loose", "Loose", "", false, false, cwd = "/old/directory", workspaceId = "old"),
            NativeSession("scratch", "Scratch", "", false, false),
            NativeSession("archived", "Archived", "", false, true, workspaceId = "w1", archived = true),
        )
        val groups = nativeSessionGroups(workspaces, sessions)
        assertEquals(listOf("Second", "first", "directory", "无工作目录"), groups.map { it.title })
        assertEquals(listOf("s2", "s1", "sub-1", "loose", "scratch"), groups.flatMap { it.sessions }.map { it.id })
        assertTrue(groups.none { it.title == "Empty" || it.title == "SubOnly" })
        assertTrue(groups.flatMap { it.sessions }.none { it.id == "sub-orphan" })
        assertTrue(nativeSessionGroups(emptyList(), emptyList()).isEmpty())
    }
    private fun event(seq:Long,type:String,data:kotlinx.serialization.json.JsonObject=obj())=obj("event" to obj("seq" to seq,"type" to type,"data" to data))
    private fun user(seq:Long)=event(seq,"user/message",obj("id" to "user-$seq","source" to obj("kind" to "user"),"content" to listOf(obj("type" to "text","text" to "message-$seq"))))
    @Test fun olderPagesRemainVisibleBeyondTwoHundredRowsAndRefreshDeduplicatesOverlap() {
        val current=(21L..220L).map(::user)
        val loaded=mergeHistory((1L..25L).map(::user),current)
        val refreshed=mergeHistory(loaded,(180L..230L).map(::user)).sortedBy(::historySeq)
        val rows=foldNativeHistory(refreshed)
        assertEquals(230,rows.size); assertEquals("message-1",rows.first().text); assertEquals("message-230",rows.last().text)
    }
    @Test fun streamedReasoningAndTextAreReplacedByFinalMessageAndToolOutputRemainsVisible() {
        val events=listOf(event(1,"turn/start"),event(2,"assistant/chunk",obj("chunk" to obj("type" to "reasoning-delta","index" to 0,"text" to "thinking"))),
            event(3,"assistant/chunk",obj("chunk" to obj("type" to "text-delta","index" to 1,"text" to "partial"))))
        assertEquals(listOf("thinking","partial"),foldNativeHistory(events).map {it.text})
        assertTrue(foldNativeHistory(events).last().running)
        val completed=events+listOf(event(4,"assistant/message",obj("id" to "answer","message" to obj("content" to listOf(obj("type" to "text","text" to "final answer"))))),
            event(5,"tool/call",obj("callId" to "call","name" to "shell","arguments" to "pwd")),
            event(6,"tool/result",obj("message" to obj("source" to obj("callId" to "call"),"content" to listOf(obj("type" to "tool-result","content" to listOf(obj("type" to "text","text" to "C:/repo"))))))),
            event(7,"turn/end",obj("reason" to obj("kind" to "error","error" to obj("message" to "Provider disconnected")))))
        val rows=foldNativeHistory(completed)
        assertEquals(listOf("final answer","shell","Provider disconnected"),rows.map {it.text})
        assertTrue(rows[1].detail.contains("C:/repo")); assertTrue(rows.none {it.running})
    }
    @Test fun rawToolTextAndUserStoppedTurnsRemainDistinctFromFailures() {
        val events = listOf(event(1, "turn/start"),
            event(2, "tool/call", obj("callId" to "actual-tool", "name" to "pwsh", "arguments" to "Start-Sleep -Seconds 50")),
            event(3, "tool/result", obj("message" to obj("source" to obj("callId" to "actual-tool"), "content" to listOf(obj("type" to "text", "text" to "Error: tool call aborted"))))),
            event(4, "turn/end", obj("reason" to obj("kind" to "aborted", "reason" to obj("kind" to "user")))))
        val rows = foldNativeHistory(events)
        assertTrue(rows.first().detail.contains("Error: tool call aborted"))
        assertEquals("meta", rows.last().role)
        assertEquals("已停止", rows.last().text)
        assertTrue(rows.none { it.running || it.role == "error" })
        val failed = foldNativeHistory(listOf(event(5, "turn/end", obj("reason" to obj("kind" to "error", "error" to obj("message" to "Provider disconnected"))))))
        assertEquals("error", failed.single().role)
        assertEquals("Provider disconnected", failed.single().text)
    }
    @Test fun durableImagesInRawAndProjectedHistoryResolveOncePerAttachment() = kotlinx.coroutines.runBlocking {
        val image = obj("type" to "image", "attachment" to obj("attachmentId" to "sha256:test-image", "mediaType" to "image/png"))
        val rows = foldNativeHistory(listOf(event(1, "user/message", obj("id" to "raw", "source" to obj("kind" to "user"), "content" to listOf(image))),
            obj("seqStart" to 2, "item" to obj("type" to "assistant_message", "messageId" to "projected", "content" to listOf(image)))))
        assertEquals(listOf("sha256:test-image", "sha256:test-image"), rows.flatMap { it.images }.map { it.attachmentId })
        val reads = mutableListOf<String>()
        val loaded = resolveHistoryImages(rows) { id ->
            reads += id
            obj("attachment" to obj("attachmentId" to id, "mediaType" to "image/png"), "data" to "image-bytes")
        }
        assertEquals(listOf("sha256:test-image"), reads)
        assertTrue(loaded.flatMap { it.images }.all { it.data == "image-bytes" && it.mediaType == "image/png" })
    }
    @Test fun failedImageDoesNotDiscardAnotherImageAndResolutionPublishesEachResult() = kotlinx.coroutines.runBlocking {
        val rows = listOf(NativeRow("images", "user", "", false, listOf(NativeImage("image/png", "", "bad"), NativeImage("image/png", "", "good"))))
        val published = mutableListOf<NativeImage>()
        val loaded = resolveHistoryImages(rows, { published += it }) { id ->
            if (id == "bad") error("Image bytes missing")
            obj("attachment" to obj("attachmentId" to id, "mediaType" to "image/png"), "data" to "image-bytes")
        }
        assertEquals(listOf("bad", "good"), published.map { it.attachmentId })
        assertEquals("Image bytes missing", loaded.single().images[0].error)
        assertEquals("image-bytes", loaded.single().images[1].data)
        val readAgain = resolveHistoryImages(loaded) { error("completed images must not be fetched again") }
        assertEquals(loaded, readAgain)
    }
    @Test fun historyImageCancellationStopsBeforeTheNextImageAndIsNotRenderedAsFailure() = kotlinx.coroutines.runBlocking {
        val rows = listOf(NativeRow("images", "user", "", false, listOf(NativeImage("image/png", "", "first"), NativeImage("image/png", "", "second"))))
        val reads = mutableListOf<String>()
        val published = mutableListOf<NativeImage>()
        val canceled = kotlinx.coroutines.CancellationException("session switched")
        try {
            resolveHistoryImages(rows, { published += it }) { id -> reads += id; throw canceled }
            fail("image cancellation was swallowed")
        } catch (failure: kotlinx.coroutines.CancellationException) { assertSame(canceled, failure) }
        assertEquals(listOf("first"), reads)
        assertTrue(published.isEmpty())
    }
    @Test fun historyApprovalsResolveIndividuallyAndProjectedItemsHaveStableIds() {
        val pending=listOf(event(1,"approval/asked",obj("id" to "a","toolName" to "shell","reason" to "rm file")),
            event(2,"approval/asked",obj("id" to "b","toolName" to "write")),event(3,"approval/decided",obj("id" to "a")))
        assertEquals(listOf("b"),historyApprovals(pending).map {it.id})
        val rows=foldNativeHistory(listOf(obj("seqStart" to 0,"item" to obj("type" to "user_message","messageId" to "u","text" to "native")),
            obj("seqStart" to 2,"item" to obj("type" to "todo","items" to listOf(obj("text" to "Ship","completed" to true))))))
        assertEquals("u",rows.first().id); assertEquals("✓ Ship",rows.last().text)
    }
    @Test fun renderUiToolCallAndResultPopulateWhaleUiPayloadAndStayOutsideTurnProcess() {
        val callEvents = listOf(
            event(1, "turn/start"),
            event(2, "assistant/message", obj("id" to "m1", "message" to obj("content" to listOf(obj("type" to "reasoning", "text" to "planning"))))),
            event(3, "tool/call", obj("callId" to "bash-1", "name" to "shell", "arguments" to obj("command" to "ls"))),
            event(4, "tool/call", obj(
                "callId" to "ui-1",
                "name" to "render_ui",
                "arguments" to obj("program" to "root = Stack([Title(\"部署面板\")])"),
            )),
        )
        val streamingRows = buildNativeChatRows(callEvents)
        val uiRowStreaming = streamingRows.last()
        assertNotNull(uiRowStreaming.whaleUi)
        assertEquals("tool:ui-1", uiRowStreaming.whaleUi?.instanceKey)
        assertEquals("部署面板", uiRowStreaming.whaleUi?.title)
        assertTrue(uiRowStreaming.whaleUi?.streaming == true)

        val completedEvents = callEvents + listOf(
            event(5, "tool/result", obj(
                "callId" to "ui-1",
                "meta" to obj(
                    "whaleUi" to obj(
                        "title" to "生产环境部署面板",
                        "language" to "whale-ui",
                        "program" to "root = Stack([Title(\"生产环境部署面板\"), Text(\"就绪\")])",
                    ),
                ),
                "message" to obj(
                    "source" to obj("callId" to "ui-1", "name" to "render_ui"),
                    "content" to listOf(obj("type" to "text", "text" to "Rendered UI")),
                ),
            )),
            event(6, "turn/end", obj("reason" to obj("kind" to "complete"))),
        )
        val finalRows = buildNativeChatRows(completedEvents)
        val uiRowFinal = finalRows.last()
        assertEquals("生产环境部署面板", uiRowFinal.whaleUi?.title)
        assertEquals("root = Stack([Title(\"生产环境部署面板\"), Text(\"就绪\")])", uiRowFinal.whaleUi?.program)
        assertFalse(uiRowFinal.whaleUi?.streaming ?: true)

        val displayItems = groupNativeDisplayItems(finalRows)
        assertEquals(2, displayItems.size)
        assertTrue(displayItems[0] is DisplayItem.TurnProcess)
        assertEquals(2, (displayItems[0] as DisplayItem.TurnProcess).rows.size)
        assertTrue(displayItems[1] is DisplayItem.SingleRow)
        assertEquals("ui-1", (displayItems[1] as DisplayItem.SingleRow).row.id)
    }

    @Test fun agentMessageSourceKindIsRenderedWithSenderAttribution() {
        val rows = foldNativeHistory(
            listOf(
                event(
                    1,
                    "user/message",
                    obj(
                        "id" to "agent-msg-1",
                        "source" to obj("kind" to "agent-message", "senderName" to "Researcher"),
                        "content" to listOf(obj("type" to "text", "text" to "已核查完成")),
                    ),
                ),
            ),
        )
        assertEquals(1, rows.size)
        assertEquals("agent", rows[0].role)
        assertEquals("来自 Researcher：已核查完成", rows[0].text)
    }
}
