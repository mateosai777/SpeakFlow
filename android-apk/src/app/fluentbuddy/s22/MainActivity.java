package app.fluentbuddy.s22;

import android.Manifest;
import android.content.Context;
import android.media.AudioManager;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.Set;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {

    private static final String APP_HOST = "fluentbuddy.local";
    private static final String APP_BASE_URL = "https://" + APP_HOST + "/";
    private static final int REQ_RECORD_AUDIO = 4001;

    private WebView webView;
    private static MainActivity instance;
    private Handler mainHandler;
    private File otaWwwDir;

    // Native Android TTS
    private TextToSpeech textToSpeech;
    private volatile boolean ttsReady = false;

    // Native Android SpeechRecognizer (STT)
    private SpeechRecognizer speechRecognizer;
    private volatile boolean sttActive = false;
    private volatile boolean sttContinuous = false;
    private volatile boolean sttInterim = true;
    private volatile String sttLang = "en-US";
    private boolean pendingSttStartAfterPermission = false;
    private PermissionRequest pendingWebPermissionRequest = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        instance = this;
        mainHandler = new Handler(Looper.getMainLooper());
        otaWwwDir = new File(getFilesDir(), "ota_www");
        if (!otaWwwDir.exists()) {
            otaWwwDir.mkdirs();
        }

        // Samsung Galaxy S22 AMOLED Dark System Bars
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        int amoledBg = Color.parseColor("#0B0F19");
        window.setStatusBarColor(amoledBg);
        window.setNavigationBarColor(amoledBg);

        initTextToSpeech();
        initWebView(amoledBg);

        String startUrl = resolveLaunchUrl(getIntent());
        webView.loadUrl(startUrl);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String targetUrl = resolveLaunchUrl(intent);
        if (webView != null && targetUrl != null) {
            webView.loadUrl(targetUrl);
        }
    }

    private String resolveLaunchUrl(Intent intent) {
        if (intent != null && intent.getData() != null) {
            Uri data = intent.getData();
            if (APP_HOST.equals(data.getHost())) {
                return data.toString();
            }
        }
        return APP_BASE_URL;
    }

    private void initTextToSpeech() {
        textToSpeech = new TextToSpeech(this, status -> {
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true;
                textToSpeech.setLanguage(Locale.US);
                textToSpeech.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {
                        evalJs("window.__onAndroidTtsStart && window.__onAndroidTtsStart(" + JSONObject.quote(utteranceId) + ");");
                    }

                    @Override
                    public void onDone(String utteranceId) {
                        evalJs("window.__onAndroidTtsEnd && window.__onAndroidTtsEnd(" + JSONObject.quote(utteranceId) + ");");
                    }

                    @Override
                    public void onError(String utteranceId) {
                        evalJs("window.__onAndroidTtsError && window.__onAndroidTtsError(" + JSONObject.quote(utteranceId) + ", 'tts-error');");
                    }

                    @Override
                    public void onError(String utteranceId, int errorCode) {
                        evalJs("window.__onAndroidTtsError && window.__onAndroidTtsError(" + JSONObject.quote(utteranceId) + ", 'tts-error-" + errorCode + "');");
                    }
                });
            }
        });
    }

    private void initWebView(int bgColor) {
        webView = new WebView(this);
        webView.setBackgroundColor(bgColor);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);

        webView.addJavascriptInterface(new AndroidTTSBridge(), "AndroidTTS");
        webView.addJavascriptInterface(new AndroidSTTBridge(), "AndroidSTT");
        webView.addJavascriptInterface(new AndroidAudioTranscribeBridge(), "AndroidAudioTranscribe");
        webView.addJavascriptInterface(new AndroidAppBridge(), "AndroidNativeApp");
        webView.addJavascriptInterface(new DriveBridge(), "SpeakFlowDrive");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return serveLocalOrOtaAsset(uri.getPath());
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if (APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme) || "mailto".equalsIgnoreCase(scheme)) {
                    try {
                        Intent external = new Intent(Intent.ACTION_VIEW, uri);
                        startActivity(external);
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                return false;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                mainHandler.post(() -> {
                    boolean needsAudio = false;
                    for (String res : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                            needsAudio = true;
                            break;
                        }
                    }
                    if (!needsAudio) {
                        request.grant(request.getResources());
                        return;
                    }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.getResources());
                    } else {
                        pendingWebPermissionRequest = request;
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
                    }
                });
            }
        });

        setContentView(webView);
    }

    /**
     * Serves files from OTA overlay directory (getFilesDir()/ota_www/) first if an OTA update downloaded a newer file,
     * falling back transparently to bundled APK assets/www/.
     */
    private WebResourceResponse serveLocalOrOtaAsset(String rawPath) {
        String cleanPath = (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath))
                ? "index.html"
                : rawPath.replaceFirst("^/+", "");

        if (cleanPath.contains("..")) {
            return makeErrorResponse(403, "Forbidden");
        }

        String resolvedPath = cleanPath;
        InputStream stream = openOtaOrBundledStream(resolvedPath);

        if (stream == null && !cleanPath.contains(".")) {
            resolvedPath = "index.html";
            stream = openOtaOrBundledStream("index.html");
        }

        if (stream == null) {
            return makeErrorResponse(404, "Not Found");
        }

        String mimeType = guessMimeType(resolvedPath);
        String encoding = isTextMime(mimeType) ? "UTF-8" : null;
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Cache-Control", "no-cache");
        return new WebResourceResponse(mimeType, encoding, 200, "OK", headers, stream);
    }

    private InputStream openOtaOrBundledStream(String relPath) {
        try {
            File otaFile = new File(otaWwwDir, relPath);
            if (otaFile.exists() && otaFile.isFile() && otaFile.length() > 0) {
                return new FileInputStream(otaFile);
            }
        } catch (Exception ignored) {
        }
        try {
            AssetManager assets = getAssets();
            return assets.open("www/" + relPath);
        } catch (IOException e) {
            return null;
        }
    }

    private String computeExistingFileSha256(String relPath) {
        InputStream in = openOtaOrBundledStream(relPath);
        if (in == null) return "";
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[8192];
            int r;
            while ((r = in.read(buf)) != -1) {
                md.update(buf, 0, r);
            }
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder();
            for (byte b : digest) {
                sb.append(String.format("%02x", b));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
            }
        }
    }

    private byte[] downloadBytes(String urlStr) throws IOException {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setRequestProperty("Cache-Control", "no-cache");
        conn.setUseCaches(false);
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new IOException("HTTP " + code + " for " + urlStr);
        }
        InputStream in = conn.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            out.write(buf, 0, n);
        }
        in.close();
        conn.disconnect();
        return out.toByteArray();
    }

    private WebResourceResponse makeErrorResponse(int code, String reason) {
        ByteArrayInputStream empty = new ByteArrayInputStream(reason.getBytes(StandardCharsets.UTF_8));
        return new WebResourceResponse("text/plain", "UTF-8", code, reason, null, empty);
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        return "application/octet-stream";
    }

    private boolean isTextMime(String mime) {
        return mime.startsWith("text/")
                || mime.equals("application/javascript")
                || mime.equals("application/json")
                || mime.equals("application/manifest+json")
                || mime.equals("image/svg+xml");
    }

    private void evalJs(final String js) {
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void startNativeSttInternal() {
        mainHandler.post(() -> {
            if (!sttActive) return;

            if (!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                sttActive = false;
                evalJs("window.__onAndroidSttError && window.__onAndroidSttError('service-not-allowed');");
                evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
                return;
            }

            destroySpeechRecognizer();
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(MainActivity.this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    evalJs("window.__onAndroidSttStart && window.__onAndroidSttStart();");
                }

                @Override
                public void onBeginningOfSpeech() {}

                @Override
                public void onRmsChanged(float rmsdB) {}

                @Override
                public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {}

                @Override
                public void onError(int error) {
                    if (!sttActive) return;
                    if (sttContinuous && (error == SpeechRecognizer.ERROR_NO_MATCH
                            || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                            || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY)) {
                        mainHandler.postDelayed(() -> {
                            if (sttActive && sttContinuous) {
                                startNativeSttInternal();
                            }
                        }, 280);
                        return;
                    }
                    String code = mapSttError(error);
                    sttActive = false;
                    evalJs("window.__onAndroidSttError && window.__onAndroidSttError(" + JSONObject.quote(code) + ");");
                    evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
                }

                @Override
                public void onResults(Bundle results) {
                    ArrayList<String> matches = results != null
                            ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                    if (matches != null && !matches.isEmpty()) {
                        String best = matches.get(0);
                        if (best != null && !best.trim().isEmpty()) {
                            evalJs("window.__onAndroidSttResult && window.__onAndroidSttResult(" + JSONObject.quote(best.trim()) + ");");
                        }
                    }
                    if (sttActive && sttContinuous) {
                        mainHandler.postDelayed(() -> {
                            if (sttActive && sttContinuous) {
                                startNativeSttInternal();
                            }
                        }, 220);
                    } else {
                        sttActive = false;
                        evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    if (!sttInterim || !sttActive) return;
                    ArrayList<String> matches = partialResults != null
                            ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                            : null;
                    if (matches != null && !matches.isEmpty()) {
                        String partial = matches.get(0);
                        if (partial != null && !partial.trim().isEmpty()) {
                            evalJs("window.__onAndroidSttPartial && window.__onAndroidSttPartial(" + JSONObject.quote(partial.trim()) + ");");
                        }
                    }
                }

                @Override
                public void onEvent(int eventType, Bundle params) {}
            });

            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, sttLang);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, sttLang);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, sttInterim);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);

            try {
                speechRecognizer.startListening(intent);
            } catch (Exception e) {
                sttActive = false;
                evalJs("window.__onAndroidSttError && window.__onAndroidSttError('audio-capture');");
                evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
            }
        });
    }

    private String mapSttError(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "not-allowed";
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                return "network";
            case SpeechRecognizer.ERROR_AUDIO:
                return "audio-capture";
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                return "no-speech";
            default:
                return "aborted";
        }
    }

    private void destroySpeechRecognizer() {
        if (speechRecognizer != null) {
            try {
                speechRecognizer.cancel();
                speechRecognizer.destroy();
            } catch (Exception ignored) {
            }
            speechRecognizer = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_RECORD_AUDIO) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (pendingWebPermissionRequest != null) {
                if (granted) {
                    pendingWebPermissionRequest.grant(pendingWebPermissionRequest.getResources());
                } else {
                    pendingWebPermissionRequest.deny();
                }
                pendingWebPermissionRequest = null;
            }
            if (pendingSttStartAfterPermission) {
                pendingSttStartAfterPermission = false;
                if (granted && sttActive) {
                    startNativeSttInternal();
                } else {
                    sttActive = false;
                    evalJs("window.__onAndroidSttError && window.__onAndroidSttError('not-allowed');");
                    evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
                }
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        sttActive = false;
        destroySpeechRecognizer();
        if (textToSpeech != null) {
            try {
                textToSpeech.stop();
                textToSpeech.shutdown();
            } catch (Exception ignored) {
            }
            textToSpeech = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /** Chooses the best installed TTS voice for a locale (quality first, then offline). */
    private void applyBestVoiceForLocale(Locale locale) {
        if (textToSpeech == null || locale == null) return;
        try {
            Set<Voice> voices = textToSpeech.getVoices();
            if (voices == null || voices.isEmpty()) return;

            Voice best = null;
            int bestScore = Integer.MIN_VALUE;
            for (Voice voice : voices) {
                if (voice == null || voice.getLocale() == null) continue;
                if (!voice.getLocale().getLanguage().equalsIgnoreCase(locale.getLanguage())) continue;
                Set<String> features = voice.getFeatures();
                if (features != null && features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) {
                    continue;
                }

                int score = voice.getQuality() * 10;
                if (!voice.isNetworkConnectionRequired()) score += 4;
                if (features != null) {
                    if (features.contains("networkTts")) score += 2;
                    if (features.contains("no-network")) score += 1;
                }
                if (score > bestScore) {
                    bestScore = score;
                    best = voice;
                }
            }
            if (best != null) textToSpeech.setVoice(best);
        } catch (Exception ignored) {
            // keep the engine default voice
        }
    }

    private class AndroidTTSBridge {
        @JavascriptInterface
        public void speak(final String text, final String lang, final float rate, final float pitch, final String utteranceId) {
            mainHandler.post(() -> {
                if (!ttsReady || textToSpeech == null || text == null || text.trim().isEmpty()) {
                    evalJs("window.__onAndroidTtsEnd && window.__onAndroidTtsEnd(" + JSONObject.quote(utteranceId != null ? utteranceId : "") + ");");
                    return;
                }
                try {
                    Locale locale = Locale.US;
                    if (lang != null) {
                        String low = lang.toLowerCase(Locale.ROOT);
                        if (low.startsWith("pl")) {
                            locale = new Locale("pl", "PL");
                        } else if (low.contains("gb") || low.contains("uk")) {
                            locale = Locale.UK;
                        } else if (low.contains("au")) {
                            locale = new Locale("en", "AU");
                        }
                    }
                    textToSpeech.setLanguage(locale);
                    // Pick the highest-quality installed voice for this locale; the
                    // default voice can be the old low-quality Pico engine.
                    applyBestVoiceForLocale(locale);
                    boolean polish = "pl".equalsIgnoreCase(locale.getLanguage());
                    float effectiveRate = Math.max(0.5f, Math.min(2.0f, rate));
                    if (polish) effectiveRate = Math.max(0.85f, Math.min(1.1f, effectiveRate));
                    textToSpeech.setSpeechRate(effectiveRate);
                    textToSpeech.setPitch(Math.max(0.5f, Math.min(2.0f, pitch)));
                    Bundle params = new Bundle();
                    params.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, utteranceId);
                    textToSpeech.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId);
                } catch (Exception e) {
                    evalJs("window.__onAndroidTtsError && window.__onAndroidTtsError(" + JSONObject.quote(utteranceId != null ? utteranceId : "") + ", 'speak-exception');");
                }
            });
        }

        @JavascriptInterface
        public void stop() {
            mainHandler.post(() -> {
                if (textToSpeech != null) {
                    try {
                        textToSpeech.stop();
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean isSpeaking() {
            try {
                return ttsReady && textToSpeech != null && textToSpeech.isSpeaking();
            } catch (Exception e) {
                return false;
            }
        }
    }

    private class AndroidSTTBridge {
        @JavascriptInterface
        public void startListening(final String lang, final boolean continuous, final boolean interimResults) {
            mainHandler.post(() -> {
                sttLang = (lang != null && !lang.trim().isEmpty()) ? lang.trim() : "en-US";
                sttContinuous = continuous;
                sttInterim = interimResults;
                sttActive = true;

                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    pendingSttStartAfterPermission = true;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
                    return;
                }
                startNativeSttInternal();
            });
        }

        @JavascriptInterface
        public void stopListening() {
            mainHandler.post(() -> {
                sttActive = false;
                sttContinuous = false;
                if (speechRecognizer != null) {
                    try {
                        speechRecognizer.stopListening();
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public void cancelListening() {
            mainHandler.post(() -> {
                sttActive = false;
                sttContinuous = false;
                destroySpeechRecognizer();
                evalJs("window.__onAndroidSttEnd && window.__onAndroidSttEnd();");
            });
        }
    }

    /** Sends the WAV straight to Gemini (no CORS, no local /api dependency). */
    private String geminiTranscribe(String wavBase64, String mimeType, String apiKey) {
        if (apiKey == null || apiKey.trim().isEmpty() || wavBase64 == null) return null;
        HttpURLConnection conn = null;
        try {
            String url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key="
                + URLEncoder.encode(apiKey.trim(), "UTF-8");

            JSONObject audio = new JSONObject();
            JSONObject inline = new JSONObject();
            inline.put("mime_type", (mimeType == null || mimeType.isEmpty()) ? "audio/wav" : mimeType);
            inline.put("data", wavBase64);
            audio.put("inline_data", inline);

            JSONObject prompt = new JSONObject();
            prompt.put("text", "Transcribe this speech exactly as spoken. The speaker mixes English with Polish. "
                + "Return only the transcript, no quotes, no commentary.");

            JSONArray parts = new JSONArray();
            parts.put(audio);
            parts.put(prompt);
            JSONObject content = new JSONObject();
            content.put("parts", parts);
            JSONArray contents = new JSONArray();
            contents.put(content);
            JSONObject body = new JSONObject();
            body.put("contents", contents);

            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.getOutputStream().write(payload);

            int code = conn.getResponseCode();
            InputStream in = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            if (in != null) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                in.close();
            }
            if (code < 200 || code >= 300) return null;

            JSONObject json = new JSONObject(out.toString("UTF-8"));
            JSONArray candidates = json.optJSONArray("candidates");
            if (candidates == null || candidates.length() == 0) return null;
            JSONObject first = candidates.optJSONObject(0);
            if (first == null) return null;
            JSONObject contentOut = first.optJSONObject("content");
            if (contentOut == null) return null;
            JSONArray partsOut = contentOut.optJSONArray("parts");
            if (partsOut == null || partsOut.length() == 0) return null;
            String text = partsOut.optJSONObject(0) != null
                ? partsOut.optJSONObject(0).optString("text", "")
                : "";
            return text == null ? null : text.trim();
        } catch (Exception e) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /**
     * Direct WAV → text transcription for the APK. The WebView hands us a 16 kHz
     * base64 WAV; we POST it to the same Express endpoint from Java so large
     * base64 bodies never travel through WebView fetch (which silently fails on
     * some Android builds), then call back into JS.
     */
    /** Pushes audio-focus / Bluetooth events into the Drive Mode UI. */
    public static void emitDriveEvent(final String json) {
        final MainActivity activity = instance;
        if (activity == null) return;
        activity.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (activity.webView == null) return;
                String js = "window.__onSpeakFlowDriveEvent && window.__onSpeakFlowDriveEvent("
                        + org.json.JSONObject.quote(json) + ");";
                activity.webView.evaluateJavascript(js, null);
            }
        });
    }

    private class DriveBridge {
        @JavascriptInterface
        public void startForeground() {
            try {
                Intent intent = new Intent(MainActivity.this, DriveAudioService.class);
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    MainActivity.this.startForegroundService(intent);
                } else {
                    MainActivity.this.startService(intent);
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void stopForeground() {
            try {
                MainActivity.this.stopService(new Intent(MainActivity.this, DriveAudioService.class));
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void requestDuck(final boolean duck) {
            try {
                AudioManager manager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
                if (manager != null) {
                    manager.adjustStreamVolume(AudioManager.STREAM_MUSIC,
                            duck ? AudioManager.ADJUST_LOWER : AudioManager.ADJUST_RAISE,
                            0);
                }
            } catch (Exception ignored) {}
        }
    }

    private class AndroidAudioTranscribeBridge {
        @JavascriptInterface
        public void transcribe(final String wavBase64, final String mimeType, final String apiKey, final String groqApiKey) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    String transcript = "";
                    String error = null;
                    HttpURLConnection conn = null;
                    try {
                        JSONObject body = new JSONObject();
                        body.put("audioBase64", wavBase64);
                        body.put("mimeType", (mimeType == null || mimeType.isEmpty()) ? "audio/wav" : mimeType);
                        if (apiKey != null && !apiKey.isEmpty()) body.put("apiKey", apiKey);
                        if (groqApiKey != null && !groqApiKey.isEmpty()) body.put("groqApiKey", groqApiKey);
                        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);

                        conn = (HttpURLConnection) new URL(APP_BASE_URL + "api/buddy/transcribe-bilingual").openConnection();
                        conn.setRequestMethod("POST");
                        conn.setDoOutput(true);
                        conn.setConnectTimeout(10000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                        conn.getOutputStream().write(payload);

                        int code = conn.getResponseCode();
                        InputStream in = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        if (in != null) {
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                            in.close();
                        }
                        String raw = out.toString("UTF-8");
                        JSONObject json = new JSONObject(raw.isEmpty() ? "{}" : raw);
                        transcript = json.optString("transcript", "");
                        if (code < 200 || code >= 300 || transcript.trim().isEmpty()) {
                            error = json.optString("error", "Transcription failed (" + code + ")");
                        }
                    } catch (Exception e) {
                        error = String.valueOf(e.getMessage());
                    } finally {
                        if (conn != null) conn.disconnect();
                    }

                    // The bundled build loads from fluentbuddy.local, where /api does
                    // not exist — fall back to Gemini directly with the user's key.
                    if (transcript == null || transcript.trim().isEmpty()) {
                        String gemini = geminiTranscribe(wavBase64, mimeType, apiKey);
                        if (gemini != null && !gemini.trim().isEmpty()) {
                            transcript = gemini;
                            error = null;
                        }
                    }

                    final String finalTranscript = transcript;
                    final String finalError = error;
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            StringBuilder js = new StringBuilder(
                                "window.__onAndroidAudioTranscribeResult && window.__onAndroidAudioTranscribeResult("
                            );
                            js.append(JSONObject.quote(finalTranscript));
                            if (finalError != null) js.append(", ").append(JSONObject.quote(finalError));
                            js.append(");");
                            evalJs(js.toString());
                        }
                    });
                }
            }).start();
        }
    }

    private class AndroidAppBridge {
        @JavascriptInterface
        public String getVersionName() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "3.21.0";
            }
        }

        @JavascriptInterface
        public void keepScreenOn(final boolean enabled) {
            mainHandler.post(() -> {
                if (enabled) {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void restartApp() {
            mainHandler.post(() -> {
                if (webView != null) {
                    webView.clearCache(true);
                    webView.loadUrl(APP_BASE_URL + "?updated=" + System.currentTimeMillis());
                }
            });
        }

        /**
         * Downloads ota-manifest.json from GitHub raw URL or server base URL,
         * compares SHA-256 of every file against local/bundled assets, downloads and replaces
         * changed files in getFilesDir()/ota_www/, and triggers window.__onAndroidOtaComplete.
         */
        @JavascriptInterface
        public void performOtaUpdate(final String sourceBaseUrl, final boolean isGitHubRaw) {
            new Thread(() -> {
                try {
                    final String fallbackServerBase = "https://ais-dev-zmkm3usybkxtwbqoxp6lb4-524543330935.europe-west2.run.app";
                    String cleanBase = sourceBaseUrl != null ? sourceBaseUrl.trim().replaceAll("/+$", "") : "";
                    if (cleanBase.isEmpty()) {
                        cleanBase = fallbackServerBase;
                    }

                    boolean effectiveGitHubRaw = isGitHubRaw;
                    byte[] manifestBytes = null;

                    if (effectiveGitHubRaw) {
                        try {
                            manifestBytes = downloadBytes(cleanBase + "/public/ota-manifest.json");
                        } catch (Exception firstErr) {
                            try {
                                manifestBytes = downloadBytes(cleanBase + "/ota-manifest.json");
                            } catch (Exception secondErr) {
                                throw new IOException(
                                    "Repozytorium GitHub (" + cleanBase.replace("https://raw.githubusercontent.com/", "") + ") jest jeszcze puste (HTTP 404). "
                                    + "Wejdź w przeglądarce w Ustawienia -> GitHub, wklej Token GitHub (ghp_...) i kliknij 'Wyślij najnowsze pliki na GitHub'."
                                );
                            }
                        }
                    } else {
                        try {
                            manifestBytes = downloadBytes(cleanBase + "/api/ota/manifest");
                        } catch (Exception firstErr) {
                            manifestBytes = downloadBytes(cleanBase + "/ota-manifest.json");
                        }
                    }

                    String manifestStr = new String(manifestBytes, StandardCharsets.UTF_8).trim();
                    if (!manifestStr.startsWith("{")) {
                        throw new IOException(
                            "Repozytorium GitHub mateosai777/SpeakFlow nie zawiera jeszcze wysłanych plików. "
                            + "Wpisz w polu Repozytorium: mateosai777/SpeakFlow, a w przeglądarce wklej Token GitHub (ghp_...) i kliknij 'Wyślij najnowsze pliki na GitHub'."
                        );
                    }
                    JSONObject manifest = new JSONObject(manifestStr);
                    String version = manifest.optString("version", "3.21.0");
                    String commitHash = manifest.optString("commitHash", "latest");
                    JSONArray files = manifest.optJSONArray("files");

                    JSONArray updatedList = new JSONArray();
                    int total = files != null ? files.length() : 0;

                    for (int i = 0; i < total; i++) {
                        JSONObject entry = files.getJSONObject(i);
                        String relPath = entry.optString("path", "").replaceFirst("^/+", "");
                        String expectedSha = entry.optString("sha256", "");
                        if (relPath.isEmpty() || relPath.contains("..")) continue;

                        String currentSha = computeExistingFileSha256(relPath);
                        if (!expectedSha.isEmpty() && expectedSha.equalsIgnoreCase(currentSha)) {
                            continue;
                        }

                        String fileUrl = effectiveGitHubRaw
                                ? cleanBase + "/dist/" + relPath
                                : cleanBase + "/api/ota/file?path=" + URLEncoder.encode(relPath, "UTF-8");

                        byte[] fileData;
                        try {
                            fileData = downloadBytes(fileUrl);
                        } catch (Exception fallbackErr) {
                            try {
                                fileData = downloadBytes(cleanBase + "/" + relPath);
                            } catch (Exception serverFallbackErr) {
                                fileData = downloadBytes(fallbackServerBase + "/api/ota/file?path=" + URLEncoder.encode(relPath, "UTF-8"));
                            }
                        }

                        File destFile = new File(otaWwwDir, relPath);
                        File parent = destFile.getParentFile();
                        if (parent != null && !parent.exists()) {
                            parent.mkdirs();
                        }
                        FileOutputStream fos = new FileOutputStream(destFile);
                        fos.write(fileData);
                        fos.flush();
                        fos.close();

                        updatedList.put(relPath);
                    }

                    // Save updated ota-manifest.json inside ota_www
                    File localManifestFile = new File(otaWwwDir, "ota-manifest.json");
                    FileOutputStream mfos = new FileOutputStream(localManifestFile);
                    mfos.write(manifestBytes);
                    mfos.close();

                    JSONObject result = new JSONObject();
                    result.put("success", true);
                    result.put("version", version);
                    result.put("commitHash", commitHash);
                    result.put("updatedCount", updatedList.length());
                    result.put("updatedFiles", updatedList);

                    evalJs("window.__onAndroidOtaComplete && window.__onAndroidOtaComplete(" + result.toString() + ");");
                } catch (Exception e) {
                    try {
                        JSONObject err = new JSONObject();
                        err.put("success", false);
                        err.put("error", e.getMessage() != null ? e.getMessage() : "Błąd aktualizacji OTA");
                        evalJs("window.__onAndroidOtaComplete && window.__onAndroidOtaComplete(" + err.toString() + ");");
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        }
    }
}
