package com.liuwei.remote_vibecoding_mobile.widget

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class WidgetSummaryClient(private val context: Context) {
    private val preferences
        get() = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)

    fun loadAuthConfig(): WidgetAuthConfig? {
        // Flutter shared_preferences 会在 Android 原生侧为 key 增加 `flutter.` 前缀。
        // widget 专用 key 用于后续兼容隐私模式；旧 key 作为兜底，避免升级后取不到登录态。
        val baseUrl = preferences.getString("flutter.gateway_widget_base_url", null)
            ?: preferences.getString("flutter.gateway_base_url", null)
        val lanBaseUrl = preferences.getString("flutter.gateway_widget_lan_base_url", null)
            ?: preferences.getString("flutter.gateway_lan_base_url", null)
        val connectionMode = preferences.getString("flutter.gateway_widget_connection_mode", null)
            ?: preferences.getString("flutter.gateway_connection_mode", null)
            ?: CONNECTION_MODE_AUTO_LAN
        val token = preferences.getString("flutter.gateway_widget_token", null)
            ?: preferences.getString("flutter.gateway_token", null)
        val namespaceId = preferences
            .getString("flutter.active_gateway_namespace_id_v1", null)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        val normalizedBaseUrl = baseUrl?.trim()?.trimEnd('/')
        val normalizedLanBaseUrl = lanBaseUrl?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() }
        val normalizedToken = token?.trim()
        if (normalizedBaseUrl.isNullOrEmpty() || normalizedToken.isNullOrEmpty()) {
            return null
        }
        return WidgetAuthConfig(
            baseUrl = normalizedBaseUrl,
            token = normalizedToken,
            lanBaseUrl = normalizedLanBaseUrl,
            connectionMode = connectionMode,
            namespaceId = namespaceId,
        )
    }

    fun fetchSummary(config: WidgetAuthConfig): WidgetSummary {
        val lanReachable = config.connectionMode == CONNECTION_MODE_AUTO_LAN &&
            config.lanBaseUrl?.let(::probeGateway) == true
        val candidates = widgetSummaryCandidates(config, lanReachable)
        var lastError: Exception? = null

        for ((index, baseUrl) in candidates.withIndex()) {
            try {
                val fetched = fetchSummaryFrom(baseUrl, config.token)
                persistCachedSummary(config, fetched.body)
                return fetched.summary
            } catch (error: Exception) {
                lastError = error
                val hasNext = index < candidates.lastIndex
                if (!hasNext || !shouldTryNextSummaryEndpoint(error)) {
                    throw error
                }
            }
        }

        throw lastError ?: WidgetSummaryException("summary_unavailable")
    }

    private fun fetchSummaryFrom(baseUrl: String, token: String): FetchedWidgetSummary {
        if (RelayE2eeCryptoNative.parseRelayTarget(baseUrl, "/widget/summary") != null) {
            val e2eeResponse = sharedE2eeClient(context).fetchGet(
                baseUrl = baseUrl,
                innerPath = "/widget/summary",
                token = token,
            )
            return decodeSummaryResponse(e2eeResponse.statusCode, e2eeResponse.body)
        }

        // 小组件后台刷新必须一次请求拿到全部信息，避免桌面刷新时串行打多个接口拖慢 CF 链路。
        val connection = (URL("$baseUrl/widget/summary").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 5000
            readTimeout = 6000
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Accept", "application/json")
        }

        try {
            val statusCode = connection.responseCode
            val body = if (statusCode in 200..299) {
                connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                ""
            }
            return decodeSummaryResponse(statusCode, body)
        } finally {
            connection.disconnect()
        }
    }

    private fun decodeSummaryResponse(statusCode: Int, body: String): FetchedWidgetSummary {
        if (statusCode == HttpURLConnection.HTTP_UNAUTHORIZED) {
            throw WidgetSummaryException("unauthorized")
        }
        if (statusCode !in 200..299) {
            throw WidgetSummaryException("http_$statusCode")
        }
        val summary = WidgetSummaryJsonParser.parse(JSONObject(body))
        return FetchedWidgetSummary(summary, body)
    }

    private fun probeGateway(baseUrl: String): Boolean {
        val connection = (URL("$baseUrl/healthz").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 900
            readTimeout = 1000
            setRequestProperty("Accept", "application/json")
        }

        return try {
            connection.responseCode in 200..399
        } catch (_: Exception) {
            false
        } finally {
            connection.disconnect()
        }
    }

    fun loadCachedSummary(config: WidgetAuthConfig): WidgetCachedSummary? {
        val cachedIdentity = preferences.getString(CACHED_SUMMARY_IDENTITY_KEY, null)
        if (cachedIdentity != widgetConfigIdentity(config)) {
            return null
        }
        val body = preferences.getString(CACHED_SUMMARY_BODY_KEY, null) ?: return null
        val savedAtMillis = preferences.getLong(CACHED_SUMMARY_SAVED_AT_KEY, 0L)
        if (savedAtMillis <= 0L) {
            return null
        }

        return runCatching {
            // 缓存只作为瞬时离线兜底；解析失败说明版本结构不兼容，直接放弃旧缓存。
            WidgetCachedSummary(WidgetSummaryJsonParser.parse(JSONObject(body)), savedAtMillis)
        }.getOrNull()
    }

    internal fun persistCachedSummary(config: WidgetAuthConfig, body: String) {
        // 只缓存已经成功解析过的原始 JSON，失败时展示旧成功状态，避免瞬时网络抖动覆盖桌面。
        preferences.edit()
            .putString(CACHED_SUMMARY_BODY_KEY, body)
            .putLong(CACHED_SUMMARY_SAVED_AT_KEY, System.currentTimeMillis())
            .putString(CACHED_SUMMARY_IDENTITY_KEY, widgetConfigIdentity(config))
            .apply()
    }

    companion object {
        private const val CACHED_SUMMARY_BODY_KEY = "rcodex_widget_last_summary_json"
        private const val CACHED_SUMMARY_SAVED_AT_KEY = "rcodex_widget_last_summary_saved_at"
        private const val CACHED_SUMMARY_IDENTITY_KEY = "rcodex_widget_last_summary_identity"

        @Volatile
        private var e2eeClient: RelayE2eeNativeClient? = null

        private fun sharedE2eeClient(context: Context): RelayE2eeNativeClient {
            return e2eeClient ?: synchronized(this) {
                e2eeClient ?: RelayE2eeNativeClient(
                    pinLookup = { gatewayId ->
                        val prefs = context.applicationContext.getSharedPreferences(
                            "FlutterSharedPreferences",
                            Context.MODE_PRIVATE,
                        )
                        RelayE2eeNativeClient.readPinnedPublicKey(prefs, gatewayId)
                    },
                ).also { e2eeClient = it }
            }
        }
    }
}

private data class FetchedWidgetSummary(
    val summary: WidgetSummary,
    val body: String,
)

class WidgetSummaryException(message: String) : RuntimeException(message)
