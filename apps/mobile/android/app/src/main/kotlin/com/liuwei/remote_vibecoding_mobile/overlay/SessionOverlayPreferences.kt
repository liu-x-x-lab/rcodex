package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.content.SharedPreferences
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import org.json.JSONObject

internal interface SessionOverlayPreferenceStore {
    fun getBoolean(key: String, defaultValue: Boolean): Boolean

    fun getString(key: String): String?

    fun putBoolean(key: String, value: Boolean)

    fun putString(key: String, value: String)

    fun remove(key: String)
}

internal class SharedPreferencesOverlayStore(
    context: Context,
) : SessionOverlayPreferenceStore {
    private val preferences: SharedPreferences = context.getSharedPreferences(
        FLUTTER_PREFERENCES_NAME,
        Context.MODE_PRIVATE,
    )

    override fun getBoolean(key: String, defaultValue: Boolean): Boolean {
        return preferences.getBoolean(key, defaultValue)
    }

    override fun getString(key: String): String? = preferences.getString(key, null)

    override fun putBoolean(key: String, value: Boolean) {
        preferences.edit().putBoolean(key, value).apply()
    }

    override fun putString(key: String, value: String) {
        preferences.edit().putString(key, value).apply()
    }

    override fun remove(key: String) {
        preferences.edit().remove(key).apply()
    }

    private companion object {
        const val FLUTTER_PREFERENCES_NAME = "FlutterSharedPreferences"
    }
}

internal class SessionOverlayPreferences(
    private val store: SessionOverlayPreferenceStore,
) {
    constructor(context: Context) : this(SharedPreferencesOverlayStore(context))

    @Synchronized
    fun isEnabled(): Boolean = store.getBoolean(ENABLED_KEY, false)

    @Synchronized
    fun setEnabled(enabled: Boolean) {
        store.putBoolean(ENABLED_KEY, enabled)
        if (!enabled) {
            store.putBoolean(PERMISSION_REQUEST_PENDING_KEY, false)
        }
    }

    @Synchronized
    fun isPermissionRequestPending(): Boolean {
        return store.getBoolean(PERMISSION_REQUEST_PENDING_KEY, false)
    }

    @Synchronized
    fun setPermissionRequestPending(pending: Boolean) {
        store.putBoolean(PERMISSION_REQUEST_PENDING_KEY, pending)
    }

    @Synchronized
    fun loadPlacement(): SessionOverlayPlacement {
        val side = when (store.getString(SIDE_KEY)) {
            SessionOverlaySide.LEFT.name -> SessionOverlaySide.LEFT
            else -> SessionOverlaySide.RIGHT
        }
        val fraction = store.getString(VERTICAL_FRACTION_KEY)
            ?.toFloatOrNull()
            ?.let(SessionOverlayPolicy::normalizeVerticalFraction)
            ?: SessionOverlayPlacement().verticalFraction
        return SessionOverlayPlacement(side = side, verticalFraction = fraction)
    }

    @Synchronized
    fun savePlacement(placement: SessionOverlayPlacement) {
        store.putString(SIDE_KEY, placement.side.name)
        store.putString(
            VERTICAL_FRACTION_KEY,
            SessionOverlayPolicy.normalizeVerticalFraction(
                placement.verticalFraction,
            ).toString(),
        )
    }

    @Synchronized
    fun unreadSessionIds(
        namespaceId: String,
        sessions: List<WidgetOverlaySessionSummary>,
    ): Set<String> {
        val namespace = normalizeNamespace(namespaceId)
        val bounded = SessionOverlayPolicy.limitCandidates(sessions)
        val initializedKey = initializedKey(namespace)
        val seen = decodeSeen(store.getString(seenKey(namespace)))
        if (!store.getBoolean(initializedKey, false) || seen == null) {
            val baseline = linkedMapOf<String, String>()
            for (session in bounded) {
                val marker = session.resultMarker?.trim().orEmpty()
                if (marker.isNotEmpty()) {
                    baseline[overlaySeenKey(session.kind, session.id)] = marker
                }
            }
            persistSeen(namespace, baseline)
            return emptySet()
        }

        return bounded
            .asSequence()
            .filter { session ->
                SessionOverlayPolicy.isNewResultMarker(
                    candidate = session.resultMarker,
                    seen = seen[overlaySeenKey(session.kind, session.id)],
                )
            }
            .map { overlaySeenKey(it.kind, it.id) }
            .toSet()
    }

    @Synchronized
    fun markSeen(
        namespaceId: String,
        sessionId: String,
        resultMarker: String,
        kind: String = "session",
    ) {
        val namespace = normalizeNamespace(namespaceId)
        val normalizedSessionId = sessionId.trim()
        val normalizedMarker = resultMarker.trim()
        if (normalizedSessionId.isEmpty() || normalizedMarker.isEmpty()) {
            return
        }

        val storageItemKey = overlaySeenKey(kind, normalizedSessionId)
        val seen = decodeSeen(store.getString(seenKey(namespace))) ?: linkedMapOf()
        val current = seen[storageItemKey]
        if (current == normalizedMarker ||
            !SessionOverlayPolicy.isNewResultMarker(normalizedMarker, current)
        ) {
            return
        }
        seen.remove(storageItemKey)
        seen[storageItemKey] = normalizedMarker
        trimSeen(seen)
        persistSeen(namespace, seen)
    }

    @Synchronized
    fun seenResultCount(namespaceId: String): Int {
        return decodeSeen(store.getString(seenKey(normalizeNamespace(namespaceId))))
            ?.size
            ?: 0
    }

    private fun persistSeen(namespace: String, seen: LinkedHashMap<String, String>) {
        trimSeen(seen)
        val json = JSONObject()
        seen.forEach(json::put)
        store.putString(seenKey(namespace), json.toString())
        store.putBoolean(initializedKey(namespace), true)
    }

    private fun decodeSeen(encoded: String?): LinkedHashMap<String, String>? {
        if (encoded.isNullOrBlank()) {
            return null
        }
        return runCatching {
            val json = JSONObject(encoded)
            val result = linkedMapOf<String, String>()
            val keys = json.keys()
            while (keys.hasNext()) {
                val key = keys.next().trim()
                val value = json.optString(key).trim()
                if (key.isNotEmpty() && value.isNotEmpty()) {
                    result[key] = value
                }
            }
            trimSeen(result)
            result
        }.getOrNull()
    }

    private fun trimSeen(seen: LinkedHashMap<String, String>) {
        while (seen.size > MAX_SEEN_RESULTS) {
            val firstKey = seen.keys.firstOrNull() ?: return
            seen.remove(firstKey)
        }
    }

    private fun normalizeNamespace(namespaceId: String): String {
        return namespaceId.trim().ifEmpty { DEFAULT_NAMESPACE }
    }

    private fun seenKey(namespace: String) = "$SEEN_KEY_PREFIX$namespace"

    private fun initializedKey(namespace: String) = "$INITIALIZED_KEY_PREFIX$namespace"

    companion object {
        const val MAX_SEEN_RESULTS = 24
        const val ENABLED_KEY = "flutter.system_session_overlay_enabled_v1"
        const val ACTIVE_NAMESPACE_KEY = "flutter.active_gateway_namespace_id_v1"
        private const val PERMISSION_REQUEST_PENDING_KEY =
            "rcodex_system_overlay_permission_pending_v1"
        private const val SIDE_KEY = "rcodex_system_overlay_side_v1"
        private const val VERTICAL_FRACTION_KEY =
            "rcodex_system_overlay_vertical_fraction_v1"
        private const val SEEN_KEY_PREFIX = "flutter.session_result_seen_v1:"
        private const val INITIALIZED_KEY_PREFIX =
            "flutter.session_result_seen_initialized_v1:"
        private const val DEFAULT_NAMESPACE = "default"

        fun overlaySeenKey(kind: String, targetId: String): String {
            val normalizedKind = kind.trim().lowercase()
            return if (normalizedKind.isEmpty() || normalizedKind == "session") {
                targetId.trim()
            } else {
                "$normalizedKind:${targetId.trim()}"
            }
        }
    }
}
