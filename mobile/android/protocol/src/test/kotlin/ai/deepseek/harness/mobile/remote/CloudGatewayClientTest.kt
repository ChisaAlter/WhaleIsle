package ai.deepseek.harness.mobile.remote

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class CloudGatewayClientTest {
    @Test
    fun normalizeAndBuildWsUrlNeverPlaceTokensInQueryStringAndRequireTlsForPublicHosts() {
        assertEquals("https://cloud.wisle.ai", CloudGatewayClient.normalizeServerUrl("https://cloud.wisle.ai/"))
        assertEquals("https://cloud.wisle.ai", CloudGatewayClient.normalizeServerUrl("wss://cloud.wisle.ai/"))
        assertEquals("http://127.0.0.1:8787", CloudGatewayClient.normalizeServerUrl("ws://127.0.0.1:8787/"))
        assertEquals("http://192.168.1.20:8787", CloudGatewayClient.normalizeServerUrl("http://192.168.1.20:8787"))
        listOf("http://cloud.wisle.ai", "ws://example.com:8787", "http://125.124.85.212:8080").forEach { insecurePublic ->
            try {
                CloudGatewayClient.normalizeServerUrl(insecurePublic)
                fail("Expected insecure public URL $insecurePublic to be rejected")
            } catch (expected: IllegalArgumentException) {
                assertTrue(expected.message.orEmpty().contains("HTTPS/WSS"))
            }
        }
        val wsUrl = CloudGatewayClient.buildWsUrl("https://cloud.wisle.ai", "spc_1").toString()
        assertEquals("https://cloud.wisle.ai/mobile/v2/ws?spaceId=spc_1", wsUrl)
        assertFalse(wsUrl.contains("token"))
        assertFalse(wsUrl.contains("jwt"))
    }

    @Test
    fun restApiDiscoversServerInfoLogsInAndLoadsSpaces() = runBlocking {
        val server = MockCloudServer(expectedJwt = "jwt_valid_123")
        val http = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()
        try {
            val api = OkHttpCloudGatewayApi(http)
            val info = api.fetchServerInfo(server.baseUrl)
            assertEquals("srv_mock_01", info.serverId)
            assertEquals("self-hosted", info.serverMode)
            assertTrue("password" in info.authMethods)

            try {
                api.loginWithPassword(server.baseUrl, "alice", "wrong-pass", info)
                fail("Expected invalid credentials failure")
            } catch (e: CloudApiException) {
                assertEquals("AUTH_INVALID_CREDENTIALS", e.code)
                assertEquals(401, e.status)
            }

            val session = api.loginWithPassword(server.baseUrl, "alice", "secret123", info)
            assertEquals("jwt_valid_123", session.accessToken)
            assertEquals("spc_personal", session.activeSpaceId)
            assertEquals("alice", session.user?.username)
            assertEquals(2, session.spaces.size)

            val providers = api.fetchAuthProviders(server.baseUrl)
            assertEquals(2, providers.size)
            assertEquals("github", providers[0].id)
            assertEquals("GitHub", providers[0].name)
            assertEquals("/api/v1/auth/external/github/start", providers[0].startUrl)
            assertEquals("", providers[1].startUrl)

            val started = api.startExternalAuth(
                serverUrl = server.baseUrl,
                provider = "github",
                clientId = "wisle-mobile-android",
                codeChallenge = "pkce_chal",
                codeChallengeMethod = "S256",
            )
            assertEquals("github", started.provider)
            assertEquals("https://github.com/login/oauth/authorize?state=s_mob", started.authorizeUrl)
            assertEquals("s_mob", started.state)

            try {
                api.startExternalAuth(server.baseUrl, "evil")
                fail("Expected unsafe authorizeUrl to be rejected")
            } catch (e: CloudApiException) {
                assertEquals("UNSAFE_EXTERNAL_URL", e.code)
            }

            val billing = api.fetchBillingSummary(server.baseUrl, session.accessToken, spaceId = "spc_team")
            assertEquals(1250L, billing.account.balanceCents)
            assertEquals(5000L, billing.account.quotaLimitCents)
            assertEquals(3750L, billing.account.usedThisPeriodCents)
            assertEquals(1, billing.items.size)
            assertEquals(-250L, billing.items[0].amountCents)
        } finally {
            server.close()
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
    }

    @Test
    fun validateSafeExternalHttpUrlAllowsOnlyHttpAndHttpsWithoutUserinfo() {
        assertEquals(
            "https://accounts.example.com/auth?ok=1",
            CloudGatewayClient.validateSafeExternalHttpUrl("https://accounts.example.com/auth?ok=1"),
        )
        listOf("javascript:alert(1)", "file:///etc/passwd", "https://user:pass@evil.example/a").forEach { bad ->
            try {
                CloudGatewayClient.validateSafeExternalHttpUrl(bad)
                fail("Expected $bad to be rejected")
            } catch (e: CloudApiException) {
                assertEquals("UNSAFE_EXTERNAL_URL", e.code)
            }
        }
    }

    @Test
    fun websocketClientAuthenticatesWithBearerHeaderAndRejectsInvalidOrDeniedTokens() = runBlocking {
        val server = MockCloudServer(expectedJwt = "jwt_valid_123")
        val http = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()
        try {
            val badClient = CloudGatewayClient(
                serverUrl = server.baseUrl,
                accessToken = "bad_jwt",
                spaceId = "spc_personal",
                onMux = {},
                http = http,
                ownsHttpClient = false,
            )
            try {
                badClient.connect()
                fail("Expected 4001 unauthorized failure")
            } catch (e: CloudGatewayAuthException) {
                assertEquals("UNAUTHORIZED", e.code)
                assertFalse(badClient.connected)
            } finally {
                badClient.close()
            }

            val deniedClient = CloudGatewayClient(
                serverUrl = server.baseUrl,
                accessToken = "jwt_valid_123",
                spaceId = "spc_forbidden",
                onMux = {},
                http = http,
                ownsHttpClient = false,
            )
            try {
                deniedClient.connect()
                fail("Expected 4003 RBAC failure")
            } catch (e: CloudGatewayForbiddenException) {
                assertEquals("RBAC_SPACE_ACCESS_DENIED", e.code)
                assertFalse(deniedClient.connected)
            } finally {
                deniedClient.close()
            }
        } finally {
            server.close()
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
    }

    @Test
    fun websocketClientSupportsHostGitMuxSelectSpaceAndDisconnectCause() = runBlocking {
        val server = MockCloudServer(expectedJwt = "jwt_valid_123")
        val http = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()
        val muxEvents = CopyOnWriteArrayList<JsonObject>()
        val muxReceived = CompletableDeferred<JsonObject>()
        val client = CloudGatewayClient(
            serverUrl = server.baseUrl,
            accessToken = "jwt_valid_123",
            spaceId = "spc_personal",
            onMux = { payload ->
                muxEvents.add(payload)
                muxReceived.complete(payload)
            },
            http = http,
            ownsHttpClient = false,
        )
        try {
            client.connect()
            assertTrue(client.connected)
            assertEquals(TransportMode.CLOUD, client.transportMode.value)
            assertEquals("usr_alice", client.lastHelloAck?.actorUserId)
            assertEquals("spc_personal", client.lastHelloAck?.spaceId)
            assertEquals("Bearer jwt_valid_123", server.lastAuthHeader)
            assertEquals("0.4.0", server.lastClientVersionHeader)

            client.ping(2_000L)

            val sessions = client.host("session.list", obj()).objectValue()
            assertEquals("ses_1", sessions.objects("items").first().string("sessionId"))
            assertEquals("spc_personal", server.lastRpcSpaceId)

            val git = client.git("git-status", "/repo", obj()).objectValue()
            assertEquals("main", git.string("branch"))

            try {
                client.host("forbidden.op", obj())
                fail("Expected RPC error")
            } catch (e: IllegalStateException) {
                assertTrue(e.message.orEmpty().contains("RBAC_SPACE_ACCESS_DENIED"))
            }

            client.subscribe()
            val frame = withTimeout(3_000L) { muxReceived.await() }
            assertEquals("approval/requested", frame["envelope"].objectValue()["payload"].objectValue().string("type"))

            val switched = client.selectSpace("spc_team")
            assertEquals("spc_team", switched.spaceId)
            assertEquals("member", switched.role)

            client.host("session.list", obj())
            assertEquals("spc_team", server.lastRpcSpaceId)

            server.dropActiveWebSockets()
            val disconnectError = withTimeout(3_000L) { client.awaitDisconnect() }
            assertFalse(client.connected)
            assertTrue(disconnectError !is CloudGatewayAuthException)
        } finally {
            client.close()
            server.close()
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
    }

    @Test
    fun http403OnApiAndWebSocketHandshakeThrowCloudGatewayForbiddenException() = runBlocking {
        val forbiddenSocket = ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"))
        val keepRunning = java.util.concurrent.atomic.AtomicBoolean(true)
        thread(isDaemon = true, name = "mock-403-ws") {
            while (keepRunning.get()) {
                val sock = runCatching { forbiddenSocket.accept() }.getOrNull() ?: break
                sock.use {
                    val body = """{"ok":false,"error":{"code":"RBAC_SPACE_ACCESS_DENIED","message":"没有访问该云端空间的权限"}}"""
                    val payload = body.toByteArray(StandardCharsets.UTF_8)
                    val resp = (
                        "HTTP/1.1 403 Forbidden\r\n" +
                            "Content-Type: application/json\r\n" +
                            "Content-Length: ${payload.size}\r\n" +
                            "Connection: close\r\n\r\n"
                        ).toByteArray(StandardCharsets.US_ASCII) + payload
                    it.getOutputStream().write(resp)
                    it.getOutputStream().flush()
                }
            }
        }
        val http = OkHttpClient.Builder().readTimeout(5, TimeUnit.SECONDS).build()
        val client = CloudGatewayClient(
            serverUrl = "http://127.0.0.1:${forbiddenSocket.localPort}",
            accessToken = "jwt_valid_123",
            spaceId = "spc_forbidden",
            onMux = {},
            http = http,
            ownsHttpClient = false,
        )
        try {
            try {
                client.connect()
                fail("Expected HTTP 403 handshake failure")
            } catch (e: CloudGatewayForbiddenException) {
                assertEquals("RBAC_SPACE_ACCESS_DENIED", e.code)
                assertFalse(client.connected)
            }

            val api = OkHttpCloudGatewayApi(http)
            try {
                api.fetchBillingSummary("http://127.0.0.1:${forbiddenSocket.localPort}", "jwt_valid_123", "spc_forbidden")
                fail("Expected CloudApiException 403")
            } catch (e: CloudApiException) {
                assertEquals(403, e.status)
            }
        } finally {
            keepRunning.set(false)
            client.close()
            runCatching { forbiddenSocket.close() }
            http.dispatcher.executorService.shutdown()
            http.connectionPool.evictAll()
        }
    }

    private class MockCloudServer(private val expectedJwt: String) {
        private val serverSocket = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
        private val activeSockets = CopyOnWriteArrayList<Socket>()
        @Volatile private var running = true
        @Volatile var lastAuthHeader: String = ""
        @Volatile var lastClientVersionHeader: String = ""
        @Volatile var lastRpcSpaceId: String = ""

        val baseUrl: String = "http://127.0.0.1:${serverSocket.localPort}"

        init {
            thread(isDaemon = true, name = "mock-wisle-cloud") {
                while (running) {
                    val clientSocket = runCatching { serverSocket.accept() }.getOrNull() ?: break
                    activeSockets.add(clientSocket)
                    thread(isDaemon = true) { handleSocket(clientSocket) }
                }
            }
        }

        fun dropActiveWebSockets() {
            activeSockets.forEach { runCatching { it.close() } }
        }

        fun close() {
            running = false
            dropActiveWebSockets()
            runCatching { serverSocket.close() }
        }

        private fun handleSocket(socket: Socket) {
            socket.use { sock ->
                val input = BufferedInputStream(sock.getInputStream())
                val output = sock.getOutputStream()
                val headerText = readHttpHeader(input) ?: return
                val lines = headerText.split("\r\n")
                val requestLine = lines.firstOrNull().orEmpty().split(" ")
                if (requestLine.size < 2) return
                val method = requestLine[0]
                val target = requestLine[1]
                val headers = mutableMapOf<String, String>()
                for (line in lines.drop(1)) {
                    val idx = line.indexOf(':')
                    if (idx > 0) {
                        headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
                    }
                }

                if (headers["upgrade"]?.equals("websocket", ignoreCase = true) == true) {
                    handleWebSocket(sock, input, output, target, headers)
                    return
                }

                val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
                val bodyBytes = if (contentLength > 0) readExact(input, contentLength) else ByteArray(0)
                val bodyText = bodyBytes.toString(StandardCharsets.UTF_8)
                val path = target.substringBefore('?')

                val (status, jsonText) = when {
                    method == "GET" && path == "/api/v1/server-info" -> 200 to obj(
                        "ok" to true,
                        "data" to obj(
                            "serverId" to "srv_mock_01",
                            "serverMode" to "self-hosted",
                            "displayName" to "Mock Wisle Server",
                            "protocolVersion" to "1.0",
                            "minClientVersion" to "0.4.0",
                            "authMethods" to listOf("password", "pkce"),
                        ),
                    ).toString()

                    method == "POST" && path == "/api/v1/auth/login" -> {
                        val req = Json.parseToJsonElement(bodyText).objectValue()
                        if (req.string("usernameOrEmail") == "alice" && req.string("password") == "secret123") {
                            200 to obj(
                                "ok" to true,
                                "data" to obj(
                                    "tokenType" to "Bearer",
                                    "accessToken" to expectedJwt,
                                    "refreshToken" to "rt_mock_1",
                                    "expiresInSec" to 900,
                                    "user" to obj("id" to "usr_alice", "username" to "alice", "displayName" to "Alice"),
                                    "defaultSpace" to obj("id" to "spc_personal", "name" to "Alice Personal", "kind" to "personal", "role" to "owner"),
                                ),
                            ).toString()
                        } else {
                            401 to obj(
                                "ok" to false,
                                "error" to obj("code" to "AUTH_INVALID_CREDENTIALS", "message" to "Invalid credentials", "retryable" to false),
                            ).toString()
                        }
                    }

                    method == "GET" && path == "/api/v1/auth/me" -> {
                        if (headers["authorization"] != "Bearer $expectedJwt") {
                            401 to obj("ok" to false, "error" to obj("code" to "UNAUTHORIZED", "message" to "Bad token")).toString()
                        } else {
                            200 to obj(
                                "ok" to true,
                                "data" to obj(
                                    "user" to obj("id" to "usr_alice", "username" to "alice", "displayName" to "Alice"),
                                    "activeSpace" to obj("id" to "spc_personal", "name" to "Alice Personal", "kind" to "personal", "role" to "owner"),
                                    "spaces" to listOf(
                                        obj("id" to "spc_personal", "name" to "Alice Personal", "kind" to "personal", "role" to "owner"),
                                        obj("id" to "spc_team", "name" to "Core Team", "kind" to "team", "role" to "member"),
                                    ),
                                ),
                            ).toString()
                        }
                    }

                    method == "GET" && path == "/api/v1/auth/providers" -> 200 to obj(
                        "ok" to true,
                        "data" to obj(
                            "providers" to listOf(
                                obj("id" to "github", "name" to "GitHub", "kind" to "oauth2", "startUrl" to "/api/v1/auth/external/github/start"),
                                obj("id" to "unsafe", "name" to "Bad", "kind" to "oauth2", "startUrl" to "javascript:alert(1)"),
                            ),
                        ),
                    ).toString()

                    method == "GET" && path == "/api/v1/auth/external/github/start" -> {
                        if (!target.contains("format=json") || !target.contains("codeChallengeMethod=S256")) {
                            400 to obj("ok" to false, "error" to obj("code" to "BAD_QUERY", "message" to "Missing PKCE params")).toString()
                        } else {
                            200 to obj(
                                "ok" to true,
                                "data" to obj(
                                    "provider" to "github",
                                    "name" to "GitHub",
                                    "kind" to "oauth2",
                                    "authorizeUrl" to "https://github.com/login/oauth/authorize?state=s_mob",
                                    "state" to "s_mob",
                                    "expiresAtMs" to 1_900_000_000_000L,
                                ),
                            ).toString()
                        }
                    }

                    method == "GET" && path == "/api/v1/auth/external/evil/start" -> 200 to obj(
                        "ok" to true,
                        "data" to obj("provider" to "evil", "authorizeUrl" to "javascript:alert(1)"),
                    ).toString()

                    method == "GET" && path == "/api/v1/billing/account" -> {
                        if (headers["authorization"] != "Bearer $expectedJwt" || !target.contains("spaceId=spc_team")) {
                            401 to obj("ok" to false, "error" to obj("code" to "UNAUTHORIZED", "message" to "Bad auth or space")).toString()
                        } else {
                            200 to obj(
                                "ok" to true,
                                "data" to obj(
                                    "accountId" to "acct_1",
                                    "ownerUserId" to "usr_alice",
                                    "balanceCents" to 1250L,
                                    "currency" to "USD",
                                    "quotaLimitCents" to 5000L,
                                    "usedThisPeriodCents" to 3750L,
                                    "status" to "active",
                                ),
                            ).toString()
                        }
                    }

                    method == "GET" && path == "/api/v1/billing/ledger" -> {
                        if (headers["authorization"] != "Bearer $expectedJwt") {
                            401 to obj("ok" to false, "error" to obj("code" to "UNAUTHORIZED", "message" to "Bad token")).toString()
                        } else {
                            200 to obj(
                                "ok" to true,
                                "data" to obj(
                                    "items" to listOf(
                                        obj(
                                            "id" to "led_1",
                                            "kind" to "usage",
                                            "amountCents" to -250L,
                                            "balanceAfterCents" to 1250L,
                                            "currency" to "USD",
                                            "description" to "推理用量",
                                            "spaceId" to "spc_team",
                                            "createdAtMs" to 1_800_000_000_000L,
                                        ),
                                    ),
                                    "total" to 1,
                                    "limit" to 10,
                                    "offset" to 0,
                                ),
                            ).toString()
                        }
                    }

                    else -> 404 to obj("ok" to false, "error" to obj("code" to "NOT_FOUND", "message" to "Not found")).toString()
                }

                val body = jsonText.toByteArray(StandardCharsets.UTF_8)
                val responseHeader = (
                    "HTTP/1.1 $status OK\r\n" +
                        "Content-Type: application/json; charset=utf-8\r\n" +
                        "Content-Length: ${body.size}\r\n" +
                        "Connection: close\r\n\r\n"
                    ).toByteArray(StandardCharsets.US_ASCII)
                output.write(responseHeader)
                output.write(body)
                output.flush()
            }
        }

        private fun handleWebSocket(
            socket: Socket,
            input: InputStream,
            output: OutputStream,
            target: String,
            headers: Map<String, String>,
        ) {
            val wsKey = headers["sec-websocket-key"] ?: return
            val accept = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1")
                    .digest((wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").toByteArray(StandardCharsets.US_ASCII)),
            )
            output.write(
                (
                    "HTTP/1.1 101 Switching Protocols\r\n" +
                        "Upgrade: websocket\r\n" +
                        "Connection: Upgrade\r\n" +
                        "Sec-WebSocket-Accept: $accept\r\n\r\n"
                    ).toByteArray(StandardCharsets.US_ASCII),
            )
            output.flush()

            val authHeader = headers["authorization"].orEmpty()
            lastAuthHeader = authHeader
            lastClientVersionHeader = headers["x-wisle-client-version"].orEmpty()

            val query = target.substringAfter('?', "")
            var spaceId = query.split('&')
                .firstOrNull { it.startsWith("spaceId=") }
                ?.substringAfter('=')
                ?.ifBlank { "spc_personal" }
                ?: "spc_personal"

            if (authHeader != "Bearer $expectedJwt") {
                sendWsClose(output, 4001, "UNAUTHORIZED")
                return
            }
            if (spaceId == "spc_forbidden") {
                sendWsClose(output, 4003, "RBAC_SPACE_ACCESS_DENIED")
                return
            }

            sendWsText(
                output,
                obj(
                    "type" to "mobile.hello_ack",
                    "userId" to "usr_alice",
                    "actorUserId" to "usr_alice",
                    "executionOwnerId" to "usr_alice",
                    "spaceId" to spaceId,
                    "role" to if (spaceId == "spc_team") "member" else "owner",
                    "runtimeState" to "running",
                    "protocolVersion" to "2.0",
                ).toString(),
            )

            while (!socket.isClosed) {
                val (opcode, payload) = try {
                    readWsFrame(input)
                } catch (_: EOFException) {
                    break
                } catch (_: Exception) {
                    break
                }
                if (opcode == 0x8) {
                    sendWsClose(output, 1000, "")
                    break
                }
                if (opcode == 0x9) {
                    writeWsFrame(output, 0xA, payload)
                    continue
                }
                if (opcode != 0x1) continue
                val frame = Json.parseToJsonElement(payload.toString(StandardCharsets.UTF_8)).objectValue()
                when (frame.string("type")) {
                    "mobile.ping" -> {
                        sendWsText(output, obj("type" to "mobile.pong", "seq" to (frame["seq"].number() ?: 0)).toString())
                    }
                    "mobile.space.select" -> {
                        spaceId = frame.string("spaceId")
                        sendWsText(
                            output,
                            obj(
                                "type" to "mobile.hello_ack",
                                "userId" to "usr_alice",
                                "actorUserId" to "usr_alice",
                                "executionOwnerId" to "usr_alice",
                                "spaceId" to spaceId,
                                "role" to "member",
                                "runtimeState" to "running",
                                "protocolVersion" to "2.0",
                            ).toString(),
                        )
                    }
                    "dshd.host.mux.subscribe" -> {
                        sendWsText(
                            output,
                            obj(
                                "type" to "dshd.host.rpc.response",
                                "payload" to obj("requestId" to frame.string("requestId"), "ok" to true, "value" to obj("subscribed" to true)),
                            ).toString(),
                        )
                        sendWsText(
                            output,
                            obj(
                                "type" to "dshd.host.mux.frame",
                                "payload" to obj(
                                    "rpcId" to "cloud::$spaceId::1",
                                    "envelope" to obj(
                                        "type" to "server-request",
                                        "rpcId" to "cloud::$spaceId::1",
                                        "payload" to obj(
                                            "type" to "approval/requested",
                                            "sessionId" to "ses_1",
                                            "approvalId" to "apr_1",
                                            "toolName" to "subprocess.exec",
                                        ),
                                    ),
                                ),
                            ).toString(),
                        )
                    }
                    "dshd.host.rpc.request" -> {
                        lastRpcSpaceId = frame.string("spaceId").ifBlank { spaceId }
                        val reqId = frame.string("requestId")
                        val resp = when (frame.string("method")) {
                            "session.list" -> obj(
                                "type" to "dshd.host.rpc.response",
                                "payload" to obj(
                                    "requestId" to reqId,
                                    "ok" to true,
                                    "value" to obj("items" to listOf(obj("sessionId" to "ses_1", "spaceId" to lastRpcSpaceId))),
                                ),
                            )
                            "forbidden.op" -> obj(
                                "type" to "dshd.host.rpc.response",
                                "payload" to obj("requestId" to reqId, "ok" to false, "error" to "RBAC_SPACE_ACCESS_DENIED"),
                            )
                            else -> obj(
                                "type" to "dshd.host.rpc.response",
                                "payload" to obj("requestId" to reqId, "ok" to true, "value" to obj("ok" to true)),
                            )
                        }
                        sendWsText(output, resp.toString())
                    }
                    "dshd.git.rpc.request" -> {
                        val reqId = frame.string("requestId")
                        sendWsText(
                            output,
                            obj(
                                "type" to "dshd.git.rpc.response",
                                "payload" to obj("requestId" to reqId, "ok" to true, "value" to obj("branch" to "main")),
                            ).toString(),
                        )
                    }
                }
            }
        }

        private fun readHttpHeader(input: InputStream): String? {
            val out = ByteArrayOutputStream()
            var state = 0
            while (true) {
                val b = input.read()
                if (b < 0) return null
                out.write(b)
                state = when {
                    state == 0 && b == '\r'.code -> 1
                    state == 1 && b == '\n'.code -> 2
                    state == 2 && b == '\r'.code -> 3
                    state == 3 && b == '\n'.code -> return out.toString(StandardCharsets.US_ASCII)
                    b == '\r'.code -> 1
                    else -> 0
                }
            }
        }

        private fun readExact(input: InputStream, count: Int): ByteArray {
            val buf = ByteArray(count)
            var off = 0
            while (off < count) {
                val n = input.read(buf, off, count - off)
                if (n < 0) throw EOFException("Unexpected EOF")
                off += n
            }
            return buf
        }

        private fun readWsFrame(input: InputStream): Pair<Int, ByteArray> {
            val b0 = input.read()
            val b1 = input.read()
            if (b0 < 0 || b1 < 0) throw EOFException("Closed")
            val opcode = b0 and 0x0F
            val masked = (b1 and 0x80) != 0
            var len = b1 and 0x7F
            if (len == 126) {
                val ext = readExact(input, 2)
                len = ((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)
            } else if (len == 127) {
                val ext = readExact(input, 8)
                var longLen = 0L
                for (i in 0 until 8) {
                    longLen = (longLen shl 8) or (ext[i].toLong() and 0xFF)
                }
                len = longLen.toInt()
            }
            val mask = if (masked) readExact(input, 4) else null
            val payload = readExact(input, len)
            if (mask != null) {
                for (i in payload.indices) {
                    payload[i] = (payload[i].toInt() xor (mask[i % 4].toInt() and 0xFF)).toByte()
                }
            }
            return opcode to payload
        }

        private fun sendWsText(output: OutputStream, text: String) {
            writeWsFrame(output, 0x1, text.toByteArray(StandardCharsets.UTF_8))
        }

        private fun sendWsClose(output: OutputStream, code: Int, reason: String) {
            val reasonBytes = reason.toByteArray(StandardCharsets.UTF_8)
            val payload = ByteArray(2 + reasonBytes.size)
            payload[0] = ((code ushr 8) and 0xFF).toByte()
            payload[1] = (code and 0xFF).toByte()
            System.arraycopy(reasonBytes, 0, payload, 2, reasonBytes.size)
            runCatching { writeWsFrame(output, 0x8, payload) }
        }

        private fun writeWsFrame(output: OutputStream, opcode: Int, payload: ByteArray) {
            synchronized(output) {
                output.write(0x80 or opcode)
                when {
                    payload.size < 126 -> output.write(payload.size)
                    payload.size < 65536 -> {
                        output.write(126)
                        output.write((payload.size ushr 8) and 0xFF)
                        output.write(payload.size and 0xFF)
                    }
                    else -> {
                        output.write(127)
                        val len = payload.size.toLong()
                        for (shift in 56 downTo 0 step 8) {
                            output.write(((len ushr shift) and 0xFF).toInt())
                        }
                    }
                }
                output.write(payload)
                output.flush()
            }
        }
    }
}
