package com.selthofer.srpskipreferans;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

public class MainActivity extends AppCompatActivity {

    private static final String APP_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + APP_HOST + "/assets/index.html";

    private WebView webView;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private long lastBackPressMs = 0L;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep screen awake during active hands
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Dark green system bars with light icons and safe inset padding
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.parseColor("#0b1612"));
        getWindow().setNavigationBarColor(Color.parseColor("#0b1612"));
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0b1612"));
        root.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0b1612"));
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.addView(webView);
        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
            .setDomain(APP_HOST)
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
            .build();

        webView.setWebViewClient(new WebViewClient() {
            @Nullable
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && APP_HOST.equals(uri.getHost())) {
                    return assetLoader.shouldInterceptRequest(uri);
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                if (APP_HOST.equals(uri.getHost())) {
                    return false;
                }
                String scheme = uri.getScheme();
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                return false;
            }
        });
        webView.setWebChromeClient(new WebChromeClient());

        // Initialize native Android Text-to-Speech for reliable sr/hr/bs voices offline
        tts = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                try {
                    tts.setLanguage(Locale.forLanguageTag("sr-RS"));
                } catch (Exception ignored) {
                }
                runOnUiThread(() -> {
                    if (webView != null) {
                        webView.evaluateJavascript(
                            "window.__onAndroidTtsReady && window.__onAndroidTtsReady();",
                            null
                        );
                    }
                });
            }
        });

        webView.addJavascriptInterface(new AndroidTtsBridge(), "AndroidTTS");
        webView.loadUrl(START_URL);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView == null) {
                    finish();
                    return;
                }
                // Close any open in-app modal first; otherwise require double-back to exit
                webView.evaluateJavascript(
                    "(function(){"
                        + "var open=document.querySelectorAll('.fixed:not(.hidden)');"
                        + "if(open && open.length>0){"
                        + "  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));"
                        + "  return 'modal';"
                        + "}"
                        + "return 'none';"
                        + "})();",
                    value -> {
                        if (value != null && value.contains("modal")) {
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(
                                MainActivity.this,
                                "Pritisnite ponovo za izlaz",
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
                );
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (tts != null) {
            try {
                tts.stop();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
            }
            tts = null;
            ttsReady = false;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private class AndroidTtsBridge {

        @JavascriptInterface
        public boolean isReady() {
            return ttsReady && tts != null;
        }

        @JavascriptInterface
        public String getVoicesJson() {
            JSONArray arr = new JSONArray();
            if (!ttsReady || tts == null) {
                return arr.toString();
            }
            try {
                Set<Voice> voices = tts.getVoices();
                if (voices == null) return arr.toString();
                List<Voice> list = new ArrayList<>(voices);
                Collections.sort(list, (a, b) -> {
                    int pa = voicePriority(a);
                    int pb = voicePriority(b);
                    if (pa != pb) return Integer.compare(pa, pb);
                    String la = a.getLocale() != null ? a.getLocale().toLanguageTag() : "";
                    String lb = b.getLocale() != null ? b.getLocale().toLanguageTag() : "";
                    int cmp = la.compareToIgnoreCase(lb);
                    if (cmp != 0) return cmp;
                    return a.getName().compareToIgnoreCase(b.getName());
                });
                Voice defaultVoice = null;
                try {
                    defaultVoice = tts.getDefaultVoice();
                } catch (Exception ignored) {
                }
                for (Voice v : list) {
                    if (v == null || v.getLocale() == null) continue;
                    // Prefer local offline-capable voices first, still include network ones if no local match
                    JSONObject obj = new JSONObject();
                    String tag = v.getLocale().toLanguageTag();
                    obj.put("name", formatVoiceLabel(v, tag));
                    obj.put("voiceURI", v.getName());
                    obj.put("lang", tag);
                    obj.put("default", defaultVoice != null && v.getName().equals(defaultVoice.getName()));
                    arr.put(obj);
                }
            } catch (Exception ignored) {
            }
            return arr.toString();
        }

        @JavascriptInterface
        public boolean speak(String text, String langTag, String voiceURI, float pitch, float rate, boolean interrupt) {
            if (!ttsReady || tts == null || text == null || text.trim().isEmpty()) {
                return false;
            }
            try {
                boolean voiceApplied = false;
                if (voiceURI != null && !voiceURI.isEmpty()) {
                    Set<Voice> voices = tts.getVoices();
                    if (voices != null) {
                        for (Voice v : voices) {
                            if (v != null && voiceURI.equals(v.getName())) {
                                tts.setVoice(v);
                                voiceApplied = true;
                                break;
                            }
                        }
                    }
                }
                if (!voiceApplied && langTag != null && !langTag.isEmpty()) {
                    Locale loc = Locale.forLanguageTag(langTag);
                    int res = tts.setLanguage(loc);
                    if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                        // Try regional South Slavic fallbacks before giving up
                        for (String fb : new String[]{"sr-RS", "hr-HR", "bs-BA"}) {
                            int r2 = tts.setLanguage(Locale.forLanguageTag(fb));
                            if (r2 != TextToSpeech.LANG_MISSING_DATA && r2 != TextToSpeech.LANG_NOT_SUPPORTED) {
                                break;
                            }
                        }
                    }
                }
                float clampedPitch = Math.max(0.5f, Math.min(2.0f, pitch <= 0f ? 1.0f : pitch));
                float clampedRate = Math.max(0.5f, Math.min(2.0f, rate <= 0f ? 1.0f : rate));
                tts.setPitch(clampedPitch);
                tts.setSpeechRate(clampedRate);
                int queueMode = interrupt ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
                int status = tts.speak(text, queueMode, null, "pref_" + UUID.randomUUID());
                return status == TextToSpeech.SUCCESS;
            } catch (Exception ignored) {
                return false;
            }
        }

        @JavascriptInterface
        public void stop() {
            if (tts != null) {
                try {
                    tts.stop();
                } catch (Exception ignored) {
                }
            }
        }

        private int voicePriority(Voice v) {
            if (v == null || v.getLocale() == null) return 99;
            String l = v.getLocale().toLanguageTag().toLowerCase(Locale.ROOT);
            int netPenalty = v.isNetworkConnectionRequired() ? 1 : 0;
            if (l.startsWith("sr")) return netPenalty;
            if (l.startsWith("hr")) return 2 + netPenalty;
            if (l.startsWith("bs")) return 4 + netPenalty;
            if (l.startsWith("sh")) return 6 + netPenalty;
            if (l.startsWith("sl")) return 8 + netPenalty;
            return 20 + netPenalty;
        }

        private String formatVoiceLabel(Voice v, String tag) {
            String raw = v.getName();
            if (raw == null || raw.isEmpty()) return tag;
            String suffix = v.isNetworkConnectionRequired() ? " (online)" : " (offline)";
            return raw + suffix;
        }
    }
}
