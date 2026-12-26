package app.sut.survey.ota;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.location.Location;
import android.location.LocationManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.CookieManager;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;

/**
 * Application Android « SUT Survey OTA » — coquille WebView native.
 * Méthode du dépôt de référence : WebView assets locaux (file:///android_asset/www/index.html),
 * sélecteur caméra + galerie combinés (EXTRA_INITIAL_INTENTS), sauvegarde MediaStore Downloads,
 * pont JavaScript natif, bouton Retour piloté par window.goBackApp() et double appui pour quitter.
 */
public class MainActivity extends Activity {

    private WebView wv;
    private boolean backOnce = false;
    private ValueCallback<Uri[]> filePathCallback = null;
    private Uri cameraImageUri = null;
    private WebChromeClient.FileChooserParams pendingChooserParams = null;

    private static final int REQ_FILE = 100;
    private static final int REQ_CAM_CAPTURE = 101;
    private static final int REQ_PERMS = 77;
    private static final int REQ_GEO = 78;
    private static final String XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    private boolean hasPerm(String p) {
        return Build.VERSION.SDK_INT < 23 || checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED;
    }

    private void ensurePermissions() {
        if (Build.VERSION.SDK_INT < 23) return;
        try {
            ArrayList<String> needed = new ArrayList<>();
            if (!hasPerm(Manifest.permission.CAMERA)) needed.add(Manifest.permission.CAMERA);
            if (!hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)) needed.add(Manifest.permission.ACCESS_FINE_LOCATION);
            if (!hasPerm(Manifest.permission.ACCESS_COARSE_LOCATION)) needed.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            if (Build.VERSION.SDK_INT >= 33) {
                if (!hasPerm(Manifest.permission.READ_MEDIA_IMAGES)) needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            } else {
                if (!hasPerm(Manifest.permission.READ_EXTERNAL_STORAGE)) needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
                if (Build.VERSION.SDK_INT <= 28 && !hasPerm(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
                    needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
                }
            }
            if (!needed.isEmpty()) requestPermissions(needed.toArray(new String[0]), REQ_PERMS);
        } catch (Exception ignored) {}
    }

    private boolean openExternal(String url) {
        if (url == null) return false;
        if (url.startsWith("file:///android_asset/") || url.startsWith("about:") || url.startsWith("blob:") || url.startsWith("data:")) {
            return false;
        }
        if (url.startsWith("https://ota-sut5g.lovable.app/")) {
            return false; // autorise le chargement du site de référence directement dans le WebView
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            return true;
        } catch (Exception e) {
            return true; // ne pas faire naviguer le WebView vers l'extérieur
        }
    }

    private String cleanFileName(String name) {
        String n = name == null ? "rapport.xlsx" : name;
        // Préserve exactement le Locality ID (lettres, accents, °, tirets, espaces) — même règle que le site.
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (!n.toLowerCase().endsWith(".xlsx")) n = n + ".xlsx";
        return n;
    }

    private void toastMsg(final String msg) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
    }

    /* ================= Pont sauvegarde / partage Excel ================= */
    public class SaveInterface {
        @JavascriptInterface
        public String save(String name, String b64) {
            JSONObject out = new JSONObject();
            try {
                final byte[] data = Base64.decode(b64, Base64.DEFAULT);
                final String clean = cleanFileName(name);
                String msg = writeToDownloads(data, clean);
                toastMsg("✅ Enregistré : " + msg);
                out.put("ok", true);
                out.put("fileName", clean);
                out.put("message", msg);
                return out.toString();
            } catch (Exception e) {
                String m = "Sauvegarde impossible : " + e.getMessage();
                toastMsg(m);
                try {
                    out.put("ok", false);
                    out.put("message", m);
                } catch (Exception ignored) {}
                return out.toString();
            }
        }

        @JavascriptInterface
        public String saveFile(String name, String b64, String mimeType) {
            return save(name, b64);
        }

        @JavascriptInterface
        public void share(String name, String b64) {
            runOnUiThread(() -> {
                try {
                    byte[] data = Base64.decode(b64, Base64.DEFAULT);
                    String clean = cleanFileName(name);
                    File dir = new File(getCacheDir(), "share");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, clean);
                    try (FileOutputStream fos = new FileOutputStream(f)) {
                        fos.write(data);
                    }
                    Uri uri = new Uri.Builder()
                            .scheme("content")
                            .authority(getPackageName() + ".share")
                            .appendPath(clean)
                            .build();
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(XLSX_MIME);
                    send.putExtra(Intent.EXTRA_SUBJECT, clean.replace(".xlsx", ""));
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.setClipData(ClipData.newRawUri(clean, uri));
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, "Partager " + clean));
                } catch (Exception e) {
                    toastMsg("Partage impossible : " + e.getMessage());
                }
            });
        }

        private String writeToDownloads(byte[] data, String clean) throws Exception {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, clean);
                v.put(MediaStore.MediaColumns.MIME_TYPE, XLSX_MIME);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SUT Site Survey");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) throw new Exception("MediaStore refusé");
                try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                    if (os == null) throw new Exception("Flux indisponible");
                    os.write(data);
                }
                v.clear();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                getContentResolver().update(uri, v, null, null);
                return "Téléchargements/SUT Site Survey/" + clean;
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "SUT Site Survey");
                if (!dir.exists() && !dir.mkdirs()) throw new Exception("Dossier inaccessible");
                File out = new File(dir, clean);
                try (FileOutputStream fos = new FileOutputStream(out)) {
                    fos.write(data);
                }
                MediaScannerConnection.scanFile(MainActivity.this, new String[]{ out.getAbsolutePath() }, new String[]{ XLSX_MIME }, null);
                return "Téléchargements/SUT Site Survey/" + clean;
            }
        }
    }

    public class CameraPermInterface {
        @JavascriptInterface
        public boolean ensureCamera() {
            if (hasPerm(Manifest.permission.CAMERA)) return true;
            runOnUiThread(() -> {
                try { requestPermissions(new String[]{ Manifest.permission.CAMERA }, REQ_PERMS); } catch (Exception ignored) {}
            });
            return false;
        }
    }

    public class GeoInterface {
        @JavascriptInterface
        public String getLastLocation() {
            try {
                if (!hasPerm(Manifest.permission.ACCESS_FINE_LOCATION) && !hasPerm(Manifest.permission.ACCESS_COARSE_LOCATION)) {
                    requestPermissions(new String[]{ Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, REQ_GEO);
                    return "";
                }
                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm == null) return "";
                Location best = null;
                String[] providers = { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER, LocationManager.PASSIVE_PROVIDER };
                for (String p : providers) {
                    try {
                        Location l = lm.getLastKnownLocation(p);
                        if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                    } catch (Exception ignored) {}
                }
                if (best == null) return "";
                JSONObject o = new JSONObject();
                o.put("lat", best.getLatitude());
                o.put("lon", best.getLongitude());
                o.put("alt", best.hasAltitude() ? best.getAltitude() : 0);
                o.put("acc", best.hasAccuracy() ? best.getAccuracy() : 0);
                return o.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean isGpsEnabled() {
            try {
                LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
                return lm != null && (lm.isProviderEnabled(LocationManager.GPS_PROVIDER) || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
            } catch (Exception e) { return false; }
        }
    }

    private Uri createCameraOutputUri() {
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, "SUT_" + System.currentTimeMillis() + ".jpg");
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= 29) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/SUT Survey");
            }
            return getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        } catch (Exception e) { return null; }
    }

    /* Méthode de référence : caméra ET galerie proposées ensemble via EXTRA_INITIAL_INTENTS. */
    private void launchChooserInternal(WebChromeClient.FileChooserParams params) {
        try {
            boolean captureOnly = params != null && params.isCaptureEnabled();
            boolean hasCamPerm = hasPerm(Manifest.permission.CAMERA);
            Intent camIntent = null;
            cameraImageUri = null;
            if (hasCamPerm) {
                cameraImageUri = createCameraOutputUri();
                camIntent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                if (cameraImageUri != null) {
                    camIntent.putExtra(MediaStore.EXTRA_OUTPUT, cameraImageUri);
                    camIntent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                }
            }
            if (captureOnly && camIntent != null) {
                startActivityForResult(camIntent, REQ_FILE);
                return;
            }
            Intent fileIntent = (params != null) ? params.createIntent() : new Intent(Intent.ACTION_GET_CONTENT);
            fileIntent.addCategory(Intent.CATEGORY_OPENABLE);
            fileIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(fileIntent, "Photo : appareil ou galerie");
            if (camIntent != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{ camIntent });
            startActivityForResult(chooser, REQ_FILE);
        } catch (Exception e) {
            if (filePathCallback != null) { filePathCallback.onReceiveValue(null); filePathCallback = null; }
            toastMsg("Sélecteur indisponible");
        }
    }

    public class AppControlInterface {
        @JavascriptInterface
        public void loadSite(final String url) {
            runOnUiThread(() -> {
                try {
                    if (url == null || !url.startsWith("https://")) return;
                    getSharedPreferences("sut_apk_prefs", MODE_PRIVATE).edit().putString("start_url", url).apply();
                    if (wv != null) wv.loadUrl(url);
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void resetApp() {
            runOnUiThread(() -> {
                try {
                    getSharedPreferences("sut_apk_prefs", MODE_PRIVATE).edit().remove("start_url").apply();
                    if (wv != null) wv.loadUrl("file:///android_asset/www/index.html");
                } catch (Exception ignored) {}
            });
        }
    }

    public class PrintInterface {
        @JavascriptInterface
        public void print() {
            runOnUiThread(() -> {
                try {
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    String name = "SUT-Site-Survey-" + System.currentTimeMillis();
                    pm.print(name, wv.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
                } catch (Exception e) {
                    toastMsg("Impression impossible");
                }
            });
        }
    }

    private void setupDownloads() {
        try {
            wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                try {
                    if (url == null || url.startsWith("blob:") || url.startsWith("data:")) {
                        toastMsg("Utilisez le bouton Exporter Excel");
                        return;
                    }
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(mimetype);
                    req.addRequestHeader("User-Agent", userAgent);
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null) req.addRequestHeader("Cookie", cookie);
                    String fname = android.webkit.URLUtil.guessFileName(url, contentDisposition, mimetype);
                    req.setTitle(fname);
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fname);
                    ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(req);
                    toastMsg("Téléchargement démarré");
                } catch (Exception e) {
                    toastMsg("Téléchargement impossible");
                }
            });
        } catch (Exception ignored) {}
    }

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensurePermissions();

        wv = new WebView(this);
        wv.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
        wv.setHorizontalScrollBarEnabled(false);
        wv.setVerticalScrollBarEnabled(true);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        try { s.setAllowFileAccessFromFileURLs(true); } catch (Exception ignored) {}
        try { s.setAllowUniversalAccessFromFileURLs(true); } catch (Exception ignored) {}
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setLayoutAlgorithm(WebSettings.LayoutAlgorithm.TEXT_AUTOSIZING);

        wv.addJavascriptInterface(new SaveInterface(), "AndroidSave");
        wv.addJavascriptInterface(new CameraPermInterface(), "AndroidCamera");
        wv.addJavascriptInterface(new GeoInterface(), "AndroidGPS");
        wv.addJavascriptInterface(new PrintInterface(), "AndroidPrint");
        wv.addJavascriptInterface(new AppControlInterface(), "AndroidApp");
        try { CookieManager.getInstance().setAcceptCookie(true); } catch (Exception ignored) {}
        setupDownloads();

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return openExternal(request.getUrl().toString());
            }
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return openExternal(url);
            }
        });

        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton("OK", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton("OK", (d, w) -> result.confirm())
                    .setNegativeButton("Annuler", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, final JsPromptResult result) {
                final EditText input = new EditText(MainActivity.this);
                input.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this).setMessage(message).setView(input)
                    .setPositiveButton("OK", (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton("Annuler", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                try {
                    if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                    filePathCallback = callback;
                    if (!hasPerm(Manifest.permission.CAMERA)) {
                        pendingChooserParams = params;
                        requestPermissions(new String[]{ Manifest.permission.CAMERA }, REQ_CAM_CAPTURE);
                        return true;
                    }
                    launchChooserInternal(params);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    try {
                        if (!hasPerm(Manifest.permission.CAMERA)) {
                            requestPermissions(new String[]{ Manifest.permission.CAMERA }, REQ_PERMS);
                        }
                        ArrayList<String> granted = new ArrayList<>();
                        for (String r : request.getResources()) {
                            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) && hasPerm(Manifest.permission.CAMERA)) {
                                granted.add(r);
                            } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) {
                                granted.add(r);
                            }
                        }
                        if (!granted.isEmpty()) request.grant(granted.toArray(new String[0]));
                        else request.deny();
                    } catch (Exception e) {
                        try { request.deny(); } catch (Exception ignored) {}
                    }
                });
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, true, false);
                if (!hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)) {
                    try {
                        requestPermissions(new String[]{ Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, REQ_GEO);
                    } catch (Exception ignored) {}
                }
            }
        });

        setContentView(wv);
        try {
            getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0xFF060B18));
            getWindow().setStatusBarColor(0xFF060B18);
            getWindow().setNavigationBarColor(0xFF060B18);
        } catch (Exception ignored) {}
        wv.setOnApplyWindowInsetsListener((v, insets) -> {
            try {
                applyWindowMargins(v, insets);
            } catch (Exception ignored) {}
            return insets.consumeSystemWindowInsets();
        });
        try { wv.requestApplyInsets(); } catch (Exception ignored) {}

        if (savedInstanceState != null) wv.restoreState(savedInstanceState);
        else {
            String savedUrl = getSharedPreferences("sut_apk_prefs", MODE_PRIVATE).getString("start_url", "");
            if (savedUrl != null && savedUrl.startsWith("https://")) wv.loadUrl(savedUrl);
            else wv.loadUrl("file:///android_asset/www/index.html");
        }
    }

    private void applyWindowMargins(View v, android.view.WindowInsets insets) {
        android.view.ViewGroup.MarginLayoutParams lp = (android.view.ViewGroup.MarginLayoutParams) v.getLayoutParams();
        lp.setMargins(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(), insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
        v.setLayoutParams(lp);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAM_CAPTURE && filePathCallback != null) {
            WebChromeClient.FileChooserParams p = pendingChooserParams;
            pendingChooserParams = null;
            launchChooserInternal(p);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE && filePathCallback != null) {
            Uri[] results = null;
            try {
                if (resultCode == Activity.RESULT_OK) {
                    if (data != null && data.getClipData() != null) {
                        int n = data.getClipData().getItemCount();
                        results = new Uri[n];
                        for (int i = 0; i < n; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                    } else if (data != null && data.getData() != null) {
                        results = new Uri[]{ data.getData() };
                    } else if (cameraImageUri != null) {
                        results = new Uri[]{ cameraImageUri };
                    } else if (data != null && data.getExtras() != null && data.getExtras().get("data") instanceof Bitmap) {
                        Bitmap bmp = (Bitmap) data.getExtras().get("data");
                        Uri out = createCameraOutputUri();
                        if (out != null) {
                            try (OutputStream os = getContentResolver().openOutputStream(out)) {
                                if (os != null) bmp.compress(Bitmap.CompressFormat.JPEG, 90, os);
                            }
                            results = new Uri[]{ out };
                        }
                    }
                } else if (cameraImageUri != null) {
                    try { getContentResolver().delete(cameraImageUri, null, null); } catch (Exception ignored) {}
                }
            } catch (Exception ignored) {}
            cameraImageUri = null;
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (wv != null) wv.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (wv != null) {
            try {
                wv.evaluateJavascript("try{(window.goBackApp?goBackApp():false)===true}catch(e){false}", value -> {
                    if ("true".equals(value)) { backOnce = false; return; }
                    String curUrl = wv.getUrl();
                    if (curUrl != null && !curUrl.startsWith("file:///android_asset/")) {
                        if (wv.canGoBack()) wv.goBack();
                        else {
                            getSharedPreferences("sut_apk_prefs", MODE_PRIVATE).edit().remove("start_url").apply();
                            wv.loadUrl("file:///android_asset/www/index.html");
                        }
                        return;
                    }
                    exitTwice();
                });
                return;
            } catch (Exception ignored) {}
        }
        exitTwice();
    }

    private void exitTwice() {
        if (backOnce) {
            super.onBackPressed();
            return;
        }
        backOnce = true;
        Toast.makeText(this, "Appuie encore pour quitter", Toast.LENGTH_SHORT).show();
        new Handler(Looper.getMainLooper()).postDelayed(() -> backOnce = false, 2000);
    }
}
