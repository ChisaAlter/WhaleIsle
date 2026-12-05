package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.DshViewModel
import ai.deepseek.harness.mobile.remote.*
import ai.deepseek.harness.mobile.ui.theme.dsh
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.*

@Composable
internal fun NativeDesktopScreen(vm: DshViewModel) {
    val controller = vm.desktop
    val state = controller.state
    val colors = dsh()
    val keyboard = LocalSoftwareKeyboardController.current
    val density = androidx.compose.ui.platform.LocalDensity.current
    val imeInsets = WindowInsets.ime
    val ime by remember(imeInsets, density) { derivedStateOf { imeInsets.getBottom(density) > 0 } }
    val available = !state.busy && !vm.chat.offline && !vm.chat.loading
    val title = when (state.section) {
        "files" -> "文件"
        "diff" -> "更改"
        "mcp" -> "MCP 服务器"
        "skills" -> "技能"
        "plugins" -> "插件"
        "settings" -> "电脑设置与供应商"
        "account" -> "DeepSeek 账号"
        else -> "电脑功能"
    }
    fun back() {
        if (ime) {
            keyboard?.hide()
        } else if (state.detail.isNotEmpty()) {
            controller.dismissDetail()
        } else {
            val ret = vm.desktopReturnPanel
            vm.desktopReturnPanel = ""
            vm.panel = ret
        }
    }
    BackHandler(onBack = ::back)
    Box(Modifier.fillMaxSize().background(colors.bgBase)) {
        Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.union(WindowInsets.ime))) {
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
                NativeIconButton(NativeGlyph.Back, if (state.detail.isNotEmpty()) "返回列表" else "返回", ::back)
                Text(title, Modifier.weight(1f), fontSize = 16.sp, lineHeight = 24.sp, fontWeight = FontWeight.SemiBold, color = colors.labelPrimary)
                if (state.busy) Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) }
                else TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = controller::refresh, enabled = available) { Text("刷新") }
            }
            HorizontalDivider(color = colors.borderHair)
            Box(Modifier.weight(1f).fillMaxWidth()) {
                Column(Modifier.fillMaxSize()) {
                    if (vm.chat.offline || vm.chat.loading) DesktopNote(if (vm.chat.offline) "连接已断开，内容已保留；恢复连接后可继续。" else "正在同步电脑，请稍候…")
                    when (state.section) {
                        "files" -> NativeFilesPanel(controller, available) { path ->
                            vm.insertTextIntoDraft(path)
                            vm.panel = ""
                        }
                        "diff" -> NativeDiffPanel(controller, available) { snippet ->
                            vm.insertTextIntoDraft(snippet)
                            vm.panel = ""
                        }
                        "mcp" -> NativeMcpPanel(controller, available)
                        "skills" -> NativeSkillsPanel(controller, available)
                        "plugins" -> NativePluginsPanel(controller, available)
                        "settings" -> NativeComputerSettings(controller, available)
                        "account" -> NativeAccountPanel(controller, available, vm::openExternal)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun NativeFilesPanel(
    controller: NativeDesktopController,
    available: Boolean,
    onInsertToChat: (String) -> Unit,
) {
    val colors = dsh()
    val clipboard = LocalClipboardManager.current
    val state = controller.state
    val detail = state.detail
    var gallery by remember { mutableStateOf(false) }
    var invalidEntryError by remember { mutableStateOf("") }
    var fileQuery by rememberSaveable(state.path) { mutableStateOf("") }
    var mdMode by rememberSaveable(detail.string("path")) { mutableStateOf("preview") }
    var copiedFile by remember(detail.string("path"), detail["offset"].number()) { mutableStateOf(false) }
    LaunchedEffect(copiedFile) {
        if (copiedFile) {
            delay(1500)
            copiedFile = false
        }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (detail.isEmpty()) {
            item(key = "file_search") {
                NativeField(fileQuery, { fileQuery = it }, "搜索当前目录文件或文件夹…", leadingGlyph = NativeGlyph.Search)
            }
            item(key = "breadcrumbs") {
                val segments = remember(state.path) { state.path.split('/').filter { it.isNotBlank() } }
                Row(
                    Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .clip(RoundedCornerShape(8.dp))
                        .background(colors.bgLayer1)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Box(
                        Modifier
                            .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .clickable(enabled = available && segments.isNotEmpty(), role = Role.Button) { controller.listFiles("") }
                            .padding(horizontal = 8.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            "根目录",
                            color = if (segments.isEmpty()) colors.labelPrimary else colors.buttonInfoFill,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    segments.forEachIndexed { index, part ->
                        Text("/", color = colors.labelTertiary, fontSize = 12.sp)
                        val targetPath = segments.take(index + 1).joinToString("/")
                        val isCurrent = index == segments.lastIndex
                        Box(
                            Modifier
                                .defaultMinSize(minWidth = 48.dp, minHeight = 48.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .clickable(enabled = available && !isCurrent, role = Role.Button) {
                                    controller.listFiles(targetPath)
                                }
                                .padding(horizontal = 8.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                part,
                                color = if (isCurrent) colors.labelPrimary else colors.buttonInfoFill,
                                fontSize = 12.sp,
                                fontWeight = if (isCurrent) FontWeight.Medium else FontWeight.Normal,
                            )
                        }
                    }
                }
            }
            if (state.path.isNotBlank()) {
                item(key = "up") {
                    NativeChoiceRow("上一级", enabled = available, glyph = NativeGlyph.Back, onClick = { controller.listFiles(nativeParentPath(state.path)) })
                }
            }
            if (state.data["truncated"].flag()) item { DesktopNote("目录项达到电脑端上限；此处仅显示返回的条目。") }
            val trimmed = fileQuery.trim()
            val entries = state.data.objects("entries")
                .filter { trimmed.isBlank() || it.string("name").contains(trimmed, ignoreCase = true) }
                .sortedWith(compareBy<JsonObject> { it.string("type") != "directory" }.thenBy { it.string("name").lowercase() })
            if (state.loaded && entries.isEmpty()) item { DesktopNote(if (trimmed.isNotBlank()) "没有匹配“$trimmed”的文件" else "此目录为空") }
            itemsIndexed(entries, key = { index, entry -> "${entry.string("type")}:${entry.string("name")}:$index" }) { _, entry ->
                val directory = entry.string("type") == "directory"
                val entryName = entry.string("name")
                NativeChoiceRow(
                    entryName,
                    enabled = available && entry.string("type") in setOf("directory", "file"),
                    detail = if (directory) "文件夹" else nativeFileSize(entry["size"].number()),
                    glyph = if (directory) NativeGlyph.Folder else null,
                    onClick = {
                        val path = nativeRelativeChildOrNull(state.path, entryName)
                        if (path == null) {
                            invalidEntryError = "电脑返回了无效的文件名称：${entryName.ifBlank { "(空)" }}"
                        } else if (directory) {
                            controller.listFiles(path)
                        } else {
                            controller.readFile(path)
                        }
                    },
                )
            }
        } else {
            val filePath = detail.string("path")
            item(key = "file_header") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SelectionContainer {
                        Text(
                            filePath,
                            color = colors.labelPrimary,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.Medium,
                        )
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(
                            onClick = { onInsertToChat(filePath) },
                            enabled = filePath.isNotBlank(),
                            modifier = Modifier.heightIn(min = 48.dp),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, colors.borderL2),
                        ) { Text("插入路径到聊天", fontSize = 12.sp) }
                        if (!detail["image"].flag() && detail.string("text").isNotEmpty()) {
                            OutlinedButton(
                                onClick = {
                                    clipboard.setText(AnnotatedString(detail.string("text")))
                                    copiedFile = true
                                },
                                modifier = Modifier.heightIn(min = 48.dp),
                                shape = RoundedCornerShape(14.dp),
                                border = BorderStroke(1.dp, if (copiedFile) colors.success else colors.borderL2),
                            ) {
                                Text(
                                    if (copiedFile) "已复制" else "复制内容",
                                    color = if (copiedFile) colors.success else colors.labelPrimary,
                                    fontSize = 12.sp,
                                )
                            }
                        }
                    }
                }
            }
            if (detail["image"].flag()) {
                item(key = "image_detail") {
                    val image = NativeImage(detail.string("mediaType"), detail.string("data"))
                    NativeImagePreview(
                        image,
                        Modifier
                            .fillMaxWidth()
                            .heightIn(max = 440.dp)
                            .semantics { contentDescription = "展开图片预览" }
                            .clickable { gallery = true },
                    )
                    TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { gallery = true }) { Text("展开图片") }
                    DesktopNote(nativeFileSize(detail["bytes"].number()) + " · 图片预览上限 2 MB")
                }
            } else {
                val offset = detail["offset"].number() ?: state.offset.toLong()
                val lines = detail["lines"].number() ?: 0
                val rawText = detail.string("text")
                val isMarkdown = filePath.endsWith(".md", ignoreCase = true) || filePath.endsWith(".markdown", ignoreCase = true)
                item(key = "file_meta") {
                    DesktopNote(if (lines == 0L) "空文件或已到文件末尾" else "第 $offset–${offset + lines - 1} 行 · ${nativeFileSize(detail["bytes"].number())}")
                }
                if (isMarkdown) {
                    item(key = "md_mode") {
                        WisleSegmentedControl(
                            options = listOf("preview" to "渲染预览", "source" to "源码"),
                            selectedKey = mdMode,
                            onSelect = { mdMode = it },
                        )
                    }
                }
                item(key = "file_body") {
                    if (isMarkdown && mdMode == "preview") {
                        NativeGroupCard {
                            Box(Modifier.fillMaxWidth().padding(14.dp)) {
                                NativeMarkdown(text = rawText, instanceKey = "file:$filePath")
                            }
                        }
                    } else {
                        val textLines = remember(rawText) { rawText.split('\n') }
                        val gutterWidth = remember(offset, textLines.size) {
                            val maxDigits = (offset + textLines.size).toString().length.coerceAtLeast(3)
                            (maxDigits * 8 + 14).dp
                        }
                        Surface(
                            Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            color = colors.bgLayer1,
                            border = BorderStroke(1.dp, colors.borderHair),
                        ) {
                            SelectionContainer {
                                Column(
                                    Modifier
                                        .fillMaxWidth()
                                        .horizontalScroll(rememberScrollState())
                                        .padding(vertical = 8.dp),
                                ) {
                                    textLines.forEachIndexed { idx, lineText ->
                                        val ln = offset + idx
                                        Row(
                                            Modifier
                                                .clickable(enabled = filePath.isNotBlank(), role = Role.Button) {
                                                    onInsertToChat("@$filePath#L$ln")
                                                }
                                                .padding(horizontal = 8.dp),
                                            verticalAlignment = Alignment.Top,
                                        ) {
                                            Text(
                                                "$ln",
                                                Modifier.width(gutterWidth).padding(end = 10.dp),
                                                color = colors.labelTertiary,
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 11.sp,
                                                lineHeight = 19.sp,
                                            )
                                            Text(
                                                lineText,
                                                color = colors.labelPrimary,
                                                fontFamily = FontFamily.Monospace,
                                                fontSize = 12.sp,
                                                lineHeight = 19.sp,
                                                softWrap = false,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                item(key = "file_pager") {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(modifier = Modifier.heightIn(min = 48.dp), enabled = available && offset > 1, onClick = { controller.readFile(filePath, (offset - 200).toInt().coerceAtLeast(1)) }) { Text("上一页") }
                        OutlinedButton(modifier = Modifier.heightIn(min = 48.dp), enabled = available && !detail["eof"].flag() && lines > 0, onClick = { controller.readFile(filePath, (offset + lines).toInt()) }) { Text("下一页") }
                    }
                }
            }
        }
        item { DesktopBottomSpacer(state) }
    }
    if (invalidEntryError.isNotBlank()) {
        NativeDialog(
            "无法打开条目",
            onDismiss = { invalidEntryError = "" },
            feedback = invalidEntryError,
            feedbackHint = "请刷新目录或检查电脑端文件名。",
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton(modifier = Modifier.heightIn(min = 48.dp), onClick = { invalidEntryError = "" }) { Text("关闭") }
                }
            },
        ) {}
    }
    if (gallery) NativeImageLightbox(listOf(NativeImage(detail.string("mediaType"), detail.string("data"))), 0, { gallery = false })
}

@Composable
private fun NativeDiffPanel(
    controller: NativeDesktopController,
    available: Boolean,
    onQuoteLine: (String) -> Unit = {},
) {
    val colors = dsh()
    val state = controller.state
    var base by rememberSaveable { mutableStateOf(state.baseRef) }
    var diffFilter by rememberSaveable { mutableStateOf("all") }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (state.detail.isEmpty()) {
            item { NativeField(base, { base = it }, "对比引用（留空查看未提交更改）", available) }
            item { DesktopButton("查看更改", available) { controller.diff(base) } }
            if (state.data["truncated"].flag()) item { DesktopNote("电脑端差异达到输出上限，内容不完整。") }
            val rawFiles = state.data.objects("files")
            if (rawFiles.any { it["staged"].flag() }) {
                item {
                    WisleSegmentedControl(
                        options = listOf("all" to "全部", "unstaged" to "未暂存", "staged" to "已暂存"),
                        selectedKey = diffFilter,
                        onSelect = { diffFilter = it },
                    )
                }
            }
            val files = rawFiles.filter {
                when (diffFilter) {
                    "staged" -> it["staged"].flag()
                    "unstaged" -> !it["staged"].flag()
                    else -> true
                }
            }
            if (state.loaded && files.isEmpty()) item { DesktopNote("此范围没有文件更改") }
            itemsIndexed(files, key = { index, file -> "${file.string("status")}:${file.string("path")}:$index" }) { _, file ->
                val counts = remember(file) { countDiffStats(file) }
                val statusLabel = localizedDiffStatus(file.string("status"))
                val stagedBadge = if (file["staged"].flag()) "已暂存" else null
                val detail = listOfNotNull(
                    stagedBadge,
                    statusLabel.takeIf { it.isNotBlank() },
                    if (counts.first > 0 || counts.second > 0) "+${counts.first} / -${counts.second}" else null,
                ).joinToString(" · ")
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(role = Role.Button) { controller.showDiff(file) }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            file.string("path"),
                            color = colors.labelPrimary,
                            fontSize = 14.sp,
                            lineHeight = 20.sp,
                            maxLines = 4,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (detail.isNotBlank()) {
                            Text(
                                detail,
                                color = colors.labelTertiary,
                                fontSize = 12.sp,
                                lineHeight = 18.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    NativeIcon(NativeGlyph.ChevronRight, tint = colors.labelCaption, size = 14.dp)
                }
            }
        } else {
            val diffPath = state.detail.string("path")
            val counts = countDiffStats(state.detail)
            val statusLabel = localizedDiffStatus(state.detail.string("status"))
            item(key = "diff_header") {
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    SelectionContainer(Modifier.weight(1f)) {
                        Text(
                            diffPath,
                            color = colors.labelPrimary,
                            fontSize = 13.sp,
                            lineHeight = 18.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 4,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (statusLabel.isNotBlank()) {
                        Text(statusLabel, color = colors.labelSecondary, fontSize = 12.sp, maxLines = 1, softWrap = false)
                    }
                    if (counts.first > 0 || counts.second > 0) {
                        Text("+${counts.first}", color = colors.diffAddedMarker, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false)
                        Text("-${counts.second}", color = colors.diffDeletedMarker, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, softWrap = false)
                    }
                }
            }
            val hunks = state.detail.objects("hunks")
            if (hunks.isEmpty()) item { DesktopNote("此文件没有可显示的文本差异，可能为二进制文件或超出预览上限。") }
            hunks.forEachIndexed { index, hunk ->
                item(key = "hunk:$index") {
                    val hunkStaged = hunk["staged"].flag() || state.detail["staged"].flag()
                    Surface(
                        Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgLayer1,
                        border = BorderStroke(0.75.dp, colors.borderL2),
                    ) {
                        Column(Modifier.fillMaxWidth()) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .background(colors.cardFill)
                                    .padding(start = 10.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    hunk.string("header"),
                                    Modifier.weight(1f),
                                    color = colors.labelTertiary,
                                    fontFamily = FontFamily.Monospace,
                                    fontSize = 11.sp,
                                    lineHeight = 16.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                if (state.baseRef.isBlank() && diffPath.isNotBlank()) {
                                    Surface(
                                        shape = RoundedCornerShape(8.dp),
                                        color = if (hunkStaged) colors.accentSoft else colors.bgModule,
                                        border = BorderStroke(0.5.dp, if (hunkStaged) colors.accent.copy(alpha = 0.45f) else colors.borderL1),
                                        modifier = Modifier
                                            .heightIn(min = 32.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable(enabled = available, role = Role.Button) {
                                                controller.stageHunk(diffPath, hunk, unstage = hunkStaged)
                                            },
                                    ) {
                                        Box(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), contentAlignment = Alignment.Center) {
                                            Text(
                                                if (hunkStaged) "取消暂存" else "暂存此块",
                                                color = if (hunkStaged) colors.accent else colors.labelPrimary,
                                                fontSize = 11.5.sp,
                                                fontWeight = FontWeight.SemiBold,
                                            )
                                        }
                                    }
                                }
                            }
                            HorizontalDivider(Modifier.fillMaxWidth(), color = colors.borderHair)
                            BoxWithConstraints(Modifier.fillMaxWidth()) {
                                val minWidth = maxWidth
                                Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                                    Column(Modifier.widthIn(min = minWidth).width(IntrinsicSize.Max)) {
                                        SelectionContainer {
                                            Column(Modifier.fillMaxWidth()) {
                                                hunk.objects("lines").forEach { line ->
                                                    val kind = line.string("kind")
                                                    val prefix = when (kind) {
                                                        "add" -> "+"
                                                        "del" -> "-"
                                                        else -> " "
                                                    }
                                                    val rowBg = when (kind) {
                                                        "add" -> colors.diffAddedBg
                                                        "del" -> colors.diffDeletedBg
                                                        else -> Color.Transparent
                                                    }
                                                    val gutterBg = when (kind) {
                                                        "add" -> colors.diffAddedGutter
                                                        "del" -> colors.diffDeletedGutter
                                                        else -> Color.Transparent
                                                    }
                                                    val markerColor = when (kind) {
                                                        "add" -> colors.diffAddedMarker
                                                        "del" -> colors.diffDeletedMarker
                                                        else -> Color.Transparent
                                                    }
                                                    val textColor = when (kind) {
                                                        "add" -> colors.diffAddedMarker
                                                        "del" -> colors.diffDeletedMarker
                                                        else -> colors.labelPrimary
                                                    }
                                                    val oldLn = line["oldLineNumber"].number()?.toString().orEmpty()
                                                    val newLn = line["newLineNumber"].number()?.toString().orEmpty()
                                                    val quoteLn = newLn.ifBlank { oldLn }
                                                    Row(
                                                        Modifier
                                                            .fillMaxWidth()
                                                            .background(rowBg)
                                                            .clickable(enabled = quoteLn.isNotBlank() && diffPath.isNotBlank(), role = Role.Button) {
                                                                onQuoteLine("@$diffPath#L$quoteLn")
                                                            },
                                                        verticalAlignment = Alignment.Top,
                                                    ) {
                                                        Box(Modifier.width(2.5.dp).height(19.dp).background(markerColor))
                                                        Text(
                                                            "${oldLn.padStart(4)} ${newLn.padStart(4)}",
                                                            Modifier
                                                                .background(gutterBg)
                                                                .padding(horizontal = 6.dp, vertical = 1.dp),
                                                            color = colors.labelTertiary,
                                                            fontFamily = FontFamily.Monospace,
                                                            fontSize = 11.sp,
                                                            lineHeight = 19.sp,
                                                            softWrap = false,
                                                        )
                                                        Text(
                                                            prefix + line.string("text"),
                                                            Modifier.padding(start = 6.dp, end = 8.dp, top = 1.dp, bottom = 1.dp),
                                                            color = textColor,
                                                            fontFamily = FontFamily.Monospace,
                                                            fontSize = 12.sp,
                                                            lineHeight = 19.sp,
                                                            softWrap = false,
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        item { DesktopBottomSpacer(state) }
    }
}

private fun countDiffStats(file: JsonObject): Pair<Int, Int> {
    val explicitAdd = file["additions"].number()?.toInt()
    val explicitDel = file["deletions"].number()?.toInt()
    if (explicitAdd != null || explicitDel != null) {
        return (explicitAdd ?: 0) to (explicitDel ?: 0)
    }
    var add = 0
    var del = 0
    file.objects("hunks").forEach { hunk ->
        hunk.objects("lines").forEach { line ->
            when (line.string("kind")) {
                "add" -> add++
                "del" -> del++
            }
        }
    }
    return add to del
}

private fun localizedDiffStatus(status: String): String = when (status.lowercase()) {
    "added", "a" -> "新增"
    "modified", "m" -> "修改"
    "deleted", "d" -> "删除"
    "renamed", "r" -> "重命名"
    "untracked", "?" -> "未跟踪"
    "copied", "c" -> "复制"
    else -> status
}

@Composable
internal fun DesktopBottomSpacer(state: NativeDesktopState) {
    val hasFeedback = state.error.isNotBlank() || state.notice.isNotBlank()
    Spacer(Modifier.height(if (hasFeedback) 220.dp else 88.dp))
}

@Composable
internal fun DesktopNote(text: String) { Text(text, Modifier.fillMaxWidth().padding(vertical = 4.dp), color = dsh().labelTertiary, fontSize = 12.sp, lineHeight = 18.sp) }
@Composable
internal fun DesktopButton(label: String, enabled: Boolean, onClick: () -> Unit) { OutlinedButton(onClick, enabled = enabled, modifier = Modifier.heightIn(min = 48.dp)) { Text(label, fontSize = 14.sp) } }
@Composable
internal fun DesktopToggle(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    val colors = dsh()
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(8.dp))
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 4.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            label,
            Modifier.weight(1f),
            color = if (enabled) colors.labelPrimary else colors.labelCaption,
            fontSize = 14.sp,
            lineHeight = 20.sp,
        )
        WisleSwitch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}
