package com.liuwei.remote_vibecoding_mobile.gallery

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File

class ImageGallerySaver(private val activity: Activity) {
    companion object {
        const val permissionRequestCode = 42131
        private const val maxImageBytes = 25L * 1024L * 1024L
    }

    private data class PendingSave(
        val source: File,
        val mimeType: String,
        val fileName: String,
        val result: MethodChannel.Result,
    )

    private var pendingSave: PendingSave? = null

    fun getSaveCacheDirectory(result: MethodChannel.Result) {
        try {
            val directory = File(activity.cacheDir, "image-save")
            if (!directory.exists() && !directory.mkdirs()) {
                result.error("cache_directory_unavailable", "Unable to create image save cache.", null)
                return
            }
            result.success(directory.canonicalPath)
        } catch (error: Exception) {
            result.error(
                "cache_directory_unavailable",
                error.message ?: "Unable to prepare image save cache.",
                null,
            )
        }
    }

    fun save(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        val mimeType = normalizeMimeType(call.argument<String>("mimeType"))
        val fileName = normalizeFileName(call.argument<String>("fileName"), mimeType)
        val source = validateSource(path, result) ?: return
        if (mimeType == null || fileName == null) {
            result.error("invalid_image", "Unsupported image type.", null)
            return
        }

        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P && !hasLegacyWritePermission()) {
            if (pendingSave != null) {
                result.error("save_in_progress", "Another image is being saved.", null)
                return
            }
            pendingSave = PendingSave(source, mimeType, fileName, result)
            activity.requestPermissions(
                arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE),
                permissionRequestCode,
            )
            return
        }

        saveValidated(source, mimeType, fileName, result)
    }

    fun share(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        val mimeType = normalizeMimeType(call.argument<String>("mimeType"))
        val subject = call.argument<String>("subject")?.trim()?.takeIf { it.isNotEmpty() }
        val source = validateSource(path, result) ?: return
        if (mimeType == null) {
            result.error("invalid_image", "Unsupported image type.", null)
            return
        }
        try {
            val cacheRoot = activity.cacheDir.canonicalFile
            val shareFile = if (
                source.path == cacheRoot.path ||
                source.path.startsWith(cacheRoot.path + File.separator)
            ) {
                source
            } else {
                val directory = File(cacheRoot, "image-share")
                if (!directory.exists()) directory.mkdirs()
                val target = uniqueTarget(directory, source.name)
                source.copyTo(target, overwrite = true)
                target
            }
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                shareFile,
            )
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                if (subject != null) {
                    putExtra(Intent.EXTRA_SUBJECT, subject)
                }
                clipData = ClipData.newRawUri(null, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(sendIntent, subject)
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.startActivity(chooser)
            result.success(true)
        } catch (_: ActivityNotFoundException) {
            result.error("share_unavailable", "No share target available.", null)
        } catch (error: Exception) {
            result.error("share_failed", error.message ?: "Failed to share image.", null)
        }
    }

    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray): Boolean {
        if (requestCode != permissionRequestCode) return false

        val pending = pendingSave
        pendingSave = null
        if (pending == null) return true

        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            saveValidated(pending.source, pending.mimeType, pending.fileName, pending.result)
            return true
        }

        val permanentlyDenied = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
            !activity.shouldShowRequestPermissionRationale(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        pending.result.error(
            if (permanentlyDenied) "permission_permanently_denied" else "permission_denied",
            "Photo library write permission was denied.",
            null,
        )
        return true
    }

    private fun saveValidated(
        source: File,
        mimeType: String,
        fileName: String,
        result: MethodChannel.Result,
    ) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                saveWithMediaStore(source, mimeType, fileName)
            } else {
                saveLegacy(source, mimeType, fileName)
            }
            result.success(true)
        } catch (error: Exception) {
            result.error("save_failed", error.message ?: "Failed to save image.", null)
        }
    }

    private fun saveWithMediaStore(source: File, mimeType: String, fileName: String) {
        val resolver = activity.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
            put(MediaStore.Images.Media.MIME_TYPE, mimeType)
            put(
                MediaStore.Images.Media.RELATIVE_PATH,
                Environment.DIRECTORY_PICTURES + File.separator + "rCodex",
            )
            put(MediaStore.Images.Media.IS_PENDING, 1)
        }
        val target = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException("Unable to create gallery item.")
        try {
            resolver.openOutputStream(target, "w").use { output ->
                if (output == null) throw IllegalStateException("Unable to open gallery item.")
                source.inputStream().buffered().use { input -> input.copyTo(output) }
            }
            values.clear()
            values.put(MediaStore.Images.Media.IS_PENDING, 0)
            resolver.update(target, values, null, null)
        } catch (error: Exception) {
            resolver.delete(target, null, null)
            throw error
        }
    }

    @Suppress("DEPRECATION")
    private fun saveLegacy(source: File, mimeType: String, fileName: String) {
        val pictures = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES)
        val directory = File(pictures, "rCodex")
        if (!directory.exists() && !directory.mkdirs()) {
            throw IllegalStateException("Unable to create gallery directory.")
        }
        val target = uniqueTarget(directory, fileName)
        try {
            source.inputStream().buffered().use { input ->
                target.outputStream().buffered().use { output -> input.copyTo(output) }
            }
        } catch (error: Exception) {
            target.delete()
            throw error
        }
        MediaScannerConnection.scanFile(
            activity,
            arrayOf(target.absolutePath),
            arrayOf(mimeType),
            null,
        )
    }

    private fun validateSource(path: String?, result: MethodChannel.Result): File? {
        if (path.isNullOrBlank()) {
            result.error("invalid_path", "Image path is missing.", null)
            return null
        }
        val source = try {
            File(path).canonicalFile
        } catch (error: Exception) {
            result.error("invalid_path", "Image path is invalid.", null)
            return null
        }
        val allowedRoots = listOfNotNull(
            activity.cacheDir,
            activity.externalCacheDir,
            activity.filesDir,
        ).map { it.canonicalFile }
        val allowed = allowedRoots.any { root ->
            source.path == root.path || source.path.startsWith(root.path + File.separator)
        }
        if (!allowed) {
            result.error("invalid_path", "Image is outside app storage.", null)
            return null
        }
        if (!source.isFile || !source.exists() || source.length() <= 0L) {
            result.error("image_unavailable", "Image file was not found.", null)
            return null
        }
        if (source.length() > maxImageBytes) {
            result.error("image_too_large", "Image exceeds the size limit.", null)
            return null
        }
        return source
    }

    private fun hasLegacyWritePermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
            activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
            PackageManager.PERMISSION_GRANTED
    }

    private fun normalizeMimeType(value: String?): String? {
        val normalized = value?.trim()?.lowercase() ?: return null
        return normalized.takeIf {
            it == "image/png" ||
                it == "image/jpeg" ||
                it == "image/jpg" ||
                it == "image/webp" ||
                it == "image/gif" ||
                it == "image/heic" ||
                it == "image/heif"
        }
    }

    private fun normalizeFileName(value: String?, mimeType: String?): String? {
        if (mimeType == null) return null
        val extension = when (mimeType) {
            "image/jpeg", "image/jpg" -> ".jpg"
            "image/webp" -> ".webp"
            "image/gif" -> ".gif"
            "image/heic", "image/heif" -> ".heic"
            else -> ".png"
        }
        val raw = value?.trim().orEmpty()
        var safe = raw.replace(Regex("[\\\\/:*?\"<>|\\p{Cc}]"), "_")
        safe = File(safe).name
        if (safe.isBlank() || safe == "." || safe == "..") safe = "rCodex-image"
        if (!safe.lowercase().endsWith(extension)) {
            safe = safe.substringBeforeLast('.', safe) + extension
        }
        return safe.take(120)
    }

    private fun uniqueTarget(directory: File, fileName: String): File {
        var target = File(directory, fileName)
        if (!target.exists()) return target

        val extensionIndex = fileName.lastIndexOf('.')
        val base = if (extensionIndex > 0) fileName.substring(0, extensionIndex) else fileName
        val extension = if (extensionIndex > 0) fileName.substring(extensionIndex) else ""
        var index = 1
        while (target.exists()) {
            target = File(directory, "$base-$index$extension")
            index += 1
        }
        return target
    }
}
