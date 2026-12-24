package com.liuwei.remote_vibecoding_mobile.widget

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.util.zip.GZIPOutputStream

class RelayE2eeNativeClientTest {
    @Test
    fun `JCA 与 Gateway rcodex-e2ee-v1 向量字节级互通`() {
        val gatewayId = "gw-0123456789abcdef"
        val sessionId = "sess-interop-001"
        val idPub = "BPzJauASjCufVj7XelJiHel1cVlXN_2VY4XnLc4S-1TkxkKpqxGGyk1G_CflW8DHBgQ-uuEcNiWPuYDRCXdsoLc"
        val expectedSafety = "D08F-BD8B-6579-3FE6-0DE6-D8C0"
        val cliPub = "BE18WAzXyqPu6gViK8sCmfJyYWY4FpEalurSWdwWHMCC2Bb2M2xDyDV6ngG3IqPsp09gdfNAralhbZV-1ug19go"
        val srvPub = "BAhASJvK9RbzpvlhZT7aNSYwtdmzGMQ6EgMWy1GxiQqMO5rPeylOMYDfRVIEjGBjzfezcQy7KqovSB4nRBZpS6Q"
        val cliNonce = "ABEiM0RVZneImaq7zN3u_w"
        val srvNonce = "_-7dzLuqmYh3ZlVEMyIRAA"
        val sig = "SYtHpxXQwqY9A7OwG3BgPORl4Wgkb8n0tAxZMKu7KJhf8_jO9mHY7G1v34YO8pBnHFnWQ_Cb5HcLu2rnXZZMiA"
        val sharedB64 = "6h4Mjw/mIyItOA0KbuAB0lbUSVWDPRCNqu59uTgkzKg="
        val expectedC2gKeyB64 = "m52I0JRuHgdvuT9OOc7cnjGXRJlHPLVJlepaqUizZfM="
        val expectedG2cKeyB64 = "bJWBxm1GJaM9LzMIbw4GLFR/p6jc06fokiQF8qrRGGw="
        val expectedC2gIvSaltB64 = "7cKs+Q=="
        val expectedG2cIvSaltB64 = "0xwFTA=="
        val ciphertextB64 = "58eBilIemrdgQ6JHR6jGwLGq7KHmmLsucmJVJm1UKIyVJuCJGIglaHy9H9gAdfkx/xKIuzfddifWYmB3B55WBtZKTw=="

        assertEquals(expectedSafety, RelayE2eeCryptoNative.computeSafetyNumber(gatewayId, idPub))

        val transcript = RelayE2eeCryptoNative.buildHandshakeTranscript(
            gatewayId = gatewayId,
            sessionId = sessionId,
            clientEphemeralPub = cliPub,
            clientNonce = cliNonce,
            serverEphemeralPub = srvPub,
            serverNonce = srvNonce,
        )
        assertTrue(RelayE2eeCryptoNative.verifyHandshakeSignature(transcript, sig, idPub))

        val keys = RelayE2eeCryptoNative.deriveSessionKeys(
            sharedSecret = RelayE2eeCryptoNative.decodeBase64Standard(sharedB64),
            clientNonceBytes = RelayE2eeCryptoNative.decodeBase64UrlNoPad(cliNonce),
            serverNonceBytes = RelayE2eeCryptoNative.decodeBase64UrlNoPad(srvNonce),
            gatewayId = gatewayId,
            sessionId = sessionId,
        )
        assertEquals(expectedC2gKeyB64, RelayE2eeCryptoNative.encodeBase64Standard(keys.c2gKey))
        assertEquals(expectedG2cKeyB64, RelayE2eeCryptoNative.encodeBase64Standard(keys.g2cKey))
        assertEquals(expectedC2gIvSaltB64, RelayE2eeCryptoNative.encodeBase64Standard(keys.c2gIvSalt))
        assertEquals(expectedG2cIvSaltB64, RelayE2eeCryptoNative.encodeBase64Standard(keys.g2cIvSalt))

        val aad = RelayE2eeCryptoNative.buildEnvelopeAad(
            kind = "rpc-res",
            gatewayId = gatewayId,
            sessionId = sessionId,
            seq = 1L,
        )
        val decrypted = RelayE2eeCryptoNative.decryptAesGcm(
            key = keys.g2cKey,
            ivSalt = keys.g2cIvSalt,
            seq = 1L,
            aad = aad,
            ciphertextWithTag = RelayE2eeCryptoNative.decodeBase64Standard(ciphertextB64),
        )
        assertEquals(
            "{\"statusCode\":200,\"headers\":{},\"bodyBase64\":\"e30=\"}",
            String(decrypted, Charsets.UTF_8),
        )
    }

    @Test
    fun `未 Pin 公钥拦截 e2ee_pin_required 且零网络请求`() {
        var calls = 0
        val client = RelayE2eeNativeClient(
            pinLookup = { null },
            transport = { _, _ ->
                calls += 1
                NativeHttpResponse(200, "{}")
            },
        )
        try {
            client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok")
            fail("Expected e2ee_pin_required")
        } catch (error: WidgetSummaryException) {
            assertEquals("e2ee_pin_required", error.message)
        }
        assertEquals(0, calls)
    }

    @Test
    fun `公钥篡改拦截 e2ee_key_mismatch 禁静默 TOFU`() {
        val peer = FakeGatewayPeer("gw-0123456789abcdef")
        val otherPeer = FakeGatewayPeer("gw-0123456789abcdef")
        val client = RelayE2eeNativeClient(
            pinLookup = { otherPeer.identityPubBase64Url },
            transport = { url, body -> peer.handle(url, body) },
        )
        try {
            client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok")
            fail("Expected e2ee_key_mismatch")
        } catch (error: WidgetSummaryException) {
            assertEquals("e2ee_key_mismatch", error.message)
        }
    }

    @Test
    fun `签名伪造拦截 e2ee_signature_invalid`() {
        val peer = FakeGatewayPeer("gw-0123456789abcdef", corruptSignature = true)
        val client = RelayE2eeNativeClient(
            pinLookup = { peer.identityPubBase64Url },
            transport = { url, body -> peer.handle(url, body) },
        )
        try {
            client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok")
            fail("Expected e2ee_signature_invalid")
        } catch (error: WidgetSummaryException) {
            assertEquals("e2ee_signature_invalid", error.message)
        }
    }

    @Test
    fun `正常握手加密 RPC 与 gzip 解压及 401 自动重握手`() {
        val peer = FakeGatewayPeer("gw-0123456789abcdef", gzipResponse = true)
        var rpcCalls = 0
        var expiredInjected = false
        val client = RelayE2eeNativeClient(
            pinLookup = { peer.identityPubBase64Url },
            transport = { url, body ->
                if (url.endsWith("/e2ee/rpc")) {
                    rpcCalls += 1
                    if (rpcCalls == 2 && !expiredInjected) {
                        expiredInjected = true
                        NativeHttpResponse(401, "{\"error\":\"e2ee_session_expired\"}")
                    } else {
                        peer.handle(url, body)
                    }
                } else {
                    peer.handle(url, body)
                }
            },
        )

        val first = client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok-1")
        assertEquals(200, first.statusCode)
        assertTrue(first.body.contains("\"gatewayName\":\"rCodex\""))
        assertEquals(1, peer.handshakeCount)

        // 第二次触发 401 e2ee_session_expired -> 自动重握手并成功返回
        val second = client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok-1")
        assertEquals(200, second.statusCode)
        assertEquals(2, peer.handshakeCount)
    }

    @Test
    fun `seq 重放拦截 e2ee_replay_detected 及 64 位窗口边界`() {
        val window = ReplayWindow64()
        assertFalse(window.canAccept(0L))
        assertFalse(window.canAccept(-1L))
        assertTrue(window.commit(1L))
        assertFalse(window.canAccept(1L))
        assertTrue(window.commit(70L))
        assertFalse(window.canAccept(6L)) // 70 - 6 = 64 越界拒绝
        assertTrue(window.commit(7L))   // 70 - 7 = 63 允许一次
        assertFalse(window.canAccept(7L))

        val peer = FakeGatewayPeer("gw-0123456789abcdef", repeatResSeq = true)
        val client = RelayE2eeNativeClient(
            pinLookup = { peer.identityPubBase64Url },
            transport = { url, body -> peer.handle(url, body) },
        )
        val first = client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok")
        assertEquals(200, first.statusCode)
        try {
            client.fetchGet("https://relay.rcodex.org/gw-0123456789abcdef", "/widget/summary", "tok")
            fail("Expected e2ee_replay_detected")
        } catch (error: WidgetSummaryException) {
            assertEquals("e2ee_replay_detected", error.message)
        }
    }

    private class FakeGatewayPeer(
        private val gatewayId: String,
        private val corruptSignature: Boolean = false,
        private val gzipResponse: Boolean = false,
        private val repeatResSeq: Boolean = false,
    ) {
        private val identityPair: KeyPair = KeyPairGenerator.getInstance("EC").apply {
            initialize(ECGenParameterSpec("secp256r1"))
        }.generateKeyPair()
        val identityPubBase64Url: String = RelayE2eeCryptoNative.encodeBase64UrlNoPad(
            RelayE2eeCryptoNative.encodeUncompressedPoint(identityPair.public as ECPublicKey),
        )

        var handshakeCount = 0
        private var currentSessionId = ""
        private var currentKeys: NativeE2eeSessionKeys? = null
        private var resSeq = 0L

        fun handle(url: String, body: String): NativeHttpResponse {
            return if (url.endsWith(RELAY_E2EE_HANDSHAKE_PATH)) {
                handleHandshake(JSONObject(body))
            } else {
                handleRpc(JSONObject(body))
            }
        }

        private fun handleHandshake(req: JSONObject): NativeHttpResponse {
            handshakeCount += 1
            val clientPub = req.getString("clientEphemeralPub")
            val clientNonce = req.getString("clientNonce")
            val serverEphemeral = RelayE2eeCryptoNative.generateEphemeralP256KeyPair()
            val serverPub = RelayE2eeCryptoNative.encodeBase64UrlNoPad(
                RelayE2eeCryptoNative.encodeUncompressedPoint(serverEphemeral.public as ECPublicKey),
            )
            val serverNonceBytes = RelayE2eeCryptoNative.randomBytes(16)
            val serverNonce = RelayE2eeCryptoNative.encodeBase64UrlNoPad(serverNonceBytes)
            val sessionId = "sess-$handshakeCount"

            val sharedSecret = RelayE2eeCryptoNative.computeEcdhSharedSecret(
                serverEphemeral.private as ECPrivateKey,
                clientPub,
            )
            currentSessionId = sessionId
            currentKeys = RelayE2eeCryptoNative.deriveSessionKeys(
                sharedSecret = sharedSecret,
                clientNonceBytes = RelayE2eeCryptoNative.decodeBase64UrlNoPad(clientNonce),
                serverNonceBytes = serverNonceBytes,
                gatewayId = gatewayId,
                sessionId = sessionId,
            )
            resSeq = 0L

            val transcript = RelayE2eeCryptoNative.buildHandshakeTranscript(
                gatewayId = gatewayId,
                sessionId = sessionId,
                clientEphemeralPub = clientPub,
                clientNonce = clientNonce,
                serverEphemeralPub = serverPub,
                serverNonce = serverNonce,
            )
            val derSig = Signature.getInstance("SHA256withECDSA").run {
                initSign(identityPair.private)
                update(transcript)
                sign()
            }
            val raw64 = derToRaw64(derSig)
            if (corruptSignature) {
                raw64[0] = (raw64[0].toInt() xor 0xff).toByte()
            }
            val sigB64 = RelayE2eeCryptoNative.encodeBase64UrlNoPad(raw64)

            val res = JSONObject().apply {
                put("version", 1)
                put("sessionId", sessionId)
                put("gatewayId", gatewayId)
                put("identityPub", identityPubBase64Url)
                put("safetyNumber", RelayE2eeCryptoNative.computeSafetyNumber(gatewayId, identityPubBase64Url))
                put("serverEphemeralPub", serverPub)
                put("serverNonce", serverNonce)
                put("expiresAt", "2099-01-01T00:00:00Z")
                put("signature", sigB64)
            }.toString()
            return NativeHttpResponse(200, res)
        }

        private fun handleRpc(envelope: JSONObject): NativeHttpResponse {
            val keys = currentKeys ?: return NativeHttpResponse(401, "{\"error\":\"e2ee_session_expired\"}")
            val reqSeq = envelope.getLong("seq")
            val reqAad = RelayE2eeCryptoNative.buildEnvelopeAad("rpc-req", gatewayId, currentSessionId, reqSeq)
            val decryptedReq = RelayE2eeCryptoNative.decryptAesGcm(
                key = keys.c2gKey,
                ivSalt = keys.c2gIvSalt,
                seq = reqSeq,
                aad = reqAad,
                ciphertextWithTag = RelayE2eeCryptoNative.decodeBase64Standard(envelope.getString("ciphertextBase64")),
            )
            val reqJson = JSONObject(String(decryptedReq, Charsets.UTF_8))
            assertEquals("GET", reqJson.getString("method"))
            assertEquals("/widget/summary", reqJson.getString("path"))
            assertEquals("Bearer tok", reqJson.getJSONObject("headers").getString("authorization").take(10))

            val jsonPayload = "{\"gatewayName\":\"rCodex\",\"timestamp\":\"2026-12-09T09:00:00Z\"}".toByteArray(Charsets.UTF_8)
            val bodyBytes = if (gzipResponse) {
                ByteArrayOutputStream().use { out ->
                    GZIPOutputStream(out).use { it.write(jsonPayload) }
                    out.toByteArray()
                }
            } else {
                jsonPayload
            }
            val innerRes = JSONObject().apply {
                put("statusCode", 200)
                put(
                    "headers",
                    JSONObject().apply {
                        if (gzipResponse) put("content-encoding", "gzip")
                    },
                )
                put("bodyBase64", RelayE2eeCryptoNative.encodeBase64Standard(bodyBytes))
            }.toString().toByteArray(Charsets.UTF_8)

            resSeq = if (repeatResSeq && resSeq >= 1L) 1L else resSeq + 1L
            val resAad = RelayE2eeCryptoNative.buildEnvelopeAad("rpc-res", gatewayId, currentSessionId, resSeq)
            val encrypted = RelayE2eeCryptoNative.encryptAesGcm(
                key = keys.g2cKey,
                ivSalt = keys.g2cIvSalt,
                seq = resSeq,
                aad = resAad,
                plaintext = innerRes,
            )
            val resEnvelope = JSONObject().apply {
                put("version", 1)
                put("sessionId", currentSessionId)
                put("seq", resSeq)
                put("ciphertextBase64", RelayE2eeCryptoNative.encodeBase64Standard(encrypted))
            }.toString()
            return NativeHttpResponse(200, resEnvelope)
        }

        private fun derToRaw64(der: ByteArray): ByteArray {
            var idx = 2
            require(der[idx++] == 0x02.toByte())
            val rLen = der[idx++].toInt() and 0xff
            val rBytes = der.copyOfRange(idx, idx + rLen)
            idx += rLen
            require(der[idx++] == 0x02.toByte())
            val sLen = der[idx++].toInt() and 0xff
            val sBytes = der.copyOfRange(idx, idx + sLen)

            val out = ByteArray(64)
            copyUnsigned32(rBytes, out, 0)
            copyUnsigned32(sBytes, out, 32)
            return out
        }

        private fun copyUnsigned32(src: ByteArray, dst: ByteArray, dstOffset: Int) {
            val clean = if (src.size > 32 && src[0] == 0.toByte()) {
                src.copyOfRange(src.size - 32, src.size)
            } else {
                src
            }
            System.arraycopy(clean, 0, dst, dstOffset + (32 - clean.size), clean.size)
        }
    }
}
