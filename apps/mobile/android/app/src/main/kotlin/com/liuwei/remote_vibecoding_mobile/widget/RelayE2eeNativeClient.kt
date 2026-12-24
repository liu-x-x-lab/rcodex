package com.liuwei.remote_vibecoding_mobile.widget

import android.content.SharedPreferences
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.time.Instant
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal const val RELAY_E2EE_PROTOCOL_VERSION = 1
internal const val RELAY_E2EE_PROTOCOL_TAG = "rcodex-e2ee-v1"
internal const val RELAY_E2EE_HANDSHAKE_PATH = "/e2ee/handshake"
internal const val RELAY_E2EE_RPC_PATH = "/e2ee/rpc"
internal const val RELAY_E2EE_PIN_KEY_PREFIX = "flutter.rcodex_relay_e2ee_pin_"

internal data class RelayE2eeTarget(
    val gatewayId: String,
    val relayBaseUrl: String,
    val innerPath: String,
)

internal data class NativeE2eeSessionKeys(
    val c2gKey: ByteArray,
    val g2cKey: ByteArray,
    val c2gIvSalt: ByteArray,
    val g2cIvSalt: ByteArray,
)

internal data class NativeHttpResponse(
    val statusCode: Int,
    val body: String,
)

internal fun interface RelayE2eeHttpTransport {
    fun postJson(url: String, body: String): NativeHttpResponse
}

internal fun interface RelayE2eePinLookup {
    fun getPinnedPublicKey(gatewayId: String): String?
}

internal class ReplayWindow64 {
    private var highestSeq: Long = 0L
    private var seenMask: Long = 0L

    @Synchronized
    fun canAccept(seq: Long): Boolean {
        if (seq <= 0L) return false
        if (seq > highestSeq) return true
        val offset = highestSeq - seq
        if (offset >= 64L) return false
        return (seenMask and (1L shl offset.toInt())) == 0L
    }

    @Synchronized
    fun commit(seq: Long): Boolean {
        if (!canAccept(seq)) return false
        if (seq > highestSeq) {
            val shift = seq - highestSeq
            seenMask = if (shift >= 64L) {
                1L
            } else {
                (seenMask shl shift.toInt()) or 1L
            }
            highestSeq = seq
            return true
        }
        val offset = highestSeq - seq
        seenMask = seenMask or (1L shl offset.toInt())
        return true
    }
}

internal object RelayE2eeCryptoNative {
    private val relayPrefixRegex = Regex("^/(gw-[a-f0-9]{16})(?:/|$)")
    private val secureRandom = SecureRandom()

    private val p256Spec: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    fun parseRelayTarget(baseUrl: String, innerPath: String): RelayE2eeTarget? {
        val uri = runCatching { URI(baseUrl.trim()) }.getOrNull() ?: return null
        val path = uri.rawPath.orEmpty()
        val match = relayPrefixRegex.find(path) ?: return null
        val gatewayId = match.groupValues[1]
        val prefix = "/$gatewayId"
        val scheme = uri.scheme?.takeIf { it.isNotBlank() } ?: return null
        val host = uri.host?.takeIf { it.isNotBlank() } ?: return null
        val portPart = if (uri.port > 0) ":${uri.port}" else ""
        val relayBaseUrl = "$scheme://$host$portPart$prefix"
        val normalizedInnerPath = if (innerPath.startsWith("/")) innerPath else "/$innerPath"
        return RelayE2eeTarget(
            gatewayId = gatewayId,
            relayBaseUrl = relayBaseUrl,
            innerPath = normalizedInnerPath,
        )
    }

    fun computeSafetyNumber(gatewayId: String, identityPubBase64Url: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$gatewayId:$identityPubBase64Url".toByteArray(Charsets.UTF_8))
        return buildString(35) {
            for (i in 0 until 12) {
                if (i > 0 && i % 2 == 0) append('-')
                append("%02X".format(digest[i].toInt() and 0xff))
            }
        }
    }

    fun buildHandshakeTranscript(
        gatewayId: String,
        sessionId: String,
        clientEphemeralPub: String,
        clientNonce: String,
        serverEphemeralPub: String,
        serverNonce: String,
    ): ByteArray {
        return listOf(
            RELAY_E2EE_PROTOCOL_TAG,
            "handshake",
            gatewayId,
            sessionId,
            clientEphemeralPub,
            clientNonce,
            serverEphemeralPub,
            serverNonce,
        ).joinToString("|").toByteArray(Charsets.UTF_8)
    }

    fun buildEnvelopeAad(
        kind: String,
        gatewayId: String,
        sessionId: String,
        seq: Long,
    ): ByteArray {
        return "$RELAY_E2EE_PROTOCOL_TAG|$kind|$gatewayId|$sessionId|$seq"
            .toByteArray(Charsets.UTF_8)
    }

    fun buildAesGcmNonce(ivSalt: ByteArray, seq: Long): ByteArray {
        require(ivSalt.size == 4 && seq > 0L) { "Invalid AES-GCM nonce parameters" }
        val nonce = ByteArray(12)
        System.arraycopy(ivSalt, 0, nonce, 0, 4)
        var remaining = seq
        for (i in 11 downTo 4) {
            nonce[i] = (remaining and 0xffL).toByte()
            remaining = remaining ushr 8
        }
        return nonce
    }

    fun randomBytes(length: Int): ByteArray {
        return ByteArray(length).also { secureRandom.nextBytes(it) }
    }

    fun generateEphemeralP256KeyPair(): KeyPair {
        val generator = KeyPairGenerator.getInstance("EC")
        generator.initialize(ECGenParameterSpec("secp256r1"), secureRandom)
        return generator.generateKeyPair()
    }

    fun encodeUncompressedPoint(publicKey: ECPublicKey): ByteArray {
        val x = bigIntToFixed32(publicKey.w.affineX)
        val y = bigIntToFixed32(publicKey.w.affineY)
        return ByteArray(65).apply {
            this[0] = 0x04
            System.arraycopy(x, 0, this, 1, 32)
            System.arraycopy(y, 0, this, 33, 32)
        }
    }

    fun decodeUncompressedP256PublicKey(uncompressed: ByteArray): ECPublicKey {
        if (uncompressed.size != 65 || uncompressed[0] != 0x04.toByte()) {
            throw WidgetSummaryException("e2ee_invalid_public_key")
        }
        val x = BigInteger(1, uncompressed.copyOfRange(1, 33))
        val y = BigInteger(1, uncompressed.copyOfRange(33, 65))
        val spec = ECPublicKeySpec(ECPoint(x, y), p256Spec)
        return KeyFactory.getInstance("EC").generatePublic(spec) as ECPublicKey
    }

    fun computeEcdhSharedSecret(
        privateKey: ECPrivateKey,
        peerUncompressedBase64Url: String,
    ): ByteArray {
        val peerBytes = decodeBase64UrlNoPad(peerUncompressedBase64Url)
        val peerKey = decodeUncompressedP256PublicKey(peerBytes)
        val agreement = KeyAgreement.getInstance("ECDH")
        agreement.init(privateKey)
        agreement.doPhase(peerKey, true)
        val raw = agreement.generateSecret()
        return bigIntToFixed32(BigInteger(1, raw))
    }

    fun verifyHandshakeSignature(
        transcript: ByteArray,
        signatureBase64Url: String,
        identityPubBase64Url: String,
    ): Boolean {
        return runCatching {
            val sigRaw = decodeBase64UrlNoPad(signatureBase64Url)
            if (sigRaw.size != 64) return false
            val pubBytes = decodeBase64UrlNoPad(identityPubBase64Url)
            val publicKey = decodeUncompressedP256PublicKey(pubBytes)
            val derSig = encodeRawEcdsa64ToDer(sigRaw)
            val verifier = Signature.getInstance("SHA256withECDSA")
            verifier.initVerify(publicKey)
            verifier.update(transcript)
            verifier.verify(derSig)
        }.getOrDefault(false)
    }

    fun deriveSessionKeys(
        sharedSecret: ByteArray,
        clientNonceBytes: ByteArray,
        serverNonceBytes: ByteArray,
        gatewayId: String,
        sessionId: String,
    ): NativeE2eeSessionKeys {
        val nonceConcat = ByteArray(clientNonceBytes.size + serverNonceBytes.size)
        System.arraycopy(clientNonceBytes, 0, nonceConcat, 0, clientNonceBytes.size)
        System.arraycopy(serverNonceBytes, 0, nonceConcat, clientNonceBytes.size, serverNonceBytes.size)
        val salt = MessageDigest.getInstance("SHA-256").digest(nonceConcat)
        val info = "$RELAY_E2EE_PROTOCOL_TAG|keys|$gatewayId|$sessionId".toByteArray(Charsets.UTF_8)
        val derived = hkdfSha256(salt = salt, ikm = sharedSecret, info = info, length = 72)
        return NativeE2eeSessionKeys(
            c2gKey = derived.copyOfRange(0, 32),
            g2cKey = derived.copyOfRange(32, 64),
            c2gIvSalt = derived.copyOfRange(64, 68),
            g2cIvSalt = derived.copyOfRange(68, 72),
        )
    }

    fun hkdfSha256(
        salt: ByteArray,
        ikm: ByteArray,
        info: ByteArray,
        length: Int,
    ): ByteArray {
        val effectiveSalt = if (salt.isEmpty()) ByteArray(32) else salt
        val prk = hmacSha256(effectiveSalt, ikm)
        val output = ByteArray(length)
        var t = ByteArray(0)
        var offset = 0
        var counter = 1
        while (offset < length) {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            mac.update(t)
            mac.update(info)
            mac.update(counter.toByte())
            t = mac.doFinal()
            val copyLen = minOf(t.size, length - offset)
            System.arraycopy(t, 0, output, offset, copyLen)
            offset += copyLen
            counter += 1
        }
        return output
    }

    fun encryptAesGcm(
        key: ByteArray,
        ivSalt: ByteArray,
        seq: Long,
        aad: ByteArray,
        plaintext: ByteArray,
    ): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val spec = GCMParameterSpec(128, buildAesGcmNonce(ivSalt, seq))
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), spec)
        cipher.updateAAD(aad)
        return cipher.doFinal(plaintext)
    }

    fun decryptAesGcm(
        key: ByteArray,
        ivSalt: ByteArray,
        seq: Long,
        aad: ByteArray,
        ciphertextWithTag: ByteArray,
    ): ByteArray {
        if (ciphertextWithTag.size < 16) {
            throw WidgetSummaryException("e2ee_decrypt_failed")
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val spec = GCMParameterSpec(128, buildAesGcmNonce(ivSalt, seq))
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), spec)
        cipher.updateAAD(aad)
        return cipher.doFinal(ciphertextWithTag)
    }

    private fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    internal fun encodeRawEcdsa64ToDer(raw64: ByteArray): ByteArray {
        val r = toMinimalSignedDerIntBytes(raw64.copyOfRange(0, 32))
        val s = toMinimalSignedDerIntBytes(raw64.copyOfRange(32, 64))
        val totalLen = 2 + r.size + 2 + s.size
        // P-256 两整数 DER 序列总长不超过 72B，单字节长度编码始终合法。
        val out = ByteArray(2 + totalLen)
        var pos = 0
        out[pos++] = 0x30
        out[pos++] = totalLen.toByte()
        out[pos++] = 0x02
        out[pos++] = r.size.toByte()
        System.arraycopy(r, 0, out, pos, r.size)
        pos += r.size
        out[pos++] = 0x02
        out[pos++] = s.size.toByte()
        System.arraycopy(s, 0, out, pos, s.size)
        return out
    }

    private fun toMinimalSignedDerIntBytes(unsigned32: ByteArray): ByteArray {
        var firstNonZero = 0
        while (firstNonZero < unsigned32.size - 1 && unsigned32[firstNonZero] == 0.toByte()) {
            firstNonZero += 1
        }
        val trimmed = unsigned32.copyOfRange(firstNonZero, unsigned32.size)
        return if ((trimmed[0].toInt() and 0x80) != 0) {
            ByteArray(trimmed.size + 1).apply {
                this[0] = 0x00
                System.arraycopy(trimmed, 0, this, 1, trimmed.size)
            }
        } else {
            trimmed
        }
    }

    private fun bigIntToFixed32(value: BigInteger): ByteArray {
        val raw = value.toByteArray()
        val out = ByteArray(32)
        if (raw.size <= 32) {
            System.arraycopy(raw, 0, out, 32 - raw.size, raw.size)
        } else {
            // BigInteger.toByteArray() 对最高位为 1 的正数会前置 1 字节 0x00。
            val srcOffset = raw.size - 32
            System.arraycopy(raw, srcOffset, out, 0, 32)
        }
        return out
    }

    fun encodeBase64UrlNoPad(data: ByteArray): String =
        encodeBase64Internal(data, BASE64_URL_ALPHABET, pad = false)

    fun encodeBase64Standard(data: ByteArray): String =
        encodeBase64Internal(data, BASE64_STD_ALPHABET, pad = true)

    fun decodeBase64UrlNoPad(text: String): ByteArray =
        decodeBase64Internal(text.trim(), urlSafe = true)

    fun decodeBase64Standard(text: String): ByteArray =
        decodeBase64Internal(text.trim(), urlSafe = false)

    private const val BASE64_STD_ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private const val BASE64_URL_ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    private fun encodeBase64Internal(
        data: ByteArray,
        alphabet: String,
        pad: Boolean,
    ): String {
        if (data.isEmpty()) return ""
        val sb = StringBuilder(((data.size + 2) / 3) * 4)
        var i = 0
        while (i < data.size) {
            val b0 = data[i++].toInt() and 0xff
            val hasB1 = i < data.size
            val b1 = if (hasB1) data[i++].toInt() and 0xff else 0
            val hasB2 = i < data.size
            val b2 = if (hasB2) data[i++].toInt() and 0xff else 0
            val triple = (b0 shl 16) or (b1 shl 8) or b2
            sb.append(alphabet[(triple ushr 18) and 0x3f])
            sb.append(alphabet[(triple ushr 12) and 0x3f])
            if (hasB1) {
                sb.append(alphabet[(triple ushr 6) and 0x3f])
            } else if (pad) {
                sb.append('=')
            }
            if (hasB2) {
                sb.append(alphabet[triple and 0x3f])
            } else if (pad) {
                sb.append('=')
            }
        }
        return sb.toString()
    }

    private fun decodeBase64Internal(input: String, urlSafe: Boolean): ByteArray {
        val cleaned = input.replace("\n", "").replace("\r", "").trimEnd('=')
        if (cleaned.isEmpty()) return ByteArray(0)
        val out = ByteArray((cleaned.length * 3) / 4)
        var outIdx = 0
        var buf = 0
        var bits = 0
        for (ch in cleaned) {
            val v = when (ch) {
                in 'A'..'Z' -> ch.code - 'A'.code
                in 'a'..'z' -> ch.code - 'a'.code + 26
                in '0'..'9' -> ch.code - '0'.code + 52
                '+' -> if (!urlSafe) 62 else throw IllegalArgumentException("Invalid base64url char")
                '-' -> if (urlSafe) 62 else throw IllegalArgumentException("Invalid base64 char")
                '/' -> if (!urlSafe) 63 else throw IllegalArgumentException("Invalid base64url char")
                '_' -> if (urlSafe) 63 else throw IllegalArgumentException("Invalid base64 char")
                else -> throw IllegalArgumentException("Invalid base64 char: $ch")
            }
            buf = (buf shl 6) or v
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out[outIdx++] = ((buf ushr bits) and 0xff).toByte()
            }
        }
        return if (outIdx == out.size) out else out.copyOf(outIdx)
    }
}

private class NativeE2eeSession(
    val sessionId: String,
    val gatewayId: String,
    val relayBaseUrl: String,
    val expiresAtMillis: Long,
    val keys: NativeE2eeSessionKeys,
) {
    private var reqSeq: Long = 0L
    val replayWindow = ReplayWindow64()

    @Synchronized
    fun nextReqSeq(): Long {
        reqSeq += 1L
        return reqSeq
    }

    fun isExpired(nowMs: Long = System.currentTimeMillis()): Boolean =
        nowMs + 30_000L >= expiresAtMillis
}

internal class RelayE2eeNativeClient(
    private val pinLookup: RelayE2eePinLookup,
    private val transport: RelayE2eeHttpTransport = defaultHttpTransport,
) {
    private val sessions = HashMap<String, NativeE2eeSession>()
    private val sessionLock = Any()

    fun fetchGet(baseUrl: String, innerPath: String, token: String): NativeHttpResponse {
        val target = RelayE2eeCryptoNative.parseRelayTarget(baseUrl, innerPath)
            ?: throw WidgetSummaryException("invalid_relay_target")
        val pinnedPub = pinLookup.getPinnedPublicKey(target.gatewayId)?.trim().orEmpty()
        if (pinnedPub.isEmpty()) {
            throw WidgetSummaryException("e2ee_pin_required")
        }
        return sendEncryptedGet(target, pinnedPub, token, retried = false)
    }

    fun clearSessions() {
        synchronized(sessionLock) {
            sessions.clear()
        }
    }

    private fun sendEncryptedGet(
        target: RelayE2eeTarget,
        pinnedPub: String,
        token: String,
        retried: Boolean,
    ): NativeHttpResponse {
        val session = ensureSession(target, pinnedPub)
        val seq = session.nextReqSeq()
        val aad = RelayE2eeCryptoNative.buildEnvelopeAad(
            kind = "rpc-req",
            gatewayId = target.gatewayId,
            sessionId = session.sessionId,
            seq = seq,
        )
        val innerHeaders = JSONObject().apply {
            put("authorization", "Bearer $token")
            put("accept", "application/json")
            put("accept-encoding", "gzip")
        }
        val innerPlaintext = JSONObject().apply {
            put("method", "GET")
            put("path", target.innerPath)
            put("headers", innerHeaders)
            put("bodyBase64", "")
        }.toString().toByteArray(Charsets.UTF_8)

        val ciphertext = RelayE2eeCryptoNative.encryptAesGcm(
            key = session.keys.c2gKey,
            ivSalt = session.keys.c2gIvSalt,
            seq = seq,
            aad = aad,
            plaintext = innerPlaintext,
        )
        val rpcEnvelope = JSONObject().apply {
            put("version", RELAY_E2EE_PROTOCOL_VERSION)
            put("sessionId", session.sessionId)
            put("seq", seq)
            put("ciphertextBase64", RelayE2eeCryptoNative.encodeBase64Standard(ciphertext))
        }.toString()

        val outerResponse = transport.postJson(
            "${target.relayBaseUrl}$RELAY_E2EE_RPC_PATH",
            rpcEnvelope,
        )
        if (outerResponse.statusCode == HttpURLConnection.HTTP_UNAUTHORIZED && !retried) {
            val errCode = runCatching {
                JSONObject(outerResponse.body).optString("error", "")
            }.getOrDefault("")
            if (errCode == "e2ee_session_expired") {
                invalidateSession(target.relayBaseUrl, session.sessionId)
                return sendEncryptedGet(target, pinnedPub, token, retried = true)
            }
        }
        if (outerResponse.statusCode != HttpURLConnection.HTTP_OK) {
            throw WidgetSummaryException("http_${outerResponse.statusCode}")
        }

        val resEnvelope = runCatching { JSONObject(outerResponse.body) }.getOrNull()
            ?: throw WidgetSummaryException("e2ee_envelope_invalid")
        if (resEnvelope.optInt("version", -1) != RELAY_E2EE_PROTOCOL_VERSION ||
            resEnvelope.optString("sessionId", "") != session.sessionId
        ) {
            throw WidgetSummaryException("e2ee_envelope_invalid")
        }
        val resSeq = resEnvelope.optLong("seq", 0L)
        if (!session.replayWindow.canAccept(resSeq)) {
            throw WidgetSummaryException("e2ee_replay_detected")
        }
        val ciphertextBase64 = resEnvelope.optString("ciphertextBase64", "")
        if (ciphertextBase64.isEmpty()) {
            throw WidgetSummaryException("e2ee_envelope_invalid")
        }
        val resAad = RelayE2eeCryptoNative.buildEnvelopeAad(
            kind = "rpc-res",
            gatewayId = target.gatewayId,
            sessionId = session.sessionId,
            seq = resSeq,
        )
        val decrypted = RelayE2eeCryptoNative.decryptAesGcm(
            key = session.keys.g2cKey,
            ivSalt = session.keys.g2cIvSalt,
            seq = resSeq,
            aad = resAad,
            ciphertextWithTag = RelayE2eeCryptoNative.decodeBase64Standard(ciphertextBase64),
        )
        session.replayWindow.commit(resSeq)

        val innerJson = JSONObject(String(decrypted, Charsets.UTF_8))
        val statusCode = innerJson.optInt("statusCode", 200)
        val headersObj = innerJson.optJSONObject("headers")
        var isGzip = false
        if (headersObj != null) {
            for (key in headersObj.keys()) {
                if (key.equals("content-encoding", ignoreCase = true)) {
                    val encoding = headersObj.optString(key, "")
                    isGzip = encoding.lowercase().split(',').any { it.trim() == "gzip" }
                }
            }
        }
        val bodyBase64 = innerJson.optString("bodyBase64", "")
        var bodyBytes = if (bodyBase64.isEmpty()) {
            ByteArray(0)
        } else {
            RelayE2eeCryptoNative.decodeBase64Standard(bodyBase64)
        }
        if (isGzip && bodyBytes.isNotEmpty()) {
            bodyBytes = GZIPInputStream(ByteArrayInputStream(bodyBytes)).use { it.readBytes() }
        }
        return NativeHttpResponse(statusCode, String(bodyBytes, Charsets.UTF_8))
    }

    private fun ensureSession(
        target: RelayE2eeTarget,
        pinnedPub: String,
    ): NativeE2eeSession {
        synchronized(sessionLock) {
            val cached = sessions[target.relayBaseUrl]
            if (cached != null && !cached.isExpired()) {
                return cached
            }
            val fresh = performHandshake(target, pinnedPub)
            sessions[target.relayBaseUrl] = fresh
            return fresh
        }
    }

    private fun invalidateSession(relayBaseUrl: String, sessionId: String) {
        synchronized(sessionLock) {
            val current = sessions[relayBaseUrl]
            if (current != null && current.sessionId == sessionId) {
                sessions.remove(relayBaseUrl)
            }
        }
    }

    private fun performHandshake(
        target: RelayE2eeTarget,
        pinnedPub: String,
    ): NativeE2eeSession {
        val ephemeral = RelayE2eeCryptoNative.generateEphemeralP256KeyPair()
        val clientEphemeralPub = RelayE2eeCryptoNative.encodeBase64UrlNoPad(
            RelayE2eeCryptoNative.encodeUncompressedPoint(ephemeral.public as ECPublicKey),
        )
        val clientNonceBytes = RelayE2eeCryptoNative.randomBytes(16)
        val clientNonce = RelayE2eeCryptoNative.encodeBase64UrlNoPad(clientNonceBytes)

        val reqBody = JSONObject().apply {
            put("version", RELAY_E2EE_PROTOCOL_VERSION)
            put("clientEphemeralPub", clientEphemeralPub)
            put("clientNonce", clientNonce)
        }.toString()

        val response = transport.postJson(
            "${target.relayBaseUrl}$RELAY_E2EE_HANDSHAKE_PATH",
            reqBody,
        )
        if (response.statusCode != HttpURLConnection.HTTP_OK) {
            val err = runCatching {
                JSONObject(response.body).optString("error", "")
            }.getOrDefault("")
            throw WidgetSummaryException(
                err.ifEmpty { "e2ee_handshake_failed_${response.statusCode}" },
            )
        }

        val body = runCatching { JSONObject(response.body) }.getOrNull()
            ?: throw WidgetSummaryException("e2ee_handshake_invalid")
        val version = body.optInt("version", -1)
        val sessionId = body.optString("sessionId", "").trim()
        val responseGatewayId = body.optString("gatewayId", "").trim()
        val identityPub = body.optString("identityPub", "").trim()
        val serverSafetyNumber = body.optString("safetyNumber", "").trim()
        val serverEphemeralPub = body.optString("serverEphemeralPub", "").trim()
        val serverNonce = body.optString("serverNonce", "").trim()
        val signature = body.optString("signature", "").trim()
        val expiresAtRaw = body.optString("expiresAt", "").trim()

        if (version != RELAY_E2EE_PROTOCOL_VERSION ||
            responseGatewayId != target.gatewayId ||
            sessionId.isEmpty() ||
            identityPub.isEmpty() ||
            serverEphemeralPub.isEmpty() ||
            serverNonce.isEmpty() ||
            signature.isEmpty()
        ) {
            throw WidgetSummaryException("e2ee_handshake_invalid")
        }

        // 严禁静默 TOFU：必须严格匹配主应用已 Pin 的公钥。
        if (identityPub != pinnedPub) {
            throw WidgetSummaryException("e2ee_key_mismatch")
        }

        val computedSafety = RelayE2eeCryptoNative.computeSafetyNumber(target.gatewayId, identityPub)
        if (serverSafetyNumber.isNotEmpty() && serverSafetyNumber != computedSafety) {
            throw WidgetSummaryException("e2ee_safety_number_mismatch")
        }

        val transcript = RelayE2eeCryptoNative.buildHandshakeTranscript(
            gatewayId = target.gatewayId,
            sessionId = sessionId,
            clientEphemeralPub = clientEphemeralPub,
            clientNonce = clientNonce,
            serverEphemeralPub = serverEphemeralPub,
            serverNonce = serverNonce,
        )
        if (!RelayE2eeCryptoNative.verifyHandshakeSignature(transcript, signature, identityPub)) {
            throw WidgetSummaryException("e2ee_signature_invalid")
        }

        val sharedSecret = RelayE2eeCryptoNative.computeEcdhSharedSecret(
            ephemeral.private as ECPrivateKey,
            serverEphemeralPub,
        )
        val serverNonceBytes = RelayE2eeCryptoNative.decodeBase64UrlNoPad(serverNonce)
        val keys = RelayE2eeCryptoNative.deriveSessionKeys(
            sharedSecret = sharedSecret,
            clientNonceBytes = clientNonceBytes,
            serverNonceBytes = serverNonceBytes,
            gatewayId = target.gatewayId,
            sessionId = sessionId,
        )
        val expiresAtMillis = runCatching { Instant.parse(expiresAtRaw).toEpochMilli() }
            .getOrElse { System.currentTimeMillis() + 23 * 3600 * 1000L }

        return NativeE2eeSession(
            sessionId = sessionId,
            gatewayId = target.gatewayId,
            relayBaseUrl = target.relayBaseUrl,
            expiresAtMillis = expiresAtMillis,
            keys = keys,
        )
    }

    companion object {
        private val defaultHttpTransport = RelayE2eeHttpTransport { url, body ->
            val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 5000
                readTimeout = 6000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Accept", "application/json")
            }
            try {
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                val statusCode = connection.responseCode
                val stream = if (statusCode in 200..299) {
                    connection.inputStream
                } else {
                    connection.errorStream
                }
                val responseBody = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
                NativeHttpResponse(statusCode, responseBody)
            } finally {
                connection.disconnect()
            }
        }

        fun readPinnedPublicKey(preferences: SharedPreferences, gatewayId: String): String? {
            val raw = preferences.getString("$RELAY_E2EE_PIN_KEY_PREFIX$gatewayId", null) ?: return null
            if (raw.isBlank()) return null
            return runCatching {
                JSONObject(raw).optString("publicKey", "").trim().takeIf { it.isNotEmpty() }
            }.getOrNull()
        }
    }
}
