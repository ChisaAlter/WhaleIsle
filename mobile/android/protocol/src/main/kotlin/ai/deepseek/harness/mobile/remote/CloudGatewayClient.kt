package ai.deepseek.harness.mobile.remote

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import java.io.IOException
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

const val OFFICIAL_WISLE_CLOUD_URL = "https://cloud.wisle.ai"
private const val WISLE_CLIENT_VERSION = "0.4.0"

@Serializable
data class CloudUserSummary(
    val id: String = "",
    val username: String = "",
    val email: String = "",
    val displayName: String = "",
    val authProvider: String = "",
)

@Serializable
data class CloudSpaceSummary(
    val id: String,
    val name: String = "",
    val kind: String = "personal",
    val role: String = "member",
    val ownerUserId: String = "",
    val blockServerFallback: Boolean = false,
)

@Serializable
data class CloudServerInfo(
    val serverId: String = "",
    val serverMode: String = "official",
    val displayName: String = "Wisle Cloud",
    val protocolVersion: String = "1.0",
    val minClientVersion: String = WISLE_CLIENT_VERSION,
    val authMethods: List<String> = emptyList(),
)

@Serializable
data class CloudSessionRecord(
    val serverOrigin: String,
    val serverMode: String = "official",
    val serverDisplayName: String = "Wisle Cloud",
    val serverId: String = "",
    val accessToken: String,
    val refreshToken: String = "",
    val expiresAtMs: Long? = null,
    val activeSpaceId: String = "",
    val user: CloudUserSummary? = null,
    val spaces: List<CloudSpaceSummary> = emptyList(),
    val savedAt: Long = System.currentTimeMillis(),
)

@Serializable
data class CloudHelloAck(
    val userId: String = "",
    val actorUserId: String = "",
    val executionOwnerId: String = "",
    val spaceId: String = "",
    val role: String = "member",
    val runtimeState: String = "running",
    val boundDeviceId: String? = null,
    val protocolVersion: String = "2.0",
)

class CloudGatewayAuthException(
    message: String,
    val code: String = "UNAUTHORIZED",
) : IllegalArgumentException(message)

class CloudApiException(
    message: String,
    val code: String = "CLOUD_API_ERROR",
    val status: Int = 0,
    val retryable: Boolean = false,
) : IllegalStateException(message)

interface CloudGatewayApi {
    suspend fun fetchServerInfo(serverUrl: String): CloudServerInfo
    suspend fun loginWithPassword(
        serverUrl: String,
        usernameOrEmail: String,
        password: String,
        serverInfo: CloudServerInfo? = null,
    ): CloudSessionRecord

    suspend fun loginWithToken(
        serverUrl: String,
        accessToken: String,
        spaceId: String = "",
        serverInfo: CloudServerInfo? = null,
    ): CloudSessionRecord

    suspend fun refreshTokens(serverUrl: String, refreshToken: String): Pair<String, String>
    suspend fun logout(serverUrl: String, accessToken: String, refreshToken: String = "")
}

class OkHttpCloudGatewayApi(
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build(),
) : CloudGatewayApi {
    private val jsonCodec = Json { ignoreUnknownKeys = true }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private suspend fun executeJson(
        serverUrl: String,
        path: String,
        method: String = "GET",
        accessToken: String = "",
        spaceId: String = "",
        body: JsonObject? = null,
    ): JsonObject {
        val origin = CloudGatewayClient.normalizeServerUrl(serverUrl)
        val reqBuilder = Request.Builder()
            .url("$origin$path")
            .header("Accept", "application/json")
            .header("X-Wisle-Client-Version", WISLE_CLIENT_VERSION)
        if (accessToken.isNotBlank()) reqBuilder.header("Authorization", "Bearer $accessToken")
        if (spaceId.isNotBlank()) reqBuilder.header("X-Wisle-Space-Id", spaceId)
        if (method == "POST") {
            val payload = (body ?: obj()).toString().toRequestBody(jsonMedia)
            reqBuilder.post(payload)
        } else {
            reqBuilder.get()
        }
        val call = http.newCall(reqBuilder.build())
        val (statusCode, rawBody) = withContext(Dispatchers.IO) {
            suspendCancellableCoroutine<Pair<Int, String>> { cont ->
                cont.invokeOnCancellation { call.cancel() }
                call.enqueue(object : Callback {
                    override fun onFailure(call: Call, e: IOException) {
                        if (cont.isActive) cont.resumeWithException(e)
                    }

                    override fun onResponse(call: Call, response: Response) {
                        response.use { res ->
                            val text = res.body?.string().orEmpty()
                            if (cont.isActive) cont.resume(res.code to text)
                        }
                    }
                })
            }
        }
        val envelope = runCatching { Json.parseToJsonElement(rawBody).objectValue() }.getOrElse { obj() }
        if (statusCode !in 200..299 || envelope["ok"] is JsonPrimitive && !envelope["ok"].flag()) {
            val errObj = envelope["error"].objectValue()
            val code = errObj.string("code").ifBlank { "HTTP_$statusCode" }
            val message = errObj.string("message")
                .ifBlank { envelope.string("message") }
                .ifBlank { "云端请求失败（HTTP $statusCode）" }
            val retryable = errObj["retryable"].flag() || statusCode >= 500
            if (statusCode == 401 || statusCode == 403) {
                if (code == "AUTH_FORBIDDEN" || code == "RBAC_SPACE_ACCESS_DENIED" || code == "UNAUTHORIZED" || code == "AUTH_INVALID_CREDENTIALS" || code == "AUTH_TOKEN_EXPIRED") {
                    throw CloudApiException(message, code, statusCode, retryable)
                }
            }
            throw CloudApiException(message, code, statusCode, retryable)
        }
        return if (envelope["ok"].flag() && envelope["data"] is JsonObject) {
            envelope["data"].objectValue()
        } else {
            envelope
        }
    }

    override suspend fun fetchServerInfo(serverUrl: String): CloudServerInfo {
        val data = executeJson(serverUrl, "/api/v1/server-info")
        return jsonCodec.decodeFromJsonElement(CloudServerInfo.serializer(), data)
    }

    override suspend fun loginWithPassword(
        serverUrl: String,
        usernameOrEmail: String,
        password: String,
        serverInfo: CloudServerInfo?,
    ): CloudSessionRecord {
        val userInput = usernameOrEmail.trim()
        require(userInput.isNotEmpty() && password.isNotEmpty()) { "请输入账号和密码" }
        val info = serverInfo ?: runCatching { fetchServerInfo(serverUrl) }.getOrNull()
        if (info != null && info.authMethods.isNotEmpty() && "password" !in info.authMethods) {
            throw CloudApiException("该服务器未开启账密登录，请改用 Wisle Token 登录", "AUTH_FORBIDDEN", 403, false)
        }
        val loginData = executeJson(
            serverUrl,
            "/api/v1/auth/login",
            method = "POST",
            body = obj("usernameOrEmail" to userInput, "password" to password),
        )
        val accessToken = loginData.string("accessToken")
        val refreshToken = loginData.string("refreshToken")
        val expiresInSec = loginData["expiresInSec"].number()
        val defaultSpace = (loginData["defaultSpace"] as? JsonObject)?.let {
            jsonCodec.decodeFromJsonElement(CloudSpaceSummary.serializer(), it)
        }
        val loginUser = (loginData["user"] as? JsonObject)?.let {
            jsonCodec.decodeFromJsonElement(CloudUserSummary.serializer(), it)
        }
        val baseRecord = loginWithToken(serverUrl, accessToken, defaultSpace?.id.orEmpty(), info)
        return baseRecord.copy(
            refreshToken = refreshToken,
            expiresAtMs = expiresInSec?.let { System.currentTimeMillis() + it * 1000L },
            user = baseRecord.user ?: loginUser,
            spaces = baseRecord.spaces.ifEmpty { listOfNotNull(defaultSpace) },
            activeSpaceId = baseRecord.activeSpaceId.ifBlank { defaultSpace?.id.orEmpty() },
        )
    }

    override suspend fun loginWithToken(
        serverUrl: String,
        accessToken: String,
        spaceId: String,
        serverInfo: CloudServerInfo?,
    ): CloudSessionRecord {
        val token = accessToken.trim()
        require(token.isNotEmpty()) { "请输入 Wisle Bearer Token" }
        val origin = CloudGatewayClient.normalizeServerUrl(serverUrl)
        val info = serverInfo ?: runCatching { fetchServerInfo(origin) }.getOrNull()
        val me = executeJson(origin, "/api/v1/auth/me", accessToken = token, spaceId = spaceId)
        val user = (me["user"] as? JsonObject)?.let {
            jsonCodec.decodeFromJsonElement(CloudUserSummary.serializer(), it)
        }
        val activeSpace = (me["activeSpace"] as? JsonObject)?.let {
            jsonCodec.decodeFromJsonElement(CloudSpaceSummary.serializer(), it)
        }
        val spaces = me.objects("spaces").map {
            jsonCodec.decodeFromJsonElement(CloudSpaceSummary.serializer(), it)
        }.ifEmpty { listOfNotNull(activeSpace) }
        val resolvedSpaceId = activeSpace?.id?.ifBlank { spaceId } ?: spaceId.ifBlank { spaces.firstOrNull()?.id.orEmpty() }
        val mode = info?.serverMode?.ifBlank {
            if (origin == OFFICIAL_WISLE_CLOUD_URL) "official" else "self-hosted"
        } ?: if (origin == OFFICIAL_WISLE_CLOUD_URL) "official" else "self-hosted"
        return CloudSessionRecord(
            serverOrigin = origin,
            serverMode = mode,
            serverDisplayName = info?.displayName?.ifBlank { origin } ?: if (origin == OFFICIAL_WISLE_CLOUD_URL) "Wisle Cloud" else origin,
            serverId = info?.serverId.orEmpty(),
            accessToken = token,
            activeSpaceId = resolvedSpaceId,
            user = user,
            spaces = spaces,
            savedAt = System.currentTimeMillis(),
        )
    }

    override suspend fun refreshTokens(serverUrl: String, refreshToken: String): Pair<String, String> {
        val data = executeJson(
            serverUrl,
            "/api/v1/auth/oauth/token",
            method = "POST",
            body = obj("grantType" to "refresh_token", "refreshToken" to refreshToken),
        )
        val nextAccess = data.string("accessToken")
        require(nextAccess.isNotBlank()) { "刷新令牌未返回 accessToken" }
        return nextAccess to data.string("refreshToken").ifBlank { refreshToken }
    }

    override suspend fun logout(serverUrl: String, accessToken: String, refreshToken: String) {
        if (accessToken.isBlank()) return
        executeJson(
            serverUrl,
            "/api/v1/auth/logout",
            method = "POST",
            accessToken = accessToken,
            body = if (refreshToken.isNotBlank()) obj("refreshToken" to refreshToken) else obj(),
        )
    }
}

/**
 * Direct `WSS /mobile/v2/ws` Bearer JWT client for Wisle-Cloud.
 * Reuses ChisaCode v2 `dshd.host.rpc.*`, `dshd.git.rpc.*`, and `dshd.host.mux.*`
 * frames directly without local E2EE pairing.
 */
open class CloudGatewayClient(
    private val serverUrl: String,
    private val accessToken: String,
    spaceId: String = "",
    private val onMux: (JsonObject) -> Unit,
    private val onSpaceAck: (CloudHelloAck) -> Unit = {},
    private val http: OkHttpClient = defaultHttpClient(),
    private val ownsHttpClient: Boolean = true,
    private val connectTimeoutMs: Long = 30_000L,
) : WebSocketListener(), MobileSessionTransport {
    private var currentSpaceId = spaceId.trim()
    @Volatile private var socket: WebSocket? = null
    private val ready = CompletableDeferred<Unit>()
    private val ended = CompletableDeferred<Throwable>()
    private val pending = ConcurrentHashMap<String, CompletableDeferred<JsonElement>>()
    private val pendingSpaceSelects = ConcurrentHashMap<String, Pair<String, CompletableDeferred<CloudHelloAck>>>()
    private val pendingPings = ConcurrentHashMap<Long, CompletableDeferred<Unit>>()
    private val _status = MutableStateFlow("未连接")
    override val status: StateFlow<String> = _status.asStateFlow()
    private val _transportMode = MutableStateFlow<TransportMode?>(null)
    override val transportMode: StateFlow<TransportMode?> = _transportMode.asStateFlow()
    @Volatile override var connected: Boolean = false
        protected set
    @Volatile private var disposed = false
    @Volatile var lastHelloAck: CloudHelloAck? = null
        private set
    private val sendLock = Any()
    private var pingSeq = 0L

    override suspend fun connect() {
        check(!disposed) { "连接已关闭" }
        if (accessToken.isBlank()) throw CloudGatewayAuthException("缺少 Wisle 登录凭据，请重新登录")
        val url = buildWsUrl(serverUrl, currentSpaceId)
        _status.value = "正在连接 Wisle 云端空间…"
        _transportMode.value = TransportMode.CLOUD
        val request = Request.Builder()
            .url(url)
            .header("Authorization", "Bearer $accessToken")
            .header("X-Wisle-Client-Version", WISLE_CLIENT_VERSION)
            .build()
        socket = http.newWebSocket(request, this)
        try {
            withTimeout(connectTimeoutMs) { ready.await() }
        } catch (error: Throwable) {
            close()
            throw error
        }
    }

    override fun onOpen(webSocket: WebSocket, response: Response) {
        if (disposed || ended.isCompleted) {
            webSocket.close(1000, "Client closed")
            return
        }
        socket = webSocket
    }

    override fun onMessage(webSocket: WebSocket, bytes: ByteString) = onMessage(webSocket, bytes.utf8())

    override fun onMessage(webSocket: WebSocket, text: String) {
        if (disposed || ended.isCompleted) return
        try {
            val frame = Json.parseToJsonElement(text).objectValue()
            when (frame.string("type")) {
                "mobile.hello_ack" -> {
                    val ack = CloudHelloAck(
                        userId = frame.string("userId"),
                        actorUserId = frame.string("actorUserId"),
                        executionOwnerId = frame.string("executionOwnerId"),
                        spaceId = frame.string("spaceId"),
                        role = frame.string("role").ifBlank { "member" },
                        runtimeState = frame.string("runtimeState").ifBlank { "running" },
                        boundDeviceId = frame.string("boundDeviceId").takeIf { it.isNotBlank() },
                        protocolVersion = frame.string("protocolVersion").ifBlank { "2.0" },
                    )
                    if (ack.spaceId.isNotBlank()) currentSpaceId = ack.spaceId
                    lastHelloAck = ack
                    connected = true
                    _transportMode.value = TransportMode.CLOUD
                    _status.value = "已连接"
                    onSpaceAck(ack)
                    ready.complete(Unit)
                    pendingSpaceSelects.entries.forEach { (reqId, pair) ->
                        if (pair.first.isBlank() || pair.first == ack.spaceId) {
                            pendingSpaceSelects.remove(reqId)
                            pair.second.complete(ack)
                        }
                    }
                }
                "mobile.pong" -> {
                    val seq = frame["seq"].number()
                    if (seq != null) {
                        pendingPings.remove(seq)?.complete(Unit)
                    } else {
                        pendingPings.values.forEach { it.complete(Unit) }
                        pendingPings.clear()
                    }
                }
                "dshd.host.rpc.response", "dshd.git.rpc.response" -> {
                    val payload = frame["payload"].objectValue()
                    val reqId = payload.string("requestId")
                    val spaceSelect = pendingSpaceSelects.remove(reqId)
                    if (spaceSelect != null) {
                        if (!payload["ok"].flag()) {
                            spaceSelect.second.completeExceptionally(IllegalStateException(errorText(payload["error"])))
                        } else {
                            spaceSelect.second.complete(lastHelloAck ?: CloudHelloAck(spaceId = spaceSelect.first))
                        }
                        return
                    }
                    val request = pending.remove(reqId) ?: return
                    if (!payload["ok"].flag()) {
                        request.completeExceptionally(IllegalStateException(errorText(payload["error"])))
                    } else {
                        val value = payload["value"] ?: JsonNull
                        if (value is JsonObject && value["ok"] is JsonPrimitive && !value["ok"].flag()) {
                            request.completeExceptionally(
                                IllegalStateException(value.string("message").ifBlank { errorText(value["error"]) }),
                            )
                        } else {
                            request.complete(value)
                        }
                    }
                }
                "dshd.host.mux.frame" -> onMux(frame["payload"].objectValue())
                "error" -> error(frame.string("message").ifBlank { "云端网关连接失败" })
            }
        } catch (error: Throwable) {
            fail(error)
            webSocket.close(4002, "Protocol error")
        }
    }

    private fun sendFrame(frame: JsonObject) {
        synchronized(sendLock) {
            check(socket?.send(frame.toString()) == true) { "云端连接已断开，草稿已保留" }
        }
    }

    private suspend fun rpc(type: String, fields: JsonObject, timeoutMs: Long): JsonElement {
        check(connected) { "云端连接已断开，草稿已保留" }
        val id = UUID.randomUUID().toString()
        val answer = CompletableDeferred<JsonElement>()
        pending[id] = answer
        try {
            val extra = mutableMapOf<String, JsonElement>(
                "type" to JsonPrimitive(type),
                "requestId" to JsonPrimitive(id),
            )
            if (currentSpaceId.isNotBlank() && "spaceId" !in fields) {
                extra["spaceId"] = JsonPrimitive(currentSpaceId)
            }
            sendFrame(JsonObject(fields + extra))
            return withTimeout(timeoutMs) { answer.await() }
        } finally {
            pending.remove(id)
        }
    }

    override suspend fun host(method: String, payload: JsonObject): JsonElement =
        rpc(
            "dshd.host.rpc.request",
            obj("method" to method, "payload" to payload),
            if (method == "pluginManager.installBundle" || method == "pluginManager.removeBundle" || method == "pluginManager.waitForInstall") {
                720_000L
            } else {
                30_000L
            },
        )

    override suspend fun git(action: String, cwd: String, payload: JsonObject): JsonElement =
        rpc(
            "dshd.git.rpc.request",
            obj("action" to action, "cwd" to cwd, "payload" to payload),
            120_000L,
        )

    override fun subscribe() {
        val fields = mutableMapOf<String, JsonElement>(
            "type" to JsonPrimitive("dshd.host.mux.subscribe"),
            "requestId" to JsonPrimitive(UUID.randomUUID().toString()),
        )
        if (currentSpaceId.isNotBlank()) {
            fields["spaceId"] = JsonPrimitive(currentSpaceId)
        }
        sendFrame(JsonObject(fields))
    }

    open suspend fun selectSpace(spaceId: String): CloudHelloAck {
        check(connected) { "云端连接已断开，草稿已保留" }
        val target = spaceId.trim()
        require(target.isNotEmpty()) { "缺少目标 Space ID" }
        val requestId = UUID.randomUUID().toString()
        val deferred = CompletableDeferred<CloudHelloAck>()
        pendingSpaceSelects[requestId] = target to deferred
        try {
            sendFrame(obj("type" to "mobile.space.select", "requestId" to requestId, "spaceId" to target))
            return withTimeout(30_000L) { deferred.await() }
        } finally {
            pendingSpaceSelects.remove(requestId)
        }
    }

    suspend fun ping(timeoutMs: Long = 5_000L) {
        check(connected) { "云端连接已断开" }
        val seq = ++pingSeq
        val deferred = CompletableDeferred<Unit>()
        pendingPings[seq] = deferred
        try {
            sendFrame(obj("type" to "mobile.ping", "seq" to seq))
            withTimeout(timeoutMs) { deferred.await() }
        } finally {
            pendingPings.remove(seq)
        }
    }

    override suspend fun awaitDisconnect(): Throwable = ended.await()

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        val code = response?.code
        val error = when (code) {
            403 -> CloudGatewayAuthException("没有访问该云端空间的权限（403）", "RBAC_SPACE_ACCESS_DENIED")
            401 -> CloudGatewayAuthException("云端登录凭据无效或已过期，请重新登录", "UNAUTHORIZED")
            else -> t
        }
        fail(error)
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        fail(closeError(code, reason))
        webSocket.close(code, reason)
    }

    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        fail(closeError(code, reason))
    }

    private fun closeError(code: Int, reason: String): Throwable {
        val clean = reason.trim()
        return when {
            code == 4003 || clean == "RBAC_SPACE_ACCESS_DENIED" ->
                CloudGatewayAuthException("没有访问该云端空间的权限", "RBAC_SPACE_ACCESS_DENIED")
            code == 4001 || code == 4401 || clean in setOf("UNAUTHORIZED", "AUTH_TIMEOUT", "JWT_IN_QUERY_FORBIDDEN") ->
                CloudGatewayAuthException("云端登录凭据无效或已过期，请重新登录", clean.ifBlank { "UNAUTHORIZED" })
            else -> IllegalStateException(clean.ifBlank { "云端连接已断开，草稿已保留" })
        }
    }

    @Synchronized
    private fun fail(error: Throwable) {
        if (ended.isCompleted) return
        connected = false
        _status.value = error.message ?: "连接失败"
        ready.completeExceptionally(error)
        pending.values.forEach { it.completeExceptionally(error) }
        pending.clear()
        pendingSpaceSelects.values.forEach { it.second.completeExceptionally(error) }
        pendingSpaceSelects.clear()
        pendingPings.values.forEach { it.completeExceptionally(error) }
        pendingPings.clear()
        ended.complete(error)
    }

    override fun close() {
        disposed = true
        fail(CancellationException("连接已关闭"))
        socket?.close(1000, "Client closed")
        socket = null
        if (ownsHttpClient) {
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
    }

    companion object {
        fun defaultHttpClient(): OkHttpClient =
            OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()

        fun normalizeServerUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            require(trimmed.isNotEmpty()) { "请输入 Wisle 服务器地址" }
            val candidate = when {
                trimmed.startsWith("wss://", ignoreCase = true) -> "https://${trimmed.substring(6)}"
                trimmed.startsWith("ws://", ignoreCase = true) -> "http://${trimmed.substring(5)}"
                Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(trimmed) -> trimmed
                else -> {
                    val isLocal = Regex("^(?:localhost|127\\.0\\.0\\.1|\\[::1]|10\\.|192\\.168\\.|172\\.(?:1[6-9]|2\\d|3[01])\\.)").containsMatchIn(trimmed)
                    "${if (isLocal) "http" else "https"}://$trimmed"
                }
            }
            val parsed = candidate.toHttpUrlOrNull()
                ?: throw IllegalArgumentException("Wisle 服务器地址格式无效或协议不支持")
            require(parsed.username.isEmpty() && parsed.password.isEmpty()) { "服务器地址不可包含内嵌账号密码" }
            val path = parsed.encodedPath.trimEnd('/')
            val portSuffix = if ((parsed.scheme == "http" && parsed.port == 80) || (parsed.scheme == "https" && parsed.port == 443)) {
                ""
            } else {
                ":${parsed.port}"
            }
            return "${parsed.scheme}://${parsed.host}$portSuffix$path"
        }

        fun buildWsUrl(serverUrl: String, spaceId: String = ""): HttpUrl {
            val base = normalizeServerUrl(serverUrl).toHttpUrl()
            val builder = base.newBuilder()
                .addPathSegments("mobile/v2/ws")
                .query(null)
                .fragment(null)
            val trimmedSpace = spaceId.trim()
            if (trimmedSpace.isNotEmpty()) {
                builder.addQueryParameter("spaceId", trimmedSpace)
            }
            return builder.build()
        }
    }
}
