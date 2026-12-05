package ai.deepseek.harness.mobile.ui

import ai.deepseek.harness.mobile.ui.theme.DshPalette
import ai.deepseek.harness.mobile.ui.theme.dsh
import android.content.ComponentCallbacks2
import android.content.Context
import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.text.Layout
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextPaint
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import android.widget.TableLayout
import android.widget.TableRow
import android.widget.TextView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import io.noties.markwon.AbstractMarkwonPlugin
import io.noties.markwon.Markwon
import io.noties.markwon.core.MarkwonTheme
import io.noties.markwon.ext.latex.JLatexMathNode
import io.noties.markwon.ext.latex.JLatexMathPlugin
import io.noties.markwon.ext.strikethrough.StrikethroughPlugin
import io.noties.markwon.ext.tables.Table
import io.noties.markwon.ext.tasklist.TaskListPlugin
import io.noties.markwon.inlineparser.InlineProcessor
import io.noties.markwon.inlineparser.MarkwonInlineParserPlugin
import io.noties.markwon.linkify.LinkifyPlugin
import kotlinx.coroutines.delay
import org.commonmark.ext.gfm.tables.TableBlock
import org.commonmark.ext.gfm.tables.TablesExtension
import org.commonmark.node.*
import org.commonmark.parser.Parser
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

internal sealed interface NativeMarkdownPart {
    data class Prose(val document: Document) : NativeMarkdownPart
    data class Code(val text: String, val language: String = "") : NativeMarkdownPart
    data class Ui(
        val title: String?,
        val language: String = "whale-ui",
        val program: String = "",
        val streaming: Boolean = false,
        val instanceKey: String = "",
    ) : NativeMarkdownPart
    data class Grid(val node: TableBlock) : NativeMarkdownPart
    data class Quote(val parts: List<NativeMarkdownPart>) : NativeMarkdownPart
    data class Items(val start: Int?, val delimiter: Char, val items: List<List<NativeMarkdownPart>>) : NativeMarkdownPart
}

private val UI_FENCE_LANG = Regex("^(openui|openui-lang|whale-ui|dsh-ui)$", RegexOption.IGNORE_CASE)
private val UI_FENCE_TRAILING = Regex("[>`\"'.,;:)\\]】」』]+$")
private val UI_FENCE_TITLE = Regex("Title\\(\\s*\"([^\"]+)\"")
private val FENCE_LINE_REGEX = Regex("^\\s{0,3}(`{3,}|~{3,})(.*)$")

internal fun uiFenceLanguage(info: String?): String? {
    val raw = info?.substringBefore(' ')?.trim()?.lowercase() ?: return null
    if (UI_FENCE_LANG.matches(raw)) return raw
    val stripped = raw.replace(UI_FENCE_TRAILING, "")
    return if (UI_FENCE_LANG.matches(stripped)) stripped else null
}

internal fun isWhaleUiFenceLang(lang: String?): Boolean = uiFenceLanguage(lang) != null

internal fun isUiFenceInfo(info: String?): Boolean = uiFenceLanguage(info) != null

internal fun hasUnclosedUiFence(source: String): Boolean {
    var openChar: Char? = null
    var openLen = 0
    var openIsUi = false
    for (line in source.lineSequence()) {
        val match = FENCE_LINE_REGEX.matchEntire(line) ?: continue
        val ticks = match.groupValues[1]
        val rest = match.groupValues[2]
        val ch = ticks[0]
        val len = ticks.length
        if (openChar == null) {
            if (ch == '`' && rest.contains('`')) continue
            openChar = ch
            openLen = len
            openIsUi = isUiFenceInfo(rest)
        } else if (ch == openChar && len >= openLen && rest.isBlank()) {
            openChar = null
            openLen = 0
            openIsUi = false
        }
    }
    return openChar != null && openIsUi
}

/** Split the parsed AST, retaining resolved links, language tags, and nested lists/quotes. */
internal fun nativeMarkdownParts(
    parent: Node,
    source: String = "",
    streaming: Boolean = false,
    instancePrefix: String = "md-ui",
): List<NativeMarkdownPart> {
    val result = mutableListOf<NativeMarkdownPart>()
    var prose = Document()
    var uiCounter = 0
    val unclosedTail = (streaming || (source.isNotEmpty() && hasUnclosedUiFence(source)))
    fun flush() {
        if (prose.firstChild != null) { result += NativeMarkdownPart.Prose(prose); prose = Document() }
    }
    var node = parent.firstChild
    while (node != null) {
        val next = node.next
        when (node) {
            is FencedCodeBlock -> {
                flush()
                val uiLang = uiFenceLanguage(node.info)
                if (uiLang != null) {
                    val idx = uiCounter++
                    val isTrailingStreaming = next == null && unclosedTail
                    val program = node.literal.trimEnd('\r', '\n')
                    val title = UI_FENCE_TITLE.find(node.literal)?.groupValues?.get(1)
                    result += NativeMarkdownPart.Ui(
                        title = title,
                        language = uiLang,
                        program = program,
                        streaming = isTrailingStreaming,
                        instanceKey = "$instancePrefix-$idx",
                    )
                } else {
                    val lang = node.info?.trim()?.substringBefore(' ').orEmpty()
                    result += NativeMarkdownPart.Code(node.literal, lang)
                }
            }
            is IndentedCodeBlock -> { flush(); result += NativeMarkdownPart.Code(node.literal) }
            is TableBlock -> { flush(); result += NativeMarkdownPart.Grid(node) }
            is BlockQuote -> { flush(); result += NativeMarkdownPart.Quote(nativeMarkdownParts(node, instancePrefix = "$instancePrefix-q")) }
            is ListBlock -> {
                flush()
                val items = mutableListOf<List<NativeMarkdownPart>>()
                var item = node.firstChild
                var itemIdx = 0
                while (item != null) {
                    val following = item.next
                    items += nativeMarkdownParts(item, instancePrefix = "$instancePrefix-i${itemIdx++}")
                    item = following
                }
                result += NativeMarkdownPart.Items((node as? OrderedList)?.startNumber, (node as? OrderedList)?.delimiter ?: '.', items)
            }
            else -> prose.appendChild(node)
        }
        node = next
    }
    flush()
    return result
}

internal class NativeTablePlugin : AbstractMarkwonPlugin() {
    override fun configureParser(builder: Parser.Builder) {
        builder.extensions(listOf(TablesExtension.create()))
    }
}

internal class NativeInlineMathProcessor : InlineProcessor() {
    override fun specialCharacter() = '$'
    override fun parse(): Node? {
        val start = index
        if (start + 1 >= input.length || input[start + 1] == '$' || input[start + 1].isWhitespace()) return null
        if (input[start + 1].isDigit()) {
            var numberEnd = start + 1
            while (numberEnd < input.length && (input[numberEnd].isDigit() || input[numberEnd] == '.' || input[numberEnd] == ',')) numberEnd++
            if (numberEnd == input.length || input[numberEnd].isWhitespace()) return null
        }
        var end = start + 1
        while (end < input.length && input[end] != '\n') {
            if (input[end] == '`') return null
            if (input[end] == '\\') { end += 2; continue }
            if (input[end] == '$') {
                if (input[end - 1].isWhitespace() || end + 1 < input.length && (input[end + 1].isDigit() || input[end + 1] == '$')) return null
                index = end + 1
                return JLatexMathNode().apply { latex(input.substring(start + 1, end)) }
            }
            end++
        }
        return null
    }
}

private class NativeMathErrorDrawable(source: String, size: Float, color: Int, width: Int) : Drawable() {
    private val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size; this.color = color }
    private val layout = StaticLayout.Builder.obtain(source, 0, source.length, paint, width.coerceAtLeast(1))
        .setAlignment(Layout.Alignment.ALIGN_NORMAL).setIncludePad(false).build()
    override fun getIntrinsicWidth() = layout.width
    override fun getIntrinsicHeight() = layout.height
    override fun draw(canvas: Canvas) { canvas.save(); canvas.translate(bounds.left.toFloat(), bounds.top.toFloat()); layout.draw(canvas); canvas.restore() }
    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Deprecated("Required by Drawable") override fun getOpacity() = PixelFormat.TRANSLUCENT
}

private class CellBorderDrawable(
    private val strokeWidthPx: Float,
    private val borderColor: Int,
    private val drawLeft: Boolean,
    private val drawRight: Boolean,
    private val drawBottom: Boolean,
) : Drawable() {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = borderColor
        strokeWidth = strokeWidthPx
        style = Paint.Style.STROKE
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        val half = strokeWidthPx / 2f
        if (drawLeft) {
            val x = b.left + half
            canvas.drawLine(x, b.top.toFloat(), x, b.bottom.toFloat(), paint)
        }
        if (drawRight) {
            val x = b.right - half
            canvas.drawLine(x, b.top.toFloat(), x, b.bottom.toFloat(), paint)
        }
        if (drawBottom) {
            val y = b.bottom - half
            canvas.drawLine(b.left.toFloat(), y, b.right.toFloat(), y, paint)
        }
    }

    override fun setAlpha(alpha: Int) { paint.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { paint.colorFilter = filter }
    @Deprecated("Required by Drawable") override fun getOpacity() = PixelFormat.TRANSLUCENT
}

internal object SharedMarkdownPool {
    private const val MAX_MARKWON_INSTANCES = 8
    private const val MAX_PARSED_PARTS = 256
    private const val MAX_SPANNED_ENTRIES = 256

    private data class Key(
        val textSizePx: Int,
        val primaryArgb: Int,
        val infoArgb: Int,
        val inlineCodeArgb: Int,
        val tertiaryArgb: Int,
        val borderArgb: Int,
        val checkedFillArgb: Int,
        val checkMarkArgb: Int,
    )

    private data class PartsKey(
        val text: String,
        val instancePrefix: String,
    )

    internal data class SpannedKey(
        val text: String,
        val partPath: String,
        val textSizePx: Int,
        val paletteHash: Int,
    )

    val mathExecutor: ExecutorService by lazy {
        Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "dsh-markdown-math").apply { isDaemon = true }
        }
    }

    private val cache = BoundedLruCache<Key, Markwon>(MAX_MARKWON_INSTANCES)
    private val partsCache = BoundedLruCache<PartsKey, List<NativeMarkdownPart>>(MAX_PARSED_PARTS)
    private val spannedCache = BoundedLruCache<SpannedKey, Spanned>(MAX_SPANNED_ENTRIES)

    fun trimMemory(level: Int = ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
        spannedCache.clear()
        partsCache.clear()
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            cache.clear()
        }
    }

    fun paletteHash(colors: DshPalette): Int {
        var result = colors.labelPrimary.toArgb()
        result = 31 * result + colors.buttonInfoFill.toArgb()
        result = 31 * result + colors.markdownInlineCode.toArgb()
        result = 31 * result + colors.labelTertiary.toArgb()
        result = 31 * result + colors.borderL2.toArgb()
        result = 31 * result + colors.labelPrimaryForeground.toArgb()
        return result
    }

    fun getOrCreate(context: Context, colors: DshPalette, textSizePx: Float): Markwon {
        val appCtx = context.applicationContext ?: context
        val key = Key(
            textSizePx = textSizePx.toInt(),
            primaryArgb = colors.labelPrimary.toArgb(),
            infoArgb = colors.buttonInfoFill.toArgb(),
            inlineCodeArgb = colors.markdownInlineCode.toArgb(),
            tertiaryArgb = colors.labelTertiary.toArgb(),
            borderArgb = colors.borderL2.toArgb(),
            checkedFillArgb = colors.buttonInfoFill.toArgb(),
            checkMarkArgb = colors.labelPrimaryForeground.toArgb(),
        )
        cache[key]?.let { return it }
        val inlines = MarkwonInlineParserPlugin.create()
        inlines.factoryBuilder().addInlineProcessor(NativeInlineMathProcessor())
        val built = Markwon.builder(appCtx)
            .usePlugin(LinkifyPlugin.create())
            .usePlugin(NativeTablePlugin())
            .usePlugin(StrikethroughPlugin.create())
            .usePlugin(TaskListPlugin.create(key.checkedFillArgb, key.borderArgb, key.checkMarkArgb))
            .usePlugin(inlines)
            .usePlugin(
                JLatexMathPlugin.create(textSizePx) { builder ->
                    builder.inlinesEnabled(true).executorService(mathExecutor)
                        .errorHandler { latex, _ ->
                            val trimmed = latex.trimEnd()
                            val delimiter = if (trimmed.contains('\n')) "$$" else "$"
                            NativeMathErrorDrawable(
                                delimiter + trimmed + delimiter,
                                textSizePx,
                                key.primaryArgb,
                                appCtx.resources.displayMetrics.widthPixels.coerceAtLeast(1),
                            )
                        }
                    builder.theme().textColor(key.primaryArgb)
                },
            )
            .usePlugin(object : AbstractMarkwonPlugin() {
                override fun configureConfiguration(builder: io.noties.markwon.MarkwonConfiguration.Builder) {
                    builder.linkResolver { view, link ->
                        val uri = android.net.Uri.parse(link)
                        val scheme = uri.scheme?.lowercase()
                        if (scheme == "http" || scheme == "https") {
                            runCatching {
                                view.context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, uri))
                            }
                        }
                    }
                }

                override fun configureTheme(builder: MarkwonTheme.Builder) {
                    builder.linkColor(key.infoArgb)
                        .codeTextColor(key.primaryArgb)
                        .codeBlockTextColor(key.primaryArgb)
                        .codeBackgroundColor(key.inlineCodeArgb)
                        .codeBlockBackgroundColor(key.inlineCodeArgb)
                        .codeTypeface(Typeface.MONOSPACE).codeBlockTypeface(Typeface.MONOSPACE)
                        .blockQuoteColor(key.tertiaryArgb)
                        .headingBreakColor(key.borderArgb)
                        .thematicBreakColor(key.borderArgb)
                }
            })
            .build()
        cache[key] = built
        return built
    }

    fun getOrParseParts(
        markdown: Markwon,
        text: String,
        streaming: Boolean,
        instanceKey: String,
    ): List<NativeMarkdownPart> {
        if (streaming) {
            return nativeMarkdownParts(markdown.parse(text), source = text, streaming = true, instancePrefix = instanceKey)
        }
        val key = PartsKey(text, instanceKey)
        partsCache[key]?.let { return it }
        val parsed = nativeMarkdownParts(markdown.parse(text), source = text, streaming = false, instancePrefix = instanceKey)
        partsCache[key] = parsed
        return parsed
    }

    fun getOrRenderProse(
        markdown: Markwon,
        document: Document,
        sourceText: String,
        partPath: String,
        textSizePx: Int,
        paletteHash: Int,
        streaming: Boolean,
    ): Pair<Spanned, SpannedKey?> {
        if (streaming || sourceText.isEmpty()) {
            return markdown.render(document) to null
        }
        val key = SpannedKey(sourceText, partPath, textSizePx, paletteHash)
        spannedCache[key]?.let { return it to key }
        val rendered = markdown.render(document)
        spannedCache[key] = rendered
        return rendered to key
    }
}

private data class ProseViewTag(
    val spannedKey: SharedMarkdownPool.SpannedKey?,
    val renderedIdentity: Spanned,
    val paletteHash: Int,
    val lineHeight: Float,
    val scale: Float,
    val isRtl: Boolean,
)

private data class GridViewTag(
    val table: Table,
    val paletteHash: Int,
    val lineHeight: Float,
    val scale: Float,
    val isRtl: Boolean,
)

private data class CodeViewTag(
    val text: String,
    val paletteHash: Int,
    val lineHeight: Float,
    val scale: Float,
)

@Composable
internal fun NativeMarkdown(
    text: String,
    instanceKey: String = "md-ui",
    streaming: Boolean = false,
    onActionPrompt: ((String) -> Unit)? = null,
) {
    val context = LocalContext.current
    val colors = dsh()
    val density = LocalDensity.current
    val scale = LocalMobilePreferences.current?.messageScale ?: 1f
    val textSize = with(density) { (15 * scale).sp.toPx() }
    val lineHeight = with(density) { (24 * scale).sp.toPx() }
    val paletteHash = remember(colors) { SharedMarkdownPool.paletteHash(colors) }
    val markdown = remember(context, colors, textSize) {
        SharedMarkdownPool.getOrCreate(context, colors, textSize)
    }
    val parts = remember(markdown, text, streaming, instanceKey) {
        SharedMarkdownPool.getOrParseParts(markdown, text, streaming, instanceKey)
    }
    NativeMarkdownParts(
        parts = parts,
        markdown = markdown,
        colors = colors,
        sourceText = text,
        textSizePx = textSize.toInt(),
        paletteHash = paletteHash,
        streaming = streaming,
        lineHeight = lineHeight,
        scale = scale,
        instanceKey = instanceKey,
        partPathPrefix = "",
        onActionPrompt = onActionPrompt,
    )
}

@Composable
private fun NativeMarkdownParts(
    parts: List<NativeMarkdownPart>,
    markdown: Markwon,
    colors: DshPalette,
    sourceText: String,
    textSizePx: Int,
    paletteHash: Int,
    streaming: Boolean,
    lineHeight: Float,
    scale: Float,
    instanceKey: String = "md-ui",
    partPathPrefix: String = "",
    onActionPrompt: ((String) -> Unit)? = null,
) {
    val isRtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        parts.forEachIndexed { idx, part ->
            val partPath = "$partPathPrefix/$idx"
            when (part) {
                is NativeMarkdownPart.Prose -> {
                    val (rendered, spannedKey) = remember(markdown, part, sourceText, partPath, textSizePx, paletteHash, streaming) {
                        SharedMarkdownPool.getOrRenderProse(
                            markdown = markdown,
                            document = part.document,
                            sourceText = sourceText,
                            partPath = partPath,
                            textSizePx = textSizePx,
                            paletteHash = paletteHash,
                            streaming = streaming,
                        )
                    }
                    AndroidView(
                        modifier = Modifier.fillMaxWidth(),
                        factory = { nativeText(it, colors, lineHeight, scale, isRtl) },
                        onReset = { view ->
                            view.clearFocus()
                            view.tag = null
                            view.text = ""
                        },
                        update = { view ->
                            val targetTag = ProseViewTag(spannedKey, rendered, paletteHash, lineHeight, scale, isRtl)
                            val prev = view.tag as? ProseViewTag
                            if (prev != null &&
                                prev.spannedKey != null &&
                                prev.spannedKey == targetTag.spannedKey &&
                                prev.lineHeight == targetTag.lineHeight &&
                                prev.scale == targetTag.scale &&
                                prev.isRtl == targetTag.isRtl
                            ) {
                                return@AndroidView
                            }
                            if (prev == null || prev.paletteHash != paletteHash || prev.lineHeight != lineHeight || prev.scale != scale || prev.isRtl != isRtl) {
                                styleText(view, colors, lineHeight, scale, isRtl)
                            }
                            if (prev == null || (prev.spannedKey == null && prev.renderedIdentity !== rendered) || prev.spannedKey != spannedKey) {
                                markdown.setParsedMarkdown(view, rendered)
                            }
                            view.tag = targetTag
                        },
                    )
                }
                is NativeMarkdownPart.Code -> {
                    NativeCodeBlock(part = part, colors = colors, paletteHash = paletteHash, lineHeight = lineHeight, scale = scale)
                }
                is NativeMarkdownPart.Ui -> {
                    if (part.program.isNotBlank() || part.streaming) {
                        NativeWhaleUiCard(
                            payload = NativeWhaleUiPayload(
                                instanceKey = part.instanceKey.ifBlank { "$instanceKey-$idx" },
                                language = part.language,
                                program = part.program,
                                title = part.title.orEmpty(),
                                streaming = part.streaming,
                            ),
                            onSendAssistantMessage = onActionPrompt,
                        )
                    } else {
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(colors.bgModule)
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            Text(
                                if (part.title != null) "交互卡片「${part.title}」需要在电脑端查看" else "交互卡片需要在电脑端查看",
                                color = colors.labelTertiary,
                                fontSize = (13 * scale).sp,
                                lineHeight = (20 * scale).sp,
                            )
                        }
                    }
                }
                is NativeMarkdownPart.Grid -> {
                    val table = remember(markdown, part) { Table.parse(markdown, part.node) }
                    if (table != null) {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                            color = colors.bgBase,
                            border = BorderStroke(1.dp, colors.borderL2),
                        ) {
                            AndroidView(
                                modifier = Modifier.fillMaxWidth(),
                                factory = { context ->
                                    HorizontalScrollView(context).apply {
                                        isFillViewport = true
                                        isHorizontalScrollBarEnabled = true
                                        installHorizontalDrawerGuard()
                                        addView(
                                            TableLayout(context).apply {
                                                isShrinkAllColumns = false
                                                isStretchAllColumns = false
                                            },
                                            ViewGroup.LayoutParams(
                                                ViewGroup.LayoutParams.WRAP_CONTENT,
                                                ViewGroup.LayoutParams.WRAP_CONTENT,
                                            ),
                                        )
                                    }
                                },
                                update = { scroll ->
                                    val gridTag = GridViewTag(table, paletteHash, lineHeight, scale, isRtl)
                                    if (scroll.tag == gridTag) return@AndroidView
                                    scroll.layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                                    val layout = scroll.getChildAt(0) as TableLayout
                                    layout.layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                                    layout.removeAllViews()
                                    val tableRows = table.rows()
                                    val lastRowIdx = tableRows.lastIndex
                                    val strokePx = layout.resources.displayMetrics.density * 0.75f
                                    val borderArgb = colors.borderL2.toArgb()
                                    tableRows.forEachIndexed { rIdx, row ->
                                        val tableRow = TableRow(layout.context).apply {
                                            isBaselineAligned = false
                                            layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
                                        }
                                        tableRow.setBackgroundColor((if (row.header()) colors.bgModule else colors.bgBase).toArgb())
                                        val cols = row.columns()
                                        val lastColIdx = cols.lastIndex
                                        cols.forEachIndexed { cIdx, column ->
                                            val cell = nativeText(layout.context, colors, lineHeight, scale, isRtl).apply {
                                                minWidth = dp(layout.context, 80)
                                                maxWidth = dp(layout.context, 240)
                                                gravity = Gravity.TOP or when (column.alignment()) {
                                                    Table.Alignment.CENTER -> Gravity.CENTER_HORIZONTAL
                                                    Table.Alignment.RIGHT -> Gravity.END
                                                    else -> Gravity.START
                                                }
                                                if (row.header()) typeface = Typeface.DEFAULT_BOLD
                                                val pad = dp(layout.context, 8)
                                                setPadding(pad, pad, pad, pad)
                                                background = CellBorderDrawable(
                                                    strokeWidthPx = strokePx,
                                                    borderColor = borderArgb,
                                                    drawLeft = isRtl && cIdx < lastColIdx,
                                                    drawRight = !isRtl && cIdx < lastColIdx,
                                                    drawBottom = rIdx < lastRowIdx,
                                                )
                                            }
                                            markdown.setParsedMarkdown(cell, column.content())
                                            tableRow.addView(
                                                cell,
                                                TableRow.LayoutParams(
                                                    ViewGroup.LayoutParams.WRAP_CONTENT,
                                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                                ),
                                            )
                                        }
                                        layout.addView(tableRow)
                                    }
                                    scroll.tag = gridTag
                                },
                            )
                        }
                    }
                }
                is NativeMarkdownPart.Quote -> {
                    val quoteBarColor = colors.borderL2
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .drawBehind {
                                drawRect(
                                    color = quoteBarColor,
                                    topLeft = Offset.Zero,
                                    size = Size(3.dp.toPx(), size.height),
                                )
                            }
                            .padding(start = 13.dp),
                    ) {
                        NativeMarkdownParts(
                            parts = part.parts,
                            markdown = markdown,
                            colors = colors,
                            sourceText = sourceText,
                            textSizePx = textSizePx,
                            paletteHash = paletteHash,
                            streaming = streaming,
                            lineHeight = lineHeight,
                            scale = scale,
                            instanceKey = "$instanceKey-q$idx",
                            partPathPrefix = "$partPath/q",
                            onActionPrompt = onActionPrompt,
                        )
                    }
                }
                is NativeMarkdownPart.Items -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    part.items.forEachIndexed { index, item ->
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                            Text(
                                part.start?.let { "${it + index}${part.delimiter}" } ?: "•",
                                Modifier.widthIn(min = 24.dp).padding(end = 6.dp),
                                color = colors.labelPrimary,
                                fontSize = (15 * scale).sp,
                                lineHeight = (24 * scale).sp,
                            )
                            Box(Modifier.weight(1f)) {
                                NativeMarkdownParts(
                                    parts = item,
                                    markdown = markdown,
                                    colors = colors,
                                    sourceText = sourceText,
                                    textSizePx = textSizePx,
                                    paletteHash = paletteHash,
                                    streaming = streaming,
                                    lineHeight = lineHeight,
                                    scale = scale,
                                    instanceKey = "$instanceKey-i$idx-$index",
                                    partPathPrefix = "$partPath/i$index",
                                    onActionPrompt = onActionPrompt,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NativeCodeBlock(
    part: NativeMarkdownPart.Code,
    colors: DshPalette,
    paletteHash: Int,
    lineHeight: Float,
    scale: Float,
) {
    val clipboard = LocalClipboardManager.current
    var copied by remember(part.text) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500)
            copied = false
        }
    }
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        color = colors.bgModule,
        border = BorderStroke(0.75.dp, colors.borderL2),
    ) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(36.dp)
                    .background(colors.cardFill)
                    .padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = part.language.ifBlank { "code" },
                    modifier = Modifier.weight(1f),
                    color = colors.labelTertiary,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.Medium,
                )
                Row(
                    modifier = Modifier
                        .widthIn(min = 48.dp)
                        .heightIn(min = 36.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .semantics { contentDescription = if (copied) "已复制代码" else "复制代码" }
                        .clickable(role = Role.Button) {
                            clipboard.setText(AnnotatedString(part.text.trimEnd('\n')))
                            copied = true
                        }
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    NativeIcon(
                        glyph = if (copied) NativeGlyph.Check else NativeGlyph.Copy,
                        modifier = Modifier.size(12.dp),
                        tint = if (copied) colors.success else colors.labelSecondary,
                    )
                    Text(
                        text = if (copied) "已复制" else "复制",
                        color = if (copied) colors.success else colors.labelSecondary,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                    )
                }
            }
            Box(Modifier.fillMaxWidth().height(0.5.dp).background(colors.borderHair))
            val trimmed = remember(part.text) { part.text.trimEnd('\r', '\n') }
            AndroidView(
                modifier = Modifier.fillMaxWidth(),
                factory = { context ->
                    HorizontalScrollView(context).apply {
                        isFillViewport = true
                        isHorizontalScrollBarEnabled = true
                        layoutDirection = View.LAYOUT_DIRECTION_LTR
                        installHorizontalDrawerGuard()
                        addView(
                            nativeText(context, colors, lineHeight, scale, isRtl = false).apply {
                                typeface = Typeface.MONOSPACE
                                textDirection = View.TEXT_DIRECTION_LTR
                                setHorizontallyScrolling(true)
                                val pad = dp(context, 12)
                                setPadding(pad, pad, pad, pad)
                            },
                            ViewGroup.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT),
                        )
                    }
                },
                update = { scroll ->
                    val codeTag = CodeViewTag(trimmed, paletteHash, lineHeight, scale)
                    if (scroll.tag == codeTag) return@AndroidView
                    val view = scroll.getChildAt(0) as TextView
                    val prev = scroll.tag as? CodeViewTag
                    if (prev == null || prev.paletteHash != paletteHash || prev.lineHeight != lineHeight || prev.scale != scale) {
                        styleText(view, colors, lineHeight, scale, isRtl = false)
                    }
                    if (view.text.toString() != trimmed) view.text = trimmed
                    scroll.tag = codeTag
                },
            )
        }
    }
}

private fun nativeText(context: Context, colors: DshPalette, lineHeight: Float, scale: Float, isRtl: Boolean) = TextView(context).apply {
    includeFontPadding = false
    setTextIsSelectable(true)
    styleText(this, colors, lineHeight, scale, isRtl)
}

private fun styleText(view: TextView, colors: DshPalette, lineHeight: Float, scale: Float, isRtl: Boolean) {
    view.layoutDirection = if (isRtl) View.LAYOUT_DIRECTION_RTL else View.LAYOUT_DIRECTION_LTR
    view.textAlignment = View.TEXT_ALIGNMENT_VIEW_START
    view.textSize = 15f * scale
    view.setTextColor(colors.labelPrimary.toArgb())
    view.setLinkTextColor(colors.buttonInfoFill.toArgb())
    view.setLineSpacing((lineHeight - view.paint.fontSpacing).coerceAtLeast(0f), 1f)
}

private fun dp(context: Context, value: Int) = (context.resources.displayMetrics.density * value + 0.5f).toInt()
