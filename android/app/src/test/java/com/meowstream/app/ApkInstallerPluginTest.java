package com.meowstream.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class ApkInstallerPluginTest {

    @Test
    public void allowsValidHttpsUrls() {
        assertTrue(ApkInstallerPlugin.isSafeDownloadUrl("https://meow-movies.netlify.app/MeowMovies.apk"));
        assertTrue(ApkInstallerPlugin.isSafeDownloadUrl("https://cdn.example.com/releases/app-v1.apk"));
    }

    @Test
    public void rejectsCleartextAndUnsafeSchemes() {
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl(null));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl(""));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("http://meow-movies.netlify.app/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("file:///data/local/tmp/evil.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("javascript:alert(1)"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("content://com.evil/app.apk"));
    }

    @Test
    public void rejectsPrivateLoopbackAndCredentialUrls() {
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://user:pass@meow-movies.netlify.app/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://localhost/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://127.0.0.1/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://10.0.0.1/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://192.168.1.10/MeowMovies.apk"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://169.254.169.254/latest/meta-data"));
        assertFalse(ApkInstallerPlugin.isSafeDownloadUrl("https://[::1]/MeowMovies.apk"));
    }
}
