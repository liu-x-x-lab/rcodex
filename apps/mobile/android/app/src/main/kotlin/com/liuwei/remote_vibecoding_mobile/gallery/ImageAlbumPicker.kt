package com.liuwei.remote_vibecoding_mobile.gallery

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.ext.SdkExtensions
import android.provider.MediaStore
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max

class ImageAlbumPicker(private val activity: Activity) : MethodChannel.MethodCallHandler {
    private val album = 42140
    private val camera = 42141
    private val permission = 42142
    private val folder = File(activity.cacheDir, "rcodex-media-picker")
    private val worker = Executors.newSingleThreadExecutor()
    private var pending: MethodChannel.Result? = null
    private var capture: File? = null
    private var count = 1
    private var side = 2048
    private var limit = 10485760
    private var gif = false
    private var disposed = false

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        if (call.method == "openAppSettings") {
            result.success(runCatching {
                activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}")))
                true
            }.getOrDefault(false))
            return
        }
        if (call.method !in listOf("pickImages", "capturePhoto")) return result.notImplemented()
        if (disposed || pending != null) return result.error("picker_busy", null, null)
        pending = result
        count = (call.argument<Int>("maxCount") ?: 1).coerceIn(1,20)
        side = (call.argument<Int>("maxSide") ?: 2048).coerceIn(256,4096)
        limit = (call.argument<Int>("maxBytes") ?: 10485760).coerceIn(1,33554432)
        gif = call.argument<Boolean>("preserveGif") == true
        worker.execute {
            runCatching {
                folder.mkdirs()
                val cutoff = System.currentTimeMillis() - 86400000L
                var bytes = 0L
                folder.listFiles()?.sortedByDescending { it.lastModified() }?.forEach {
                    bytes += it.length()
                    if (it.lastModified() < cutoff || bytes > 134217728L) it.delete()
                }
            }
            activity.runOnUiThread {
                if (!disposed) {
                    try {
                        if (call.method == "pickImages") openAlbum()
                        else if (activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openCamera()
                        else activity.requestPermissions(arrayOf(Manifest.permission.CAMERA), permission)
                    } catch (_: Exception) { finish(error = "picker_unavailable") }
                }
            }
        }
    }

    private fun openAlbum() {
        if (Build.VERSION.SDK_INT >= 33 || (Build.VERSION.SDK_INT >= 30 && SdkExtensions.getExtensionVersion(30) >= 2)) {
            try {
                val intent = Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*")
                if (count > 1) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, minOf(count, MediaStore.getPickImagesMaxLimit()))
                activity.startActivityForResult(intent, album)
                return
            } catch (_: Exception) { /* 部分厂商系统未注册系统照片选择器。 */ }
        }
        val intent = if (count == 1) Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI)
            else Intent(Intent.ACTION_GET_CONTENT).setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        activity.startActivityForResult(intent, album)
    }

    fun permissionResult(code: Int, grants: IntArray): Boolean {
        if (code != permission || pending == null) return false
        if (grants.firstOrNull() == PackageManager.PERMISSION_GRANTED) openCamera()
        else finish(error = "camera_permission_denied")
        return true
    }

    private fun openCamera() {
        try {
            val file = File.createTempFile("capture_", ".jpg", folder)
            capture = file
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            activity.startActivityForResult(Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                .putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION), camera)
        } catch (_: Exception) { finish(error = "camera_unavailable") }
    }

    fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if ((code != album && code != camera) || pending == null) return
        if (result != Activity.RESULT_OK) return finish(if (code == album) emptyList<Any>() else null)
        val photo = capture
        val uris = linkedSetOf<Uri>()
        data?.clipData?.let { clip ->
            for (i in 0 until minOf(count, clip.itemCount)) clip.getItemAt(i).uri?.let { uris.add(it) }
        }
        data?.data?.let { uris.add(it) }
        worker.execute {
            try {
                if (code == camera) {
                    val value = normalize(requireNotNull(photo), true)
                    activity.runOnUiThread { finish(value) }
                } else {
                    // 串行处理，坏图按项返回，不丢弃其它已选图片。
                    val values = uris.take(count).map { uri ->
                        try {
                            require(uri.scheme == "content")
                            val tmp = File.createTempFile("input_", ".tmp", folder)
                            try {
                                requireNotNull(activity.contentResolver.openInputStream(uri)).use { input ->
                                    tmp.outputStream().use { out ->
                                        val buf = ByteArray(65536)
                                        var size = 0
                                        while (true) {
                                            val n = input.read(buf)
                                            if (n < 0) break
                                            size += n
                                            if (size > 33554432) throw IllegalArgumentException("too_large")
                                            out.write(buf, 0, n)
                                        }
                                    }
                                }
                                normalize(tmp, false)
                            } finally { tmp.delete() }
                        } catch (e: Exception) { mapOf("error" to reason(e)) }
                    }
                    activity.runOnUiThread { if (values.isEmpty()) finish(error="read_failed") else finish(values) }
                }
            } catch (e: Exception) { activity.runOnUiThread { finish(error=reason(e)) } }
        }
    }

    private fun reason(e: Exception) = when (e.message) {
        "too_large", "empty_file" -> e.message!!
        else -> "read_failed"
    }

    private fun normalize(src: File, photo: Boolean): Map<String, Any> {
        require(src.length() > 0) { "empty_file" }
        require(src.length() <= 33554432) { "too_large" }
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(src.path, options)
        val w = options.outWidth
        val h = options.outHeight
        require(w > 0 && h > 0)
        val mime = options.outMimeType
        val keepGif = gif && mime == "image/gif"
        if (keepGif) require(src.length() <= limit) { "too_large" }
        val ext = when (mime) {
            "image/gif" -> if (keepGif) "gif" else null
            "image/png" -> "png"
            "image/webp" -> "webp"
            "image/jpeg" -> "jpg"
            else -> null
        }
        val original = !photo && ext != null && (keepGif || (max(w,h) <= side && src.length() <= limit))
        val dest = File(folder, "${UUID.randomUUID()}.${if (original) ext else "jpg"}")
        var width = w
        var height = h
        try {
            if (original) src.copyTo(dest)
            else {
                options.inJustDecodeBounds = false
                // 解码峰值限制为不超过目标长边，避免多张 48MP 照片同时分配。
                while (max(w,h) / options.inSampleSize.coerceAtLeast(1) > side)
                    options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
                val orientation = runCatching {
                    ExifInterface(src.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
                }.getOrDefault(1)
                val matrix = Matrix().apply {
                    when (orientation) {
                        2 -> setScale(-1f,1f)
                        3 -> setRotate(180f)
                        4 -> setScale(1f,-1f)
                        5,6,7,8 -> {
                            setRotate(if (orientation == 5 || orientation == 8) -90f else 90f)
                            if (orientation == 5 || orientation == 7) postScale(-1f,1f)
                        }
                    }
                }
                val raw = requireNotNull(BitmapFactory.decodeFile(src.path,options))
                val bmp = Bitmap.createBitmap(raw,0,0,raw.width,raw.height,matrix,true)
                if (raw !== bmp) raw.recycle()
                try {
                    width = bmp.width
                    height = bmp.height
                    for (q in listOf(86,76,64,52)) {
                        dest.outputStream().use { require(bmp.compress(Bitmap.CompressFormat.JPEG,q,it)) }
                        if (dest.length() <= limit) break
                    }
                } finally { bmp.recycle() }
            }
            require(dest.length() in 1L..limit.toLong()) { "too_large" }
            return mapOf("path" to dest.path, "fileName" to dest.name, "sizeBytes" to dest.length(),
                "mimeType" to (if (original) mime!! else "image/jpeg"), "width" to width, "height" to height)
        } catch (e: Exception) { dest.delete(); throw e }
    }

    private fun finish(value: Any? = null, error: String? = null) {
        capture?.delete()
        capture = null
        val reply = pending ?: return
        pending = null
        if (error == null) reply.success(value) else reply.error(error, null, null)
    }

    fun dispose() {
        disposed = true
        finish()
        worker.shutdown()
    }
}
