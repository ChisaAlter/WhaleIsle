package ai.deepseek.harness.mobile.remote

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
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

const val OFFICIAL_WISLE_CLOUD_URL = "https://whaleisle.net"
val LEGACY_OFFICIAL_WISLE_CLOUD_URLS: Set<String> = setOf("https://cloud.wisle.ai", "https://cloud.wisle.dev")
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
    val sandboxMachineSize: String = "s_1c2g",
    val sandboxMachineSizeExplicit: Boolean? = null,
    val sandboxConfigAllowed: Boolean? = null,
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

@Serializable
data class CloudAuthProvider(
    val id: String,
    val name: String = "",
    val kind: String = "oidc",
    val startUrl: String = "",
)

@Serializable
data class CloudExternalAuthStart(
    val provider: String,
    val name: String = "",
    val kind: String = "",
    val authorizeUrl: String,
    val state: String = "",
    val nonce: String = "",
    val callbackUrl: String = "",
    val expiresAtMs: Long? = null,
)

@Serializable
data class CloudSubscriptionSummary(
    val subscriptionId: String = "",
    val ownerUserId: String = "",
    val planId: String = "free",
    val planName: String = "Free",
    val status: String = "active",
    val billingCycle: String = "monthly",
    val source: String = "default",
    val includedComputeMinutes: Long = 0L,
    val usedComputeMinutes: Long = 0L,
    val remainingComputeMinutes: Long = 0L,
    val currentPeriodStartMs: Long? = null,
    val currentPeriodEndMs: Long? = null,
    val activeSandboxes: Int = 0,
    val maxConcurrentSandboxes: Int = 0,
    val allowedMachineSizes: List<String> = emptyList(),
    val defaultMachineSize: String? = null,
    val sandboxDiskGb: Int = 0,
    val bundleStorageGb: Int = 0,
    val allowCloudSandbox: Boolean = false,
    val allowHandoff: Boolean = false,
    val allowBundleSync: Boolean = false,
    val maxSyncedCredentials: Int = 0,
    val enforcementEnabled: Boolean = false,
)

@Serializable
data class CloudRedeemResult(
    val subscription: CloudSubscriptionSummary? = null,
    val redemption: JsonObject? = null,
)

@Serializable
data class CloudBillingAccount(
    val accountId: String = "",
    val ownerUserId: String = "",
    val balanceCents: Long = 0L,
    val currency: String = "USD",
    val quotaLimitCents: Long? = null,
    val usedThisPeriodCents: Long = 0L,
    val status: String = "active",
    val periodStartMs: Long? = null,
    val updatedAtMs: Long? = null,
    val subscription: CloudSubscriptionSummary? = null,
)

@Serializable
data class CloudBillingLedgerItem(
    val id: String = "",
    val kind: String = "usage",
    val amountCents: Long = 0L,
    val balanceAfterCents: Long = 0L,
    val currency: String = "USD",
    val description: String = "",
    val spaceId: String? = null,
    val createdAtMs: Long = 0L,
)

@Serializable
data class CloudBillingSummary(
    val account: CloudBillingAccount,
    val items: List<CloudBillingLedgerItem> = emptyList(),
    val total: Int = 0,
    val limit: Int = 10,
    val offset: Int = 0,
    val spaceId: String = "",
)

@Serializable
data class CloudLinkedServer(
    val id: String,
    val name: String,
    val serverOrigin: String,
    val serverId: String? = null,
    val oidcProviderId: String = "wisle",
    val oidcClientId: String = "",
    val redirectUri: String = "",
    val allowAnyWisleUser: Boolean = false,
    val createdAtMs: Long = 0L,
    val updatedAtMs: Long = 0L,
    val lastUsedAtMs: Long? = null,
)

@Serializable
data class CloudLinkedServersList(
    val enabled: Boolean = false,
    val issuer: String? = null,
    val servers: List<CloudLinkedServer> = emptyList(),
)

@Serializable
data class CloudLinkedServerSecretResult(
    val server: CloudLinkedServer,
    val oidcClientSecret: String,
    val oidcEnvSnippet: String,
    val oidcIssuer: String? = null,
)

@Serializable
data class CloudLinkedServersCachePayload(
    val officialOrigin: String = "",
    val officialUserId: String = "",
    val updatedAtMs: Long = 0L,
    val servers: List<CloudLinkedServer> = emptyList(),
)

class CloudGatewayAuthException(
    message: String,
    val code: String = "UNAUTHORIZED",
) : IllegalArgumentException(message)

class CloudGatewayForbiddenException(
    message: String,
    val code: String = "RBAC_SPACE_ACCESS_DENIED",
) : IllegalArgumentException(message)

data class CloudRefreshedTokens(
    val accessToken: String,
    val refreshToken: String,
    val expiresAtMs: Long? = null,
)

class CloudApiException(
    message: String,
    val code: String = "CLOUD_API_ERROR",
    val status: Int = 0,
    val retryable: Boolean = false,
) : IllegalStateException(message)

interface CloudGatewayApi {
    suspend fun fetchServerInfo(serverUrl: String): CloudServerInfo
    suspend fun fetchAuthProviders(serverUrl: String): List<CloudAuthProvider>
    suspend fun startExternalAuth(
        serverUrl: String,
        provider: String,
        clientId: String = "wisle-mobile-android",
        redirectUri: String = "",
        codeChallenge: String = "",
        codeChallengeMethod: String = "",
        state: String = "",
        scope: String = "",
    ): CloudExternalAuthStart

    suspend fun fetchBillingSummary(
        serverUrl: String,
        accessToken: String,
        spaceId: String = "",
        limit: Int = 10,
        offset: Int = 0,
        includeLedger: Boolean = true,
    ): CloudBillingSummary

    suspend fun redeemSubscriptionCode(
        serverUrl: String,
        accessToken: String,
        code: String,
        spaceId: String = "",
    ): CloudRedeemResult

    suspend fun updateSpaceSandboxConfig(
        serverUrl: String,
        accessToken: String,
        spaceId: String,
        machineSize: String,
    ): CloudSpaceSummary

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
    suspend fun refreshTokensWithMetadata(serverUrl: String, refreshToken: String): CloudRefreshedTokens {
        val (access, nextRefresh) = refreshTokens(serverUrl, refreshToken)
        return CloudRefreshedTokens(accessToken = access, refreshToken = nextRefresh, expiresAtMs = null)
    }
    suspend fun logout(serverUrl: String, accessToken: String, refreshToken: String = "")

    suspend fun fetchLinkedServers(
        serverUrl: String,
        accessToken: String,
    ): CloudLinkedServersList

    suspend fun createLinkedServer(
        serverUrl: String,
        accessToken: String,
        name: String,
        serverOrigin: String,
        oidcProviderId: String = "wisle",
        allowAnyWisleUser: Boolean = false,
    ): CloudLinkedServerSecretResult

    suspend fun updateLinkedServer(
        serverUrl: String,
        accessToken: String,
        id: String,
        name: String? = null,
        serverId: String? = null,
        allowAnyWisleUser: Boolean? = null,
    ): CloudLinkedServer

    suspend fun rotateLinkedServerSecret(
        serverUrl: String,
        accessToken: String,
        id: String,
    ): CloudLinkedServerSecretResult

    suspend fun deleteLinkedServer(
        serverUrl: String,
        accessToken: String,
        id: String,
    )
}

class OkHttpCloudGatewayApi(
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build(),
) : CloudGatewayApi {
    private val jsonCodec = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }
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
        when (method.uppercase()) {
            "POST" -> reqBuilder.post((body ?: obj()).toString().toRequestBody(jsonMedia))
            "PATCH" -> reqBuilder.patch((body ?: obj()).toString().toRequestBody(jsonMedia))
            "DELETE" -> reqBuilder.delete()
            else -> reqBuilder.get()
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

    private fun sanitizeProviderStartUrl(rawStart: String, fallbackStart: String): String {
        val trimmed = rawStart.trim()
        if (trimmed.isEmpty()) return fallbackStart
        if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed
        return runCatching { CloudGatewayClient.validateSafeExternalHttpUrl(trimmed) }.getOrDefault("")
    }

    override suspend fun fetchAuthProviders(serverUrl: String): List<CloudAuthProvider> {
        val data = executeJson(serverUrl, "/api/v1/auth/providers")
        val rawList = data.objects("providers").ifEmpty { data.objects("items") }
        return rawList.mapNotNull { item ->
            val id = item.string("id").trim()
            if (id.isEmpty()) return@mapNotNull null
            val fallbackStart = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl().newBuilder()
                .addPathSegments("api/v1/auth/external")
                .addPathSegment(id)
                .addPathSegment("start")
                .build()
                .encodedPath
            val safeStart = sanitizeProviderStartUrl(item.string("startUrl"), fallbackStart)
            CloudAuthProvider(
                id = id,
                name = item.string("name").trim().ifEmpty { id },
                kind = item.string("kind").trim().ifEmpty { "oidc" },
                startUrl = safeStart,
            )
        }
    }

    override suspend fun startExternalAuth(
        serverUrl: String,
        provider: String,
        clientId: String,
        redirectUri: String,
        codeChallenge: String,
        codeChallengeMethod: String,
        state: String,
        scope: String,
    ): CloudExternalAuthStart {
        val cleanProvider = provider.trim()
        require(cleanProvider.isNotEmpty()) { "缺少第三方登录提供方 ID" }
        val baseUrl = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl()
        val urlBuilder = baseUrl.newBuilder()
            .addPathSegments("api/v1/auth/external")
            .addPathSegment(cleanProvider)
            .addPathSegment("start")
            .addQueryParameter("format", "json")
        listOf(
            "clientId" to clientId,
            "redirectUri" to redirectUri,
            "codeChallenge" to codeChallenge,
            "codeChallengeMethod" to codeChallengeMethod,
            "state" to state,
            "scope" to scope,
        ).forEach { (key, value) ->
            val trimmed = value.trim()
            if (trimmed.isNotEmpty()) urlBuilder.addQueryParameter(key, trimmed)
        }
        val built = urlBuilder.build()
        val path = built.encodedPath + (built.encodedQuery?.let { "?$it" }.orEmpty())
        val data = executeJson(serverUrl, path)
        val authorizeUrl = CloudGatewayClient.validateSafeExternalHttpUrl(data.string("authorizeUrl"))
        return CloudExternalAuthStart(
            provider = data.string("provider").trim().ifEmpty { cleanProvider },
            name = data.string("name").trim(),
            kind = data.string("kind").trim(),
            authorizeUrl = authorizeUrl,
            state = data.string("state"),
            nonce = data.string("nonce"),
            callbackUrl = data.string("callbackUrl"),
            expiresAtMs = data["expiresAtMs"].number(),
        )
    }

    override suspend fun fetchBillingSummary(
        serverUrl: String,
        accessToken: String,
        spaceId: String,
        limit: Int,
        offset: Int,
        includeLedger: Boolean,
    ): CloudBillingSummary {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanSpace = spaceId.trim()
        val safeLimit = if (limit > 0) limit else 10
        val safeOffset = if (offset >= 0) offset else 0
        val baseUrl = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl()
        val accountBuilder = baseUrl.newBuilder().addPathSegments("api/v1/billing/account")
        if (cleanSpace.isNotEmpty()) accountBuilder.addQueryParameter("spaceId", cleanSpace)
        val accountBuilt = accountBuilder.build()
        val accountPath = accountBuilt.encodedPath + (accountBuilt.encodedQuery?.let { "?$it" }.orEmpty())

        val ledgerBuilder = baseUrl.newBuilder()
            .addPathSegments("api/v1/billing/ledger")
            .addQueryParameter("limit", safeLimit.toString())
            .addQueryParameter("offset", safeOffset.toString())
        if (cleanSpace.isNotEmpty()) ledgerBuilder.addQueryParameter("spaceId", cleanSpace)
        val ledgerBuilt = ledgerBuilder.build()
        val ledgerPath = ledgerBuilt.encodedPath + (ledgerBuilt.encodedQuery?.let { "?$it" }.orEmpty())

        return coroutineScope {
            val accountJob = async {
                val raw = executeJson(serverUrl, accountPath, accessToken = token, spaceId = cleanSpace)
                val acct = jsonCodec.decodeFromJsonElement(CloudBillingAccount.serializer(), raw)
                val rawSpaceId = raw.string("spaceId")
                acct to rawSpaceId
            }
            val ledgerJob = async {
                if (!includeLedger) return@async null
                try {
                    executeJson(serverUrl, ledgerPath, accessToken = token, spaceId = cleanSpace)
                } catch (err: CloudApiException) {
                    if (err.status == 404) null else throw err
                }
            }
            val (account, accountSpaceId) = accountJob.await()
            val rawLedger = ledgerJob.await()
            val items = rawLedger?.objects("items").orEmpty().map { item ->
                jsonCodec.decodeFromJsonElement(CloudBillingLedgerItem.serializer(), item)
            }
            val total = rawLedger?.get("total")?.number()?.toInt() ?: items.size
            val respLimit = rawLedger?.get("limit")?.number()?.toInt() ?: safeLimit
            val respOffset = rawLedger?.get("offset")?.number()?.toInt() ?: safeOffset
            val resolvedSpaceId = accountSpaceId
                .ifBlank { rawLedger?.string("spaceId").orEmpty() }
                .ifBlank { cleanSpace }
            CloudBillingSummary(
                account = account,
                items = items,
                total = total,
                limit = respLimit,
                offset = respOffset,
                spaceId = resolvedSpaceId,
            )
        }
    }

    override suspend fun redeemSubscriptionCode(
        serverUrl: String,
        accessToken: String,
        code: String,
        spaceId: String,
    ): CloudRedeemResult {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanCode = code.trim()
        if (cleanCode.isEmpty()) throw CloudApiException("请输入订阅兑换码", "VALIDATION_ERROR", 400, false)
        val cleanSpace = spaceId.trim()
        val body = if (cleanSpace.isNotEmpty()) {
            obj("code" to cleanCode, "spaceId" to cleanSpace)
        } else {
            obj("code" to cleanCode)
        }
        val data = executeJson(
            serverUrl = serverUrl,
            path = "/api/v1/billing/redeem",
            method = "POST",
            accessToken = token,
            spaceId = cleanSpace,
            body = body,
        )
        val rawSub = data["subscription"] as? JsonObject
        val rawRedemption = data["redemption"] as? JsonObject
        val subId = rawSub?.strictTrimmedId("subscriptionId")
        val subPlan = rawSub?.strictString("planId")
        val redId = rawRedemption?.strictTrimmedId("id")
        val redPlan = rawRedemption?.strictString("planId")
        val redAction = rawRedemption?.strictString("action")
        val validIds = subId != null &&
            redId != null &&
            (subPlan == "pro" || subPlan == "max") &&
            redPlan == subPlan &&
            redAction in setOf("activate", "extend", "upgrade")
        val grantedMinutes = rawRedemption?.strictFiniteNumber("grantedMinutes")
        val durationDays = rawRedemption?.strictFiniteNumber("durationDays")
        val validSubTypes = rawSub != null &&
            listOf("allowCloudSandbox", "allowHandoff", "allowBundleSync", "enforcementEnabled")
                .all { key -> rawSub.strictBoolean(key) != null } &&
            listOf("includedComputeMinutes", "usedComputeMinutes", "remainingComputeMinutes")
                .all { key ->
                    val n = rawSub.strictFiniteNumber(key)
                    n != null && n >= 0.0
                }
        val validRedNumbers = grantedMinutes != null && grantedMinutes >= 0.0 && durationDays != null && durationDays > 0.0
        if (!validIds || !validSubTypes || !validRedNumbers) {
            throw CloudApiException("服务器未返回有效的订阅兑换凭据", "INVALID_RESPONSE", 500, false)
        }
        return jsonCodec.decodeFromJsonElement(CloudRedeemResult.serializer(), data)
    }

    override suspend fun updateSpaceSandboxConfig(
        serverUrl: String,
        accessToken: String,
        spaceId: String,
        machineSize: String,
    ): CloudSpaceSummary {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanSpace = spaceId.trim()
        if (cleanSpace.isEmpty()) throw CloudApiException("缺少目标空间 ID", "VALIDATION_ERROR", 400, false)
        val cleanSize = machineSize.trim()
        if (cleanSize != "s_1c2g" && cleanSize != "m_2c4g") {
            throw CloudApiException("算力规格仅支持 1C/2G (s_1c2g) 或 2C/4G (m_2c4g)", "VALIDATION_ERROR", 400, false)
        }
        val built = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl().newBuilder()
            .addPathSegments("api/v1/spaces")
            .addPathSegment(cleanSpace)
            .addPathSegment("sandbox-config")
            .build()
        val path = built.encodedPath + (built.encodedQuery?.let { "?$it" }.orEmpty())
        val data = executeJson(
            serverUrl = serverUrl,
            path = path,
            method = "PATCH",
            accessToken = token,
            spaceId = cleanSpace,
            body = obj("machineSize" to cleanSize),
        )
        val spaceElement = data["space"]
        val spaceObj = when {
            spaceElement == null || spaceElement is JsonNull -> data
            spaceElement is JsonObject -> spaceElement
            else -> throw CloudApiException("服务器未返回有效的空间算力配置", "INVALID_RESPONSE", 500, false)
        }
        val returnedId = spaceObj.strictString("id")
        val returnedSize = spaceObj.strictString("sandboxMachineSize")
        val validReqBools = spaceObj.strictBoolean("sandboxMachineSizeExplicit") != null &&
            spaceObj.strictBoolean("sandboxConfigAllowed") != null
        val validOwner = spaceObj.containsKey("ownerUserId") && (
            spaceObj["ownerUserId"] is JsonNull ||
                spaceObj.strictTrimmedId("ownerUserId") != null
            )
        if (returnedId != cleanSpace || returnedSize !in setOf("s_1c2g", "m_2c4g") || !validReqBools || !validOwner) {
            throw CloudApiException("服务器未返回有效的空间算力配置", "INVALID_RESPONSE", 500, false)
        }
        return jsonCodec.decodeFromJsonElement(CloudSpaceSummary.serializer(), spaceObj)
    }

    private fun JsonObject.strictTrimmedId(key: String): String? {
        val raw = strictString(key) ?: return null
        return raw.takeIf { it.isNotEmpty() && it.trim() == it }
    }

    private fun JsonObject.strictString(key: String): String? {
        val prim = this[key] as? JsonPrimitive ?: return null
        if (!prim.isString) return null
        return prim.content
    }

    private fun JsonObject.strictBoolean(key: String): Boolean? {
        val prim = this[key] as? JsonPrimitive ?: return null
        if (prim.isString) return null
        return prim.booleanOrNull
    }

    private fun JsonObject.strictFiniteNumber(key: String): Double? {
        val prim = this[key] as? JsonPrimitive ?: return null
        if (prim.isString) return null
        val num = prim.doubleOrNull ?: return null
        return num.takeIf { it.isFinite() }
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

    override suspend fun refreshTokens(serverUrl: String, refreshToken: String): Pair<String, String> =
        refreshTokensWithMetadata(serverUrl, refreshToken).let { it.accessToken to it.refreshToken }

    override suspend fun refreshTokensWithMetadata(serverUrl: String, refreshToken: String): CloudRefreshedTokens {
        val data = executeJson(
            serverUrl,
            "/api/v1/auth/oauth/token",
            method = "POST",
            body = obj("grantType" to "refresh_token", "refreshToken" to refreshToken),
        )
        val nextAccess = data.string("accessToken")
        require(nextAccess.isNotBlank()) { "刷新令牌未返回 accessToken" }
        val nextRefresh = data.string("refreshToken").ifBlank { refreshToken }
        val expiresAtMs = data["expiresAtMs"].number()
            ?: data["expiresInSec"].number()?.let { System.currentTimeMillis() + it * 1000L }
        return CloudRefreshedTokens(accessToken = nextAccess, refreshToken = nextRefresh, expiresAtMs = expiresAtMs)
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

    private fun parseLinkedServer(raw: JsonObject): CloudLinkedServer {
        val decoded = jsonCodec.decodeFromJsonElement(CloudLinkedServer.serializer(), raw)
        if (decoded.id.isBlank() || decoded.name.isBlank()) {
            throw CloudApiException("服务器返回的联邦节点缺少必要标识", "INVALID_RESPONSE", 500, false)
        }
        val cleanOrigin = runCatching { CloudGatewayClient.validateLinkedServerOrigin(decoded.serverOrigin) }
            .getOrElse { err ->
                throw CloudApiException(err.message ?: "联邦节点地址格式无效", "INVALID_RESPONSE", 500, false)
            }
        return decoded.copy(
            id = decoded.id.trim(),
            name = decoded.name.trim(),
            serverOrigin = cleanOrigin,
            oidcProviderId = decoded.oidcProviderId.trim().ifBlank { "wisle" },
        )
    }

    private fun parseLinkedSecretResult(data: JsonObject, fallbackIssuer: String): CloudLinkedServerSecretResult {
        val serverObj = data["server"] as? JsonObject
            ?: throw CloudApiException("服务器未返回联邦节点信息", "INVALID_RESPONSE", 500, false)
        val server = parseLinkedServer(serverObj)
        val secret = data.strictString("oidcClientSecret")?.trim().orEmpty()
        val snippet = data.strictString("oidcEnvSnippet")?.trim().orEmpty()
        if (secret.isBlank() || snippet.isBlank() || secret.contains('\u0000') || snippet.contains('\u0000')) {
            throw CloudApiException("服务器未返回完整的 OIDC 密钥凭据", "INVALID_RESPONSE", 500, false)
        }
        val rawIssuer = data.strictString("oidcIssuer")?.trim().orEmpty()
        val issuer = if (rawIssuer.isNotEmpty()) {
            runCatching { CloudGatewayClient.validateLinkedServerOrigin(rawIssuer) }.getOrDefault(fallbackIssuer)
        } else {
            fallbackIssuer
        }
        return CloudLinkedServerSecretResult(
            server = server,
            oidcClientSecret = secret,
            oidcEnvSnippet = snippet,
            oidcIssuer = issuer,
        )
    }

    override suspend fun fetchLinkedServers(
        serverUrl: String,
        accessToken: String,
    ): CloudLinkedServersList {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val data = try {
            executeJson(serverUrl, "/api/v1/linked-servers", accessToken = token)
        } catch (err: CloudApiException) {
            if (err.status == 404) return CloudLinkedServersList(enabled = false)
            throw err
        }
        val enabled = data["enabled"].flag()
        val rawIssuer = data.strictString("oidcIssuer")?.trim().orEmpty()
        val issuer = if (rawIssuer.isNotEmpty()) {
            runCatching { CloudGatewayClient.validateLinkedServerOrigin(rawIssuer) }.getOrNull()
        } else {
            null
        }
        val servers = data.objects("servers").map(::parseLinkedServer)
        return CloudLinkedServersList(enabled = enabled, issuer = issuer, servers = servers)
    }

    override suspend fun createLinkedServer(
        serverUrl: String,
        accessToken: String,
        name: String,
        serverOrigin: String,
        oidcProviderId: String,
        allowAnyWisleUser: Boolean,
    ): CloudLinkedServerSecretResult {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanName = name.trim()
        if (cleanName.isEmpty()) throw CloudApiException("请输入自建节点名称", "VALIDATION_ERROR", 400, false)
        val cleanOrigin = try {
            CloudGatewayClient.validateLinkedServerOrigin(serverOrigin)
        } catch (err: IllegalArgumentException) {
            throw CloudApiException(err.message ?: "服务器地址格式无效", "VALIDATION_ERROR", 400, false)
        }
        val cleanProvider = oidcProviderId.trim().ifBlank { "wisle" }
        val data = executeJson(
            serverUrl = serverUrl,
            path = "/api/v1/linked-servers",
            method = "POST",
            accessToken = token,
            body = obj(
                "name" to cleanName,
                "serverOrigin" to cleanOrigin,
                "oidcProviderId" to cleanProvider,
                "allowAnyWisleUser" to allowAnyWisleUser,
            ),
        )
        return parseLinkedSecretResult(data, CloudGatewayClient.normalizeServerUrl(serverUrl))
    }

    override suspend fun updateLinkedServer(
        serverUrl: String,
        accessToken: String,
        id: String,
        name: String?,
        serverId: String?,
        allowAnyWisleUser: Boolean?,
    ): CloudLinkedServer {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanId = id.trim()
        if (cleanId.isEmpty()) throw CloudApiException("缺少目标节点 ID", "VALIDATION_ERROR", 400, false)
        val fields = linkedMapOf<String, JsonElement>()
        if (name != null) {
            val cleanName = name.trim()
            if (cleanName.isEmpty()) throw CloudApiException("节点名称不能为空", "VALIDATION_ERROR", 400, false)
            fields["name"] = jsonValue(cleanName)
        }
        if (serverId != null) {
            fields["serverId"] = if (serverId.isBlank()) JsonNull else jsonValue(serverId.trim())
        }
        if (allowAnyWisleUser != null) {
            fields["allowAnyWisleUser"] = jsonValue(allowAnyWisleUser)
        }
        if (fields.isEmpty()) throw CloudApiException("缺少要更新的节点字段", "VALIDATION_ERROR", 400, false)
        val built = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl().newBuilder()
            .addPathSegments("api/v1/linked-servers")
            .addPathSegment(cleanId)
            .build()
        val data = executeJson(
            serverUrl = serverUrl,
            path = built.encodedPath,
            method = "PATCH",
            accessToken = token,
            body = JsonObject(fields),
        )
        val serverObj = (data["server"] as? JsonObject) ?: data
        return parseLinkedServer(serverObj)
    }

    override suspend fun rotateLinkedServerSecret(
        serverUrl: String,
        accessToken: String,
        id: String,
    ): CloudLinkedServerSecretResult {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanId = id.trim()
        if (cleanId.isEmpty()) throw CloudApiException("缺少目标节点 ID", "VALIDATION_ERROR", 400, false)
        val built = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl().newBuilder()
            .addPathSegments("api/v1/linked-servers")
            .addPathSegment(cleanId)
            .addPathSegment("rotate-secret")
            .build()
        val data = executeJson(
            serverUrl = serverUrl,
            path = built.encodedPath,
            method = "POST",
            accessToken = token,
            body = obj(),
        )
        return parseLinkedSecretResult(data, CloudGatewayClient.normalizeServerUrl(serverUrl))
    }

    override suspend fun deleteLinkedServer(
        serverUrl: String,
        accessToken: String,
        id: String,
    ) {
        val token = accessToken.trim()
        if (token.isEmpty()) throw CloudApiException("缺少 Wisle 登录凭据", "UNAUTHORIZED", 401, false)
        val cleanId = id.trim()
        if (cleanId.isEmpty()) throw CloudApiException("缺少目标节点 ID", "VALIDATION_ERROR", 400, false)
        val built = CloudGatewayClient.normalizeServerUrl(serverUrl).toHttpUrl().newBuilder()
            .addPathSegments("api/v1/linked-servers")
            .addPathSegment(cleanId)
            .build()
        executeJson(
            serverUrl = serverUrl,
            path = built.encodedPath,
            method = "DELETE",
            accessToken = token,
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

    override suspend fun probeConnection(timeoutMs: Long) {
        ping(timeoutMs)
    }

    override suspend fun awaitDisconnect(): Throwable = ended.await()

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        val code = response?.code
        val error = when (code) {
            403 -> CloudGatewayForbiddenException("没有访问该云端空间的权限（403）", "RBAC_SPACE_ACCESS_DENIED")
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
                CloudGatewayForbiddenException("没有访问该云端空间的权限", "RBAC_SPACE_ACCESS_DENIED")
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

    override fun abortOnNetworkDrop(reason: String) {
        disposed = true
        fail(IllegalStateException(reason))
        socket?.cancel()
        socket = null
        if (ownsHttpClient) {
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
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

        private fun isLocalOrPrivateHost(host: String): Boolean {
            val clean = host.trim().lowercase().removePrefix("[").removeSuffix("]")
            if (clean == "localhost" || clean == "127.0.0.1" || clean == "::1") return true
            val octets = clean.split('.')
            if (octets.size == 4) {
                val a = octets[0].toIntOrNull()
                val b = octets[1].toIntOrNull()
                val c = octets[2].toIntOrNull()
                val d = octets[3].toIntOrNull()
                if (a != null && b != null && c != null && d != null &&
                    a in 0..255 && b in 0..255 && c in 0..255 && d in 0..255
                ) {
                    if (a == 10 || a == 127) return true
                    if (a == 192 && b == 168) return true
                    if (a == 172 && b in 16..31) return true
                    if (a == 169 && b == 254) return true
                }
            }
            return false
        }

        fun normalizeServerUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            require(trimmed.isNotEmpty()) { "请输入 Wisle 服务器地址" }
            val candidate = when {
                trimmed.startsWith("wss://", ignoreCase = true) -> "https://${trimmed.substring(6)}"
                trimmed.startsWith("ws://", ignoreCase = true) -> "http://${trimmed.substring(5)}"
                Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:").containsMatchIn(trimmed) -> trimmed
                else -> {
                    val hostPart = trimmed.substringBefore('/').substringBefore(':')
                    "${if (isLocalOrPrivateHost(hostPart)) "http" else "https"}://$trimmed"
                }
            }
            val parsed = candidate.toHttpUrlOrNull()
                ?: throw IllegalArgumentException("Wisle 服务器地址格式无效或协议不支持")
            require(parsed.username.isEmpty() && parsed.password.isEmpty()) { "服务器地址不可包含内嵌账号密码" }
            if (parsed.scheme == "http") {
                require(isLocalOrPrivateHost(parsed.host)) { "公网 Wisle 服务器必须使用 HTTPS/WSS 加密连接" }
            }
            val path = parsed.encodedPath.trimEnd('/')
            val portSuffix = if ((parsed.scheme == "http" && parsed.port == 80) || (parsed.scheme == "https" && parsed.port == 443)) {
                ""
            } else {
                ":${parsed.port}"
            }
            return "${parsed.scheme}://${parsed.host}$portSuffix$path"
        }

        fun isLegacyOfficialServerUrl(rawUrl: String): Boolean {
            val clean = runCatching { normalizeServerUrl(rawUrl) }
                .getOrDefault(rawUrl.trim().trimEnd('/').lowercase())
            return clean in LEGACY_OFFICIAL_WISLE_CLOUD_URLS
        }

        fun migrateLegacyOfficialServerUrl(rawUrl: String): String {
            val normalized = normalizeServerUrl(rawUrl)
            return if (normalized in LEGACY_OFFICIAL_WISLE_CLOUD_URLS) OFFICIAL_WISLE_CLOUD_URL else normalized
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

        fun validateSafeExternalHttpUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            val parsed = trimmed.toHttpUrlOrNull()
                ?: throw CloudApiException("仅支持打开 http/https 外部网页链接", "UNSAFE_EXTERNAL_URL", 400, false)
            if (parsed.scheme != "http" && parsed.scheme != "https") {
                throw CloudApiException("仅支持打开 http/https 外部网页链接", "UNSAFE_EXTERNAL_URL", 400, false)
            }
            if (parsed.username.isNotEmpty() || parsed.password.isNotEmpty() || parsed.host.isBlank()) {
                throw CloudApiException("外部链接格式不安全或包含内嵌凭据", "UNSAFE_EXTERNAL_URL", 400, false)
            }
            return parsed.toString()
        }

        fun validateLinkedServerOrigin(rawOrigin: String): String {
            val trimmed = rawOrigin.trim()
            require(trimmed.isNotEmpty()) { "请输入联邦服务器地址" }
            require(!trimmed.contains('?') && !trimmed.contains('#')) { "联邦服务器地址不可包含查询参数或锚点" }
            val normalized = normalizeServerUrl(trimmed)
            val parsed = normalized.toHttpUrl()
            require(parsed.encodedPath.isEmpty() || parsed.encodedPath == "/") {
                "联邦服务器地址必须是纯源地址，不可包含子路径"
            }
            val host = parsed.host.lowercase()
            require(host !in setOf("0.0.0.0", "::", "[::]")) {
                "联邦服务器地址不可使用未指定绑定地址"
            }
            return normalized
        }
    }
}
