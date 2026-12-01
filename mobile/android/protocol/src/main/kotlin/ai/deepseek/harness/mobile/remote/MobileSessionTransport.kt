package ai.deepseek.harness.mobile.remote

import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Common transport contract shared between local/relay E2EE `RelayClient`
 * and direct Wisle-Cloud `CloudGatewayClient`.
 */
interface MobileSessionTransport {
    val status: StateFlow<String>
    val transportMode: StateFlow<TransportMode?>
    val connected: Boolean

    suspend fun connect()
    suspend fun host(method: String, payload: JsonObject = obj()): JsonElement
    suspend fun git(action: String, cwd: String, payload: JsonObject = obj()): JsonElement
    fun subscribe()
    suspend fun awaitDisconnect(): Throwable
    fun close()
}
