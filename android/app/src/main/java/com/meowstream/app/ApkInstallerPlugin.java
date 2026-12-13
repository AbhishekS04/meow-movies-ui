package com.meowstream.app;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.view.View;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "ApkInstaller")
public class ApkInstallerPlugin extends Plugin {

    static final long MAX_APK_SIZE_BYTES = 150L * 1024L * 1024L; // 150 MB hard cap
    private static final int MAX_REDIRECTS = 5;
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;

    private final AtomicBoolean isDownloading = new AtomicBoolean(false);

    @Override
    public void load() {
        super.load();
        cleanupStaleApks(getContext());
    }

    private static void cleanupStaleApks(Context context) {
        if (context == null) return;
        try {
            File cacheDir = new File(context.getCacheDir(), "apk");
            if (!cacheDir.exists() || !cacheDir.isDirectory()) return;
            File[] files = cacheDir.listFiles();
            if (files == null) return;
            for (File f : files) {
                if (f.isFile() && f.getName().endsWith(".part")) {
                    // Always remove incomplete partial downloads on startup
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (Exception ignored) {
        }
    }

    /**
     * Validates that a download URL (or redirect target) is strictly HTTPS,
     * has no embedded credentials, and does not target private/loopback/link-local IPs.
     */
    static boolean isSafeDownloadUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URL url = new URL(rawUrl.trim());
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            if (url.getUserInfo() != null && !url.getUserInfo().isEmpty()) return false;
            String host = url.getHost();
            if (host == null || host.trim().isEmpty()) return false;
            String lowerHost = host.toLowerCase(Locale.US);
            if ("localhost".equals(lowerHost) || lowerHost.endsWith(".local")) return false;
            if (isPrivateOrLocalIpLiteral(lowerHost)) return false;
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isPrivateOrLocalIpLiteral(String host) {
        String clean = host;
        if (clean.startsWith("[") && clean.endsWith("]")) {
            clean = clean.substring(1, clean.length() - 1);
        }
        String lower = clean.toLowerCase(Locale.US);
        if (!lower.contains(".") && !lower.contains(":")) {
            return true; // Reject single-label intranet or decimal/hex integer IP forms
        }
        // Check literal IPs and, when not an IP literal, resolve DNS to guard against DNS rebinding
        try {
            InetAddress[] addrs = InetAddress.getAllByName(clean);
            if (addrs.length == 0) return true;
            for (InetAddress addr : addrs) {
                if (addr.isAnyLocalAddress()
                        || addr.isLoopbackAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress()
                        || addr.isMulticastAddress()) {
                    return true;
                }
                byte[] raw = addr.getAddress();
                if (raw.length == 4) {
                    int a = raw[0] & 0xFF;
                    int b = raw[1] & 0xFF;
                    // Explicitly block 0.0.0.0/8, 100.64.0.0/10 (CGNAT), 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 10.0.0.0/8, 127.0.0.0/8
                    if (a == 0 || a == 10 || a == 127
                            || (a == 100 && b >= 64 && b <= 127)
                            || (a == 169 && b == 254)
                            || (a == 172 && b >= 16 && b <= 31)
                            || (a == 192 && b == 168)
                            || a >= 224) {
                        return true;
                    }
                } else if (raw.length == 16) {
                    int b0 = raw[0] & 0xFF;
                    int b1 = raw[1] & 0xFF;
                    // Block fc00::/7 (ULA) and fe80::/10 (link-local)
                    if ((b0 & 0xFE) == 0xFC || (b0 == 0xFE && (b1 & 0xC0) == 0x80)) {
                        return true;
                    }
                }
            }
            return false;
        } catch (Exception e) {
            // If offline or unit-testing without DNS, block explicit IP literals on parse failure only
            boolean looksLikeIpv4 = clean.matches("^\\d+\\.\\d+\\.\\d+\\.\\d+$");
            boolean looksLikeIpv6 = clean.contains(":");
            return looksLikeIpv4 || looksLikeIpv6;
        }
    }

    private static boolean isZipMagic(byte[] header, int length) {
        return length >= 4
                && header[0] == 0x50
                && header[1] == 0x4B
                && header[2] == 0x03
                && header[3] == 0x04;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Context unavailable");
                return;
            }
            PackageInfo pInfo = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long versionCode;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                versionCode = pInfo.getLongVersionCode();
            } else {
                versionCode = pInfo.versionCode;
            }

            JSObject ret = new JSObject();
            ret.put("versionName", pInfo.versionName != null ? pInfo.versionName : "1.0.0");
            ret.put("versionCode", versionCode);
            ret.put("packageName", ctx.getPackageName());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to retrieve package info: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getSafeAreaInsets(PluginCall call) {
        Bridge bridge = getBridge();
        if (bridge == null) {
            call.reject("Bridge unavailable");
            return;
        }
        bridge.executeOnMainThread(() -> {
            try {
                Context ctx = getContext();
                if (ctx == null) {
                    call.reject("Context unavailable");
                    return;
                }
                float density = ctx.getResources().getDisplayMetrics().density;
                if (density <= 0f) density = 1f;

                int topPx = 0;
                int bottomPx = 0;

                View webView = bridge.getWebView();
                WindowInsetsCompat rootInsets = webView != null ? ViewCompat.getRootWindowInsets(webView) : null;
                if (rootInsets != null) {
                    Insets top = rootInsets.getInsets(
                            WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    Insets bottom = rootInsets.getInsets(WindowInsetsCompat.Type.navigationBars());
                    topPx = top.top;
                    bottomPx = bottom.bottom;
                }

                if (topPx <= 0) {
                    int resId = ctx.getResources().getIdentifier("status_bar_height", "dimen", "android");
                    if (resId > 0) {
                        topPx = ctx.getResources().getDimensionPixelSize(resId);
                    }
                }

                JSObject ret = new JSObject();
                ret.put("top", Math.round(topPx / density));
                ret.put("bottom", Math.round(bottomPx / density));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to read safe area insets: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ret.put("value", ctx.getPackageManager().canRequestPackageInstalls());
        } else {
            ret.put("value", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            if (ctx == null) {
                call.reject("Context unavailable");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                intent.setData(Uri.parse("package:" + ctx.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(ctx.getPackageManager()) != null) {
                    ctx.startActivity(intent);
                } else {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    fallback.setData(Uri.parse("package:" + ctx.getPackageName()));
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(fallback);
                }
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open install permission settings: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String apkUrl = call.getString("url");
        if (!isSafeDownloadUrl(apkUrl)) {
            call.reject("Invalid or insecure APK URL (HTTPS required)");
            return;
        }

        String expectedSha256 = call.getString("sha256");
        if (expectedSha256 != null) {
            expectedSha256 = expectedSha256.trim().toLowerCase(Locale.US);
            if (!expectedSha256.isEmpty() && !expectedSha256.matches("^[0-9a-f]{64}$")) {
                call.reject("Invalid sha256 checksum format");
                return;
            }
        }
        final String finalExpectedSha256 = (expectedSha256 != null && !expectedSha256.isEmpty()) ? expectedSha256 : null;

        Bridge bridge = getBridge();
        Context context = getContext();
        if (bridge == null || context == null) {
            call.reject("Plugin bridge or context unavailable");
            return;
        }

        if (!isDownloading.compareAndSet(false, true)) {
            call.reject("An APK update download is already in progress");
            return;
        }

        // Run download and installation in background executor
        bridge.execute(() -> {
            HttpURLConnection conn = null;
            InputStream input = null;
            FileOutputStream output = null;
            File partialFile = null;
            try {
                File cacheDir = new File(context.getCacheDir(), "apk");
                if (!cacheDir.exists() && !cacheDir.mkdirs()) {
                    call.reject("Failed to create APK cache directory");
                    return;
                }

                partialFile = new File(cacheDir, "MeowMovies-update.apk.part");
                File destinationFile = new File(cacheDir, "MeowMovies-update.apk");
                if (partialFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partialFile.delete();
                }

                URL currentUrl = new URL(apkUrl.trim());
                int redirects = 0;
                while (true) {
                    if (!isSafeDownloadUrl(currentUrl.toString())) {
                        call.reject("Blocked unsafe APK download URL or redirect");
                        return;
                    }
                    conn = (HttpURLConnection) currentUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestProperty("User-Agent", "MeowMovies-AppUpdater");
                    conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                    conn.setReadTimeout(READ_TIMEOUT_MS);
                    conn.connect();

                    int responseCode = conn.getResponseCode();
                    if (responseCode == HttpURLConnection.HTTP_MOVED_PERM
                            || responseCode == HttpURLConnection.HTTP_MOVED_TEMP
                            || responseCode == HttpURLConnection.HTTP_SEE_OTHER
                            || responseCode == 307
                            || responseCode == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (location == null || location.isEmpty() || redirects >= MAX_REDIRECTS) {
                            call.reject("Failed to download APK: too many or invalid redirects (HTTP " + responseCode + ")");
                            return;
                        }
                        URL nextUrl = new URL(currentUrl, location);
                        if (!isSafeDownloadUrl(nextUrl.toString())) {
                            call.reject("Blocked unsafe redirect target");
                            return;
                        }
                        currentUrl = nextUrl;
                        redirects++;
                        continue;
                    }

                    if (responseCode < 200 || responseCode >= 300) {
                        call.reject("Failed to download APK: HTTP " + responseCode);
                        return;
                    }
                    break;
                }

                long fileLength = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                        ? conn.getContentLengthLong()
                        : conn.getContentLength();

                if (fileLength > MAX_APK_SIZE_BYTES) {
                    call.reject("APK exceeds maximum allowed size");
                    return;
                }

                input = conn.getInputStream();
                output = new FileOutputStream(partialFile);

                MessageDigest digest = finalExpectedSha256 != null ? MessageDigest.getInstance("SHA-256") : null;
                byte[] buffer = new byte[8192];
                byte[] headerBytes = new byte[4];
                int headerCollected = 0;
                int bytesRead;
                long totalRead = 0;
                long lastProgressTime = 0;

                while ((bytesRead = input.read(buffer)) != -1) {
                    if (totalRead + bytesRead > MAX_APK_SIZE_BYTES) {
                        call.reject("APK download exceeded maximum allowed size");
                        return;
                    }

                    if (headerCollected < 4) {
                        int toCopy = Math.min(4 - headerCollected, bytesRead);
                        System.arraycopy(buffer, 0, headerBytes, headerCollected, toCopy);
                        headerCollected += toCopy;
                        if (headerCollected == 4 && !isZipMagic(headerBytes, 4)) {
                            call.reject("Downloaded file is not a valid APK package");
                            return;
                        }
                    }

                    output.write(buffer, 0, bytesRead);
                    if (digest != null) {
                        digest.update(buffer, 0, bytesRead);
                    }
                    totalRead += bytesRead;

                    long now = System.currentTimeMillis();
                    if (now - lastProgressTime > 250) { // report progress every 250ms
                        lastProgressTime = now;
                        int percent = fileLength > 0 ? (int) Math.min(99, (totalRead * 100) / fileLength) : 0;
                        JSObject progress = new JSObject();
                        progress.put("percent", percent);
                        progress.put("bytes", totalRead);
                        progress.put("total", fileLength);
                        notifyListeners("downloadProgress", progress);
                    }
                }

                output.flush();
                output.close();
                output = null;
                input.close();
                input = null;

                if (totalRead == 0 || !isZipMagic(headerBytes, headerCollected)) {
                    call.reject("Downloaded APK is empty or invalid");
                    return;
                }

                if (fileLength > 0 && totalRead != fileLength) {
                    call.reject("APK download was truncated (" + totalRead + " of " + fileLength + " bytes)");
                    return;
                }

                if (digest != null && finalExpectedSha256 != null) {
                    String actualSha256 = toHex(digest.digest());
                    if (!finalExpectedSha256.equals(actualSha256)) {
                        call.reject("APK checksum verification failed");
                        return;
                    }
                }

                if (destinationFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    destinationFile.delete();
                }
                if (!partialFile.renameTo(destinationFile)) {
                    call.reject("Failed to finalize downloaded APK");
                    return;
                }
                partialFile = null;

                // Final progress
                JSObject progress = new JSObject();
                progress.put("percent", 100);
                progress.put("bytes", totalRead);
                progress.put("total", totalRead);
                notifyListeners("downloadProgress", progress);

                // Trigger Android PackageInstaller
                Uri apkUri = FileProvider.getUriForFile(
                        context,
                        context.getPackageName() + ".fileprovider",
                        destinationFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                try {
                    context.startActivity(installIntent);
                } catch (ActivityNotFoundException | SecurityException e) {
                    call.reject("Unable to launch Android package installer: " + e.getMessage(), e);
                    return;
                }

                JSObject result = new JSObject();
                result.put("success", true);
                result.put("filePath", destinationFile.getAbsolutePath());
                call.resolve(result);

            } catch (Exception e) {
                call.reject("APK installation failed: " + e.getMessage(), e);
            } finally {
                isDownloading.set(false);
                if (output != null) {
                    try {
                        output.close();
                    } catch (Exception ignored) {
                    }
                }
                if (input != null) {
                    try {
                        input.close();
                    } catch (Exception ignored) {
                    }
                }
                if (partialFile != null && partialFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    partialFile.delete();
                }
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }
}
