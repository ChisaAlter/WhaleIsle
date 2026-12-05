package ai.deepseek.harness.mobile

import ai.deepseek.harness.mobile.remote.arrayValue
import ai.deepseek.harness.mobile.remote.obj
import ai.deepseek.harness.mobile.remote.string
import ai.deepseek.harness.mobile.ui.*
import ai.deepseek.harness.mobile.ui.theme.DshTheme
import android.app.Instrumentation
import android.content.Intent
import android.graphics.Bitmap
import android.view.Choreographer
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.InternalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import java.io.File
import java.io.FileOutputStream
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject

/** Full-screen Scheme A runtime verification across Chat, indented Drawer, Stepped Effort Sheet & Permission confirm. */
@OptIn(InternalComposeUiApi::class, ExperimentalComposeUiApi::class)
internal class NativeAnchoredMenuRegression(private val instrumentation: Instrumentation) {
    private val roots = mutableListOf<ViewRootForTest>()
    private val fullScreen = mutableStateOf(false)
    private val heightDp = mutableStateOf(360)
    private val actions = mutableListOf<NativeChatAction>()
    private val answerCalls = mutableListOf<Pair<List<JsonObject>, Boolean>>()
    private val editStarts = mutableListOf<Pair<Long, String>>()
    private var keyboardHides = 0
    private val keyboard = object : SoftwareKeyboardController {
        override fun show() = Unit
        override fun hide() { keyboardHides++ }
    }
    private val trace = StringBuilder()
    private lateinit var activity: ComponentActivity

    private fun initialState(): NativeChatState {
        val now = System.currentTimeMillis()
        val sessions = listOf(
            NativeSession("s1", "要求覆写探测文件", "F-APPR", running = false, readOnly = false, cwd = "C:/work/F-APPR", workspaceId = "ws1", updatedAtMs = now - 120_000L, pinned = true),
            NativeSession("s2", "核对 DshTokens 浅深色偏移", "F-APPR", running = false, readOnly = false, cwd = "C:/work/F-APPR", workspaceId = "ws1", updatedAtMs = now - 7_200_000L, unread = true),
            NativeSession("s3", "真机连接隧道联调", "wisle-android-e2e", running = false, readOnly = false, cwd = "C:/work/wisle-android-e2e", workspaceId = "ws2", updatedAtMs = now - 86_400_000L, unread = true),
            NativeSession("s4", "Diff Hunk 分块暂存协议验证", "wisle-android-e2e", running = true, readOnly = false, cwd = "C:/work/wisle-android-e2e", workspaceId = "ws2", updatedAtMs = now - 172_800_000L),
            NativeSession("s-arch", "旧版配色对照记录", "F-APPR", running = false, readOnly = true, cwd = "C:/work/F-APPR", workspaceId = "ws1", archived = true, updatedAtMs = now - 400_000_000L),
        )
        val rows = listOf(
            NativeRow("r1", "user", "请核对 DshTokens 浅深色语义偏移，并按方案 A 补充更细腻的卡片层次与 Diff 交互。", running = false, seq = 12L),
            NativeRow("r2", "reasoning", "对照 design-platform.css 双层明暗阶梯并校验单色开关对比。", running = false),
            NativeRow("r3", "tool", "pwsh · 完成", running = false, detail = "./gradlew :app:testDebugUnitTest -> exit 0"),
            NativeRow(
                id = "r4",
                role = "assistant",
                text = "已完成核对。现网深色模式下 `bgLayer1` 与 `cardFill` 明度过近，卡片容易融入画布。本次补丁做了三点关键细化：\n\n- 拉开浅色暖纸与深色暖炭的双层表面对比，补足顶部 `0.5dp` 光学高光\n- 保留 `WisleSwitch` 严格单色对比（浅色近黑、深色近白）\n- 将 Diff 页面重做为支持逐块暂存的卡片流",
                running = false,
            ),
            NativeRow(
                id = "r5",
                role = "meta",
                text = "色彩语义与分块暂存补丁\nDshTokens.kt +4 -2",
                running = false,
                metaKind = "turn_changes",
                changedFiles = listOf(NativeChangedFile("ui/theme/DshTokens.kt", additions = 4L, deletions = 2L)),
            ),
        )
        val models = listOf(
            NativeModelOption(
                provider = "deepseek",
                id = "deepseek-r1",
                label = "DeepSeek-R1",
                providerLabel = "DeepSeek Official",
                description = "深度推理与多步代码审阅",
                contextWindow = 128_000L,
                supportsImages = true,
                defaultEffort = "medium",
                efforts = listOf(
                    NativeModelEffort("low", "极速"),
                    NativeModelEffort("medium", "平衡"),
                    NativeModelEffort("high", "深度"),
                    NativeModelEffort("xhigh", "极限"),
                ),
            ),
            NativeModelOption(
                provider = "deepseek",
                id = "deepseek-v3",
                label = "DeepSeek-V3-0324",
                efforts = emptyList(),
                providerLabel = "DeepSeek Official",
                description = "快速响应与高频日常协同",
                contextWindow = 128_000L,
                supportsImages = false,
            ),
        )
        val perms = listOf(
            NativePermissionOption("read-only", "仅可查看", "仅读取文件与信息，不修改工作区"),
            NativePermissionOption("workspace-write", "工作区内修改", "允许读写当前工作区文件"),
            NativePermissionOption("auto", "自动审核", "智能识别低风险命令与目录操作"),
            NativePermissionOption("danger-full-access", "完全权限", "跳过审批直接执行修改与命令"),
        )
        return NativeChatState(
            sessionId = "s1",
            connected = true,
            hostName = "Ayase",
            transportLabel = "局域网直连",
            title = "要求覆写探测文件",
            sessions = sessions,
            rows = rows,
            draft = "",
            model = "deepseek-r1",
            modelCurrentProvider = "deepseek",
            modelCurrentId = "deepseek-r1",
            modelCurrentEffort = "medium",
            modelOptions = models,
            permission = "工作区内修改",
            permissionCurrent = "workspace-write",
            permissionOptions = perms,
            gitBranchSummary = "feat/android-v8",
            gitChangeCount = 2,
        )
    }

    fun run(): String = runBlocking {
        val oldCallback = withContext(Dispatchers.Main) {
            ViewRootForTest.onViewCreatedCallback.also { previous ->
                ViewRootForTest.onViewCreatedCallback = { root -> previous?.invoke(root); roots.add(root) }
            }
        }
        val stateHolder = mutableStateOf(initialState())
        val mentionFilesHolder = mutableStateOf(listOf("docs/guide.md", "mobile/android/"))
        val mentionSessionsHolder = mutableStateOf(
            listOf(
                NativeMentionSession(
                    sessionId = "s2",
                    label = "核对 DshTokens 浅深色偏移",
                    displayTitle = "核对 DshTokens 浅深色偏移",
                    cwd = "C:/work/F-APPR",
                    sameWorkspace = true,
                    mention = "@[核对 DshTokens 浅深色偏移](dsh-session:s2)",
                ),
            ),
        )
        val workspaces = listOf(
            NativeWorkspace("ws1", "F-APPR", "C:/work/F-APPR"),
            NativeWorkspace("ws2", "wisle-android-e2e", "C:/work/wisle-android-e2e"),
        )
        try {
            activity = instrumentation.startActivitySync(Intent().apply {
                setClassName(instrumentation.targetContext.packageName, ComponentActivity::class.java.name)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }) as ComponentActivity
            val prefs = MobilePreferences(activity.applicationContext)
            withContext(Dispatchers.Main) {
                activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN)
                activity.setContent {
                    DshTheme(false, "claude") {
                        CompositionLocalProvider(
                            LocalSoftwareKeyboardController provides keyboard,
                            LocalMobilePreferences provides prefs,
                        ) {
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopStart) {
                                val boxMod = if (fullScreen.value) Modifier.fillMaxSize()
                                else Modifier.width(360.dp).height(heightDp.value.dp)
                                Box(boxMod.testTag("fixture-chat")) {
                                    NativeChatScreen(
                                        state = stateHolder.value,
                                        workspaces = workspaces,
                                        onAction = { act ->
                                            actions.add(act)
                                            when (act.type) {
                                                "model" -> stateHolder.value = stateHolder.value.copy(
                                                    modelCurrentProvider = act.provider,
                                                    modelCurrentId = act.model,
                                                    modelCurrentEffort = act.reasoningEffort,
                                                )
                                                "permission" -> stateHolder.value = stateHolder.value.copy(
                                                    permissionCurrent = act.id,
                                                )
                                                "draft" -> stateHolder.value = stateHolder.value.copy(
                                                    draft = act.text,
                                                )
                                            }
                                        },
                                        onPanel = {},
                                        onWorkspaceMenu = {},
                                        onSessionMenu = {},
                                        onAttachment = {},
                                        onRemoveAttachment = {},
                                        onLeave = {},
                                        showConnectionNotice = false,
                                        applySystemBarInsets = true,
                                        mentionFiles = mentionFilesHolder.value,
                                        mentionSessions = mentionSessionsHolder.value,
                                        onAnswerQuestion = { ans, cancel ->
                                            answerCalls += ans to cancel
                                            stateHolder.value = stateHolder.value.copy(question = null)
                                        },
                                        onStartEditMessage = { seq, text ->
                                            editStarts += seq to text
                                            stateHolder.value = stateHolder.value.copy(
                                                editingMessageSeq = seq,
                                                editingOriginalText = stateHolder.value.draft,
                                                draft = text,
                                                nextPromptSuggestion = "",
                                            )
                                        },
                                        onCancelEditMessage = {
                                            stateHolder.value = stateHolder.value.copy(
                                                editingMessageSeq = null,
                                                draft = stateHolder.value.editingOriginalText,
                                                editingOriginalText = "",
                                            )
                                        },
                                        onRemoveFileAttachment = { idx ->
                                            stateHolder.value = stateHolder.value.copy(
                                                fileAttachments = stateHolder.value.fileAttachments.filterIndexed { i, _ -> i != idx },
                                            )
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // 1. Confirm 360dp portrait available height does NOT collapse permission label (<340dp rule)
            await("composer permission text at 360dp height") { textAny("工作区内") != null }
            trace.appendLine("PASS compactHeight(360dp): permission label remains visible")

            // Switch to fullScreen phone layout for high-res UI verification & screenshots
            main { fullScreen.value = true }
            await("artifact delivery card on full screen") { textAny("色彩语义与分块暂存补丁") != null }
            frames(4)
            val shotDir = File(activity.getExternalFilesDir(null), "verify").apply { mkdirs() }
            trace.appendLine("SHOT_DIR=${shotDir.absolutePath}")
            capture(File(shotDir, "05_chat_main.png"))

            // 2. Open Drawer -> Verify strict left tree indent -> Toggle Multiselect
            main { click(described("展开侧栏")!!) }
            await("drawer open with F-APPR and session row") {
                val dir = textAny("F-APPR")
                val row = textAny("要求覆写探测文件")
                dir != null && row != null && row.boundsInWindow.left > dir.boundsInWindow.left + 20f * density()
            }
            frames(4)
            main {
                val dir = textAny("F-APPR")!!
                val row = textAny("要求覆写探测文件")!!
                trace.appendLine("PASS treeIndent: dirLeft=${dir.boundsInWindow.left} rowTitleLeft=${row.boundsInWindow.left} density=${density()}")
            }
            capture(File(shotDir, "06_drawer_tree.png"))

            main { click(described("多选整理会话")!!) }
            await("multiselect bulk dock visible") { textAny("批量归档") != null }
            main { click(textAnyClickable("核对 DshTokens 浅深色偏移")!!) }
            await("selected count 1") { textAny("已选 1 条") != null }
            frames(3)
            capture(File(shotDir, "07_drawer_multiselect.png"))

            main { click(described("多选整理会话")!!) }
            await("multiselect closed cleanly") { textAny("批量归档") == null }
            main { click(described("收起侧栏")!!) }
            await("drawer closed") { (described("收起侧栏")?.boundsInWindow?.right ?: -1f) <= 1f }
            frames(3)

            // 3. Open Model Bottom Sheet -> Drill to Stepped Effort Track -> Apply High effort
            main { click(described("选择模型：")!!) }
            await("model bottom sheet open") { textAnyClickable("DeepSeek-R1") != null }
            main { click(textAnyClickable("DeepSeek-R1")!!) }
            await("stepped effort track visible") { textAny("推理思考强度") != null }
            main { click(described("深度")!!) }
            frames(3)
            main {
                val screenH = activity.window.decorView.height.toFloat()
                val applyBtn = textAnyClickable("应用 DeepSeek-R1 (深度)")!!
                val gapDp = (screenH - applyBtn.boundsInWindow.bottom) / density()
                check(gapDp >= 24f) { "Bottom sheet CTA too close to bottom edge: gapDp=$gapDp (bottom=${applyBtn.boundsInWindow.bottom} screenH=$screenH)" }
                trace.appendLine("PASS sheetInset: applyBtnGapDp=$gapDp")
            }
            capture(File(shotDir, "08_model_effort_sheet.png"))

            main { click(textAnyClickable("应用 DeepSeek-R1 (深度)")!!) }
            await("effort applied") {
                actions.any { it.type == "model" && it.model == "deepseek-r1" && it.reasoningEffort == "high" }
            }
            frames(3)
            trace.appendLine("PASS steppedEffort: applied high")

            // 4. Open Permission Bottom Sheet -> Trigger Full Access WisleCheckbox confirm dialog
            main { click(described("切换权限：")!!) }
            await("permission sheet open") { textAnyClickable("完全权限") != null }
            main { click(textAnyClickable("完全权限")!!) }
            await("danger confirm dialog open") { textAny("启用完全权限？") != null }
            main {
                val confirmBtn = textAnyClickable("确认启用")!!
                check(confirmBtn.config.getOrNull(SemanticsProperties.Disabled) != null) { "Confirm button must be disabled before WisleCheckbox ack" }
            }
            main { click(textContainsClickable("我了解完全权限")!!) }
            await("confirm button enabled after WisleCheckbox") {
                textAnyClickable("确认启用")?.config?.getOrNull(SemanticsProperties.Disabled) == null
            }
            frames(3)
            capture(File(shotDir, "09_perm_confirm.png"))

            main { click(textAnyClickable("确认启用")!!) }
            await("danger permission committed") {
                actions.any { it.type == "permission" && it.id == "danger-full-access" }
            }
            trace.appendLine("PASS permConfirm: WisleCheckbox gated danger-full-access cleanly")

            // 5. Wave 2 Drawer: Pinned section ("已置顶") + Unread indicator ("有新回复")
            main { click(described("展开侧栏")!!) }
            await("drawer pinned section and unread row visible") {
                (described("收起侧栏")?.boundsInWindow?.right ?: 0f) > 500f &&
                    textAny("已置顶") != null &&
                    nodes().any {
                        hasTextInSubtree(it, "核对 DshTokens 浅深色偏移") &&
                            it.config.getOrNull(SemanticsProperties.StateDescription) == "有新回复"
                    }
            }
            frames(12)
            capture(File(shotDir, "12_wave2_drawer_pinned_unread.png"))
            trace.appendLine("PASS wave2Drawer: pinned section and unread dot verified")
            main { click(described("收起侧栏")!!) }
            await("drawer closed after pinned check") { (described("收起侧栏")?.boundsInWindow?.right ?: -1f) <= 1f }
            frames(2)

            // 6. Wave 2 NativeQuestionCard: Multi-select WisleCheckbox + custom answer + submit
            main {
                stateHolder.value = stateHolder.value.copy(
                    question = NativeUserQuestion(
                        requestId = "qr-multi",
                        callId = "call-multi",
                        rpcId = "remote-event:multi",
                        sessionId = "s1",
                        continued = false,
                        questions = listOf(
                            NativeUserQuestionItem(
                                id = "q-release",
                                header = "发布检查",
                                question = "选择需要附带到发布的验收项：",
                                detail = "支持多选并与自定义说明共同提交。",
                                multiSelect = true,
                                options = listOf(
                                    NativeUserQuestionOption("实机 UI 截图", "emulator-5554 视觉检查"),
                                    NativeUserQuestionOption("真机守护进程 E2EE", "隔离 DshdRemote 联调"),
                                    NativeUserQuestionOption("Node 隧道单元测试", "白名单与 80ms 合并器"),
                                ),
                            ),
                        ),
                    ),
                )
            }
            await("multi-select question card visible") { textAnyClickable("提交回答") != null }
            main { click(textContainsClickable("实机 UI 截图")!!) }
            main { click(textContainsClickable("真机守护进程 E2EE")!!) }
            main { setText(editableField()!!, "补充：已完成 Android API 36 真机验证") }
            frames(3)
            capture(File(shotDir, "13_wave2_question_card.png"))
            main { click(textAnyClickable("提交回答")!!) }
            await("multi-select question submitted") { answerCalls.size == 1 }
            check(
                answerCalls.last().let { (ans, cancel) ->
                    !cancel && ans.size == 1 &&
                        ans[0]["selected"].arrayValue().map { it.toString().trim('"') } == listOf("实机 UI 截图", "真机守护进程 E2EE") &&
                        ans[0].string("custom") == "补充：已完成 Android API 36 真机验证"
                },
            ) { "Unexpected multi-select question payload: ${answerCalls.last()}" }
            trace.appendLine("PASS wave2Question: multi-select WisleCheckbox + custom answer verified")

            // 7. Wave 2 NativeQuestionCard: Markdown Plan Review ("批准执行计划" / "要求修改")
            main {
                stateHolder.value = stateHolder.value.copy(
                    question = NativeUserQuestion(
                        requestId = "qr-plan",
                        callId = "call-plan",
                        rpcId = "remote-event:plan",
                        sessionId = "s1",
                        continued = false,
                        questions = listOf(
                            NativeUserQuestionItem(
                                id = "q-plan",
                                question = "是否按以下计划执行 Wave 2 改造？",
                                detail = "## 核心改动\n- 扩展宿主机隧道白名单与 `conversation.next-prompt`\n- 启用 `sessionStatus/follow` 未读点与 `NativeQuestionCard`",
                                intent = NativeQuestionIntent(kind = "plan-review", approve = "Approve"),
                            ),
                        ),
                    ),
                )
            }
            await("plan-review card visible") {
                textAny("执行计划待审阅") != null &&
                    textAnyClickable("批准执行计划") != null &&
                    textAnyClickable("要求修改") != null
            }
            frames(3)
            capture(File(shotDir, "14_wave2_plan_review.png"))
            main { click(textAnyClickable("要求修改")!!) }
            await("plan-review cancel submitted") { answerCalls.size == 2 && answerCalls.last().second }
            trace.appendLine("PASS wave2PlanReview: Markdown plan review card and request-changes cancel verified")

            // 8. Wave 2 NativeQuestionCard: Permission Approval with "始终允许"
            main {
                stateHolder.value = stateHolder.value.copy(
                    question = NativeUserQuestion(
                        requestId = "qr-perm",
                        callId = "call-perm",
                        rpcId = "remote-event:perm",
                        sessionId = "s1",
                        continued = false,
                        questions = listOf(
                            NativeUserQuestionItem(
                                id = "q-perm",
                                question = "Allow write?",
                                intent = NativeQuestionIntent(
                                    kind = "approval",
                                    approve = "允许本次",
                                    reject = "拒绝",
                                    always = "始终允许",
                                    displayQuestion = "允许在工作区执行写入并自动放行同类命令？",
                                    displayDetail = "pwsh -Command ./gradlew :app:testDebugUnitTest",
                                    displayApprove = "允许一次",
                                ),
                            ),
                        ),
                    ),
                )
            }
            await("approval always card visible") {
                textAnyClickable("允许一次") != null &&
                    textAnyClickable("始终允许") != null &&
                    textAnyClickable("拒绝") != null
            }
            frames(3)
            capture(File(shotDir, "15_wave2_perm_always_approval.png"))
            main { click(textAnyClickable("始终允许")!!) }
            await("always-allow submitted") { answerCalls.size == 3 }
            check(
                answerCalls.last().let { (ans, cancel) ->
                    !cancel && ans.size == 1 && ans[0]["selected"].arrayValue().firstOrNull()?.toString()?.trim('"') == "始终允许"
                },
            ) { "Expected always-allow selection: ${answerCalls.last()}" }
            trace.appendLine("PASS wave2ApprovalAlways: once/always/reject card verified")

            // 9. Wave 2 Composer: Next-Prompt Pill, No Fake Mention Fallback, @ Session Ref, File Chip & Edit Banner
            main {
                stateHolder.value = stateHolder.value.copy(
                    draft = "",
                    editingMessageSeq = null,
                    nextPromptSuggestion = "继续核对暗色模式对比度",
                    fileAttachments = listOf(
                        NativeFileAttachment("rcpt-pdf-1", "design-spec.pdf", sizeBytes = 24_576L, uploading = false),
                    ),
                )
            }
            await("next-prompt suggestion pill & file chip visible") {
                described("建议追问：继续核对暗色模式对比度") != null &&
                    textAny("design-spec.pdf · 24 KB") != null
            }
            frames(3)
            capture(File(shotDir, "16a_wave2_next_prompt_pill.png"))

            // Verify @ mentions show NO fake hardcoded src/ or README.md when mentionFiles is empty
            main {
                mentionFilesHolder.value = emptyList()
                setText(editableField()!!, "@")
            }
            await("empty mention notice shown without fake entries") {
                textAny("当前工作区暂无可引用文件") != null &&
                    textAny("README.md") == null &&
                    textAny("src/") == null
            }

            // Restore real mention files, switch to "关联会话", pick canonical @[...](dsh-session:s2)
            main {
                mentionFilesHolder.value = listOf("docs/guide.md", "mobile/android/")
                click(textAnyClickable("关联会话")!!)
            }
            await("session mention candidate visible") { visibleTextAnyClickable("核对 DshTokens 浅深色偏移") != null }
            main { click(visibleTextAnyClickable("核对 DshTokens 浅深色偏移")!!) }
            await("canonical session mention inserted") {
                stateHolder.value.draft.contains("@[核对 DshTokens 浅深色偏移](dsh-session:s2)")
            }

            // Trigger latest user message "编辑" pill (while timeline already has r1 seq=12) & verify cancel/re-enter edit
            main {
                stateHolder.value = stateHolder.value.copy(draft = "前一条未发送草稿")
                click(described("编辑上一条消息")!!)
            }
            await("edit banner active with restored user row text") {
                stateHolder.value.editingMessageSeq == 12L &&
                    textAny("正在编辑上一条消息，发送将替换原回合内容") != null
            }
            main { click(textAnyClickable("取消编辑")!!) }
            await("edit cancelled and draft restored") {
                stateHolder.value.editingMessageSeq == null &&
                    stateHolder.value.draft == "前一条未发送草稿"
            }

            main {
                stateHolder.value = stateHolder.value.copy(
                    editingMessageSeq = 12L,
                    draft = "@[核对 DshTokens 浅深色偏移](dsh-session:s2) 修改对比度验证",
                    fileAttachments = listOf(
                        NativeFileAttachment("rcpt-pdf-1", "design-spec.pdf", sizeBytes = 24_576L, uploading = false),
                    ),
                )
            }
            await("final composer edit + mention + file chip ready") {
                textAny("正在编辑上一条消息，发送将替换原回合内容") != null &&
                    textAny("design-spec.pdf · 24 KB") != null
            }
            frames(3)
            capture(File(shotDir, "16_wave2_composer_edit_suggest_file.png"))
            trace.appendLine("PASS wave2Composer: next-prompt, empty-no-fake @, canonical session ref, file chip & edit banner verified")

            "PASS: Scheme A real Compose runtime verification\n$trace"
        } catch (error: Throwable) {
            throw AssertionError("${error.message}\n$trace", error)
        } finally {
            withContext(Dispatchers.Main) {
                if (::activity.isInitialized) activity.finish()
                ViewRootForTest.onViewCreatedCallback = oldCallback
            }
        }
    }

    private fun capture(outFile: File) {
        val bmp = instrumentation.uiAutomation.takeScreenshot()
            ?: error("uiAutomation.takeScreenshot returned null for ${outFile.name}")
        FileOutputStream(outFile).use { stream ->
            check(bmp.compress(Bitmap.CompressFormat.PNG, 100, stream)) { "PNG compress failed" }
        }
        bmp.recycle()
    }

    private suspend fun <T> main(block: () -> T): T = withContext(Dispatchers.Main) { block() }
    private suspend fun frames(count: Int) = repeat(count) {
        withContext(Dispatchers.Main) {
            suspendCancellableCoroutine { continuation ->
                Choreographer.getInstance().postFrameCallback { if (continuation.isActive) continuation.resume(Unit) }
            }
        }
    }

    private suspend fun await(label: String, predicate: () -> Boolean) {
        try {
            withTimeout(10_000) { while (!main(predicate)) delay(16) }
        } catch (error: Throwable) {
            throw AssertionError("Timed out waiting for $label", error)
        }
        frames(2)
        trace.appendLine("observed $label")
    }

    private fun nodes(): List<SemanticsNode> = roots.filter { it.view.isAttachedToWindow }.flatMap { root ->
        fun descend(node: SemanticsNode): List<SemanticsNode> = listOf(node) + node.children.flatMap(::descend)
        descend(root.semanticsOwner.rootSemanticsNode)
    }

    private fun described(value: String) = nodes().firstOrNull {
        it.config.getOrNull(SemanticsProperties.ContentDescription)?.any { desc -> desc.contains(value) } == true &&
            it.config.contains(SemanticsActions.OnClick)
    } ?: nodes().firstOrNull {
        it.config.getOrNull(SemanticsProperties.ContentDescription)?.any { desc -> desc.contains(value) } == true
    }

    private fun textAny(value: String) = nodes().firstOrNull {
        it.config.getOrNull(SemanticsProperties.Text)?.any { t -> t.text == value } == true
    }

    private fun textAnyClickable(value: String) = nodes().firstOrNull { node ->
        node.config.contains(SemanticsActions.OnClick) && hasTextInSubtree(node, value)
    }

    private fun visibleTextAnyClickable(value: String) = nodes().lastOrNull { node ->
        node.config.contains(SemanticsActions.OnClick) &&
            node.boundsInWindow.left >= 0f &&
            node.boundsInWindow.right > 1f &&
            hasTextInSubtree(node, value)
    }

    private fun textContainsClickable(fragment: String) = nodes().firstOrNull { node ->
        node.config.contains(SemanticsActions.OnClick) && hasTextContainingInSubtree(node, fragment)
    }

    private fun hasTextInSubtree(node: SemanticsNode, value: String): Boolean {
        if (node.config.getOrNull(SemanticsProperties.Text)?.any { it.text == value } == true) return true
        return node.children.any { hasTextInSubtree(it, value) }
    }

    private fun hasTextContainingInSubtree(node: SemanticsNode, fragment: String): Boolean {
        if (node.config.getOrNull(SemanticsProperties.Text)?.any { it.text.contains(fragment) } == true) return true
        return node.children.any { hasTextContainingInSubtree(it, fragment) }
    }

    private fun click(node: SemanticsNode) {
        check(node.config[SemanticsActions.OnClick].action?.invoke() == true) { "Visible control did not accept click" }
    }

    private fun editableField() = nodes().firstOrNull {
        it.config.contains(SemanticsActions.SetText) &&
            it.config.getOrNull(SemanticsProperties.ContentDescription)?.contains("消息") != true
    } ?: nodes().firstOrNull { it.config.contains(SemanticsActions.SetText) }

    private fun setText(node: SemanticsNode, value: String) {
        check(node.config[SemanticsActions.SetText].action?.invoke(AnnotatedString(value)) == true) {
            "Visible input field did not accept SetText($value)"
        }
    }

    private fun density() = roots.first { it.view.isAttachedToWindow }.density.density
}
