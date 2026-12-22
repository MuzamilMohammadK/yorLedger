package com.yorledger.app;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static String sha256Hex(byte[] data) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] digest = md.digest(data);
        StringBuilder sb = new StringBuilder();
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    private static long getVersionCodeCompat(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            return info.getLongVersionCode();
        }
        return info.versionCode;
    }

    private List<String> getCertFingerprints(PackageInfo info) throws Exception {
        List<String> out = new ArrayList<>();
        if (info == null) return out;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
            Signature[] sigs = info.signingInfo.hasMultipleSigners()
                ? info.signingInfo.getApkContentsSigners()
                : info.signingInfo.getSigningCertificateHistory();
            if (sigs != null) {
                for (Signature s : sigs) {
                    out.add(sha256Hex(s.toByteArray()));
                }
            }
        } else if (info.signatures != null) {
            for (Signature s : info.signatures) {
                out.add(sha256Hex(s.toByteArray()));
            }
        }
        return out;
    }

    private PackageInfo getInstalledPackageInfo() throws Exception {
        PackageManager pm = getContext().getPackageManager();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
        return pm.getPackageInfo(getContext().getPackageName(), flags);
    }

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        try {
            PackageInfo info = getInstalledPackageInfo();
            List<String> certs = getCertFingerprints(info);
            JSObject ret = new JSObject();
            ret.put("packageName", info.packageName);
            ret.put("versionName", info.versionName != null ? info.versionName : "0.0.0");
            ret.put("versionCode", getVersionCodeCompat(info));
            ret.put("signingCertSha256", certs.isEmpty() ? "" : certs.get(0));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not read installed app info: " + e.getMessage());
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String rawUrl = call.getString("url", "");
        String expectedSha = call.getString("expectedSha256", "").trim().toLowerCase(Locale.US);
        long minVersionCode = call.getInt("minVersionCode", 0);

        if (rawUrl == null || !rawUrl.startsWith("https://")) {
            call.reject("Only HTTPS APK downloads are permitted.", "INVALID_URL");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(permIntent);
            call.reject("Allow 'Install unknown apps' for YorLedger, then tap Update again.", "PERMISSION_REQUIRED");
            return;
        }

        new Thread(() -> {
            File updateFile = null;
            try {
                File dir = new File(getContext().getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                updateFile = new File(dir, "YorLedger-update.apk");
                if (updateFile.exists()) updateFile.delete();

                HttpURLConnection conn = (HttpURLConnection) new URL(rawUrl).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("Download failed (HTTP " + code + ").", "DOWNLOAD_FAILED");
                    return;
                }

                MessageDigest md = MessageDigest.getInstance("SHA-256");
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(updateFile)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        md.update(buf, 0, n);
                        out.write(buf, 0, n);
                    }
                }

                byte[] digest = md.digest();
                StringBuilder sb = new StringBuilder();
                for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b));
                String actualSha = sb.toString();

                if (!expectedSha.isEmpty() && !expectedSha.equals(actualSha)) {
                    updateFile.delete();
                    call.reject("Downloaded APK failed SHA-256 integrity verification.", "CHECKSUM_MISMATCH");
                    return;
                }

                PackageManager pm = getContext().getPackageManager();
                int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? PackageManager.GET_SIGNING_CERTIFICATES
                    : PackageManager.GET_SIGNATURES;
                PackageInfo archiveInfo = pm.getPackageArchiveInfo(updateFile.getAbsolutePath(), flags);
                if (archiveInfo == null) {
                    updateFile.delete();
                    call.reject("Downloaded file is not a valid Android APK.", "INVALID_APK");
                    return;
                }

                if (!getContext().getPackageName().equals(archiveInfo.packageName)) {
                    updateFile.delete();
                    call.reject("APK package ID mismatch.", "PACKAGE_MISMATCH");
                    return;
                }

                PackageInfo installed = getInstalledPackageInfo();
                long installedCode = getVersionCodeCompat(installed);
                long archiveCode = getVersionCodeCompat(archiveInfo);
                if (archiveCode <= installedCode || (minVersionCode > 0 && archiveCode < minVersionCode)) {
                    updateFile.delete();
                    call.reject("Update version code is not newer than installed app.", "VERSION_NOT_HIGHER");
                    return;
                }

                List<String> installedCerts = getCertFingerprints(installed);
                List<String> archiveCerts = getCertFingerprints(archiveInfo);
                boolean certMatch = false;
                for (String ac : archiveCerts) {
                    if (installedCerts.contains(ac)) {
                        certMatch = true;
                        break;
                    }
                }
                if (!certMatch) {
                    updateFile.delete();
                    call.reject(
                        "Update signing certificate does not match the installed application. Cannot update in-place.",
                        "SIGNING_MISMATCH"
                    );
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    updateFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("launchedInstaller", true);
                ret.put("sha256", actualSha);
                ret.put("versionCode", archiveCode);
                call.resolve(ret);
            } catch (Exception e) {
                if (updateFile != null && updateFile.exists()) updateFile.delete();
                call.reject("Update failed: " + e.getMessage(), "UPDATE_ERROR");
            }
        }).start();
    }
}
