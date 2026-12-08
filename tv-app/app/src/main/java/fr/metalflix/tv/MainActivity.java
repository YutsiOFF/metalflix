package fr.metalflix.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * MetalFlix sur la télé : le site en plein écran dans une WebView.
 *
 * Tout vient du site en ligne, donc chaque publication met l'appli à jour
 * sans la réinstaller. Le site reconnaît l'appli au mot « MetalFlixTV » dans
 * son user-agent et passe en mode télécommande (flèches, OK, Retour).
 */
public class MainActivity extends Activity {

    private static final String SITE = "https://yutsioff.github.io/metalflix/";

    private WebView web;
    private FrameLayout root;
    /** La vidéo en plein écran (requestFullscreen côté site). */
    private View fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenDone;
    private boolean offline;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(9, 9, 11));
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(9, 9, 11));
        root.addView(web, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        hideSystemBars();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // Le site choisit lui-même sa largeur de mise en page (viewport) :
        // sans ça, une télé 1080p s'afficherait comme un téléphone.
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        // Pas de pop-up publicitaire : aucune nouvelle fenêtre.
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setUserAgentString(s.getUserAgentString() + " MetalFlixTV/1.0");
        if (Build.VERSION.SDK_INT >= 21) {
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
            CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        }
        CookieManager.getInstance().setAcceptCookie(true);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return blocked(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return blocked(Uri.parse(url));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (Build.VERSION.SDK_INT >= 21 && request.isForMainFrame()) showOffline();
            }

            @Override
            @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int code, String description, String url) {
                if (url != null && url.startsWith(SITE)) showOffline();
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreen != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullscreen = view;
                fullscreenDone = callback;
                root.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                hideSystemBars();
            }

            @Override
            public void onHideCustomView() {
                leaveFullscreen();
            }
        });

        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.requestFocus();

        if (state != null) web.restoreState(state);
        else web.loadUrl(SITE);
    }

    /** Seuls le site et le web normal s'ouvrent ici ; les liens d'applis (vlc://, intent://) non. */
    private boolean blocked(Uri uri) {
        String scheme = uri == null ? null : uri.getScheme();
        return scheme == null || !(scheme.equals("https") || scheme.equals("http"));
    }

    private void showOffline() {
        offline = true;
        String page = "<html><body style=\"margin:0;background:#09090b;color:#fff;font-family:sans-serif;"
                + "display:flex;align-items:center;justify-content:center;height:100vh;text-align:center\">"
                + "<div><h1 style=\"color:#e50914;font-size:48px;margin:0 0 16px\">MetalFlix</h1>"
                + "<p style=\"font-size:24px\">Pas de connexion à Internet.</p>"
                + "<p style=\"font-size:20px;opacity:.7\">Appuie sur OK pour réessayer.</p></div></body></html>";
        web.loadDataWithBaseURL(null, page, "text/html", "utf-8", null);
    }

    private void leaveFullscreen() {
        if (fullscreen == null) return;
        root.removeView(fullscreen);
        fullscreen = null;
        if (fullscreenDone != null) fullscreenDone.onCustomViewHidden();
        fullscreenDone = null;
        web.setVisibility(View.VISIBLE);
        web.requestFocus();
        hideSystemBars();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();

        if (offline && event.getAction() == KeyEvent.ACTION_UP
                && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
            offline = false;
            web.loadUrl(SITE);
            return true;
        }

        if (code == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP) onBack();
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    /**
     * Retour : d'abord la vidéo plein écran, puis le site (il ferme le lecteur,
     * la fiche ou revient à l'accueil). Ce n'est qu'à l'accueil qu'on quitte.
     */
    private void onBack() {
        if (fullscreen != null) {
            leaveFullscreen();
            return;
        }
        if (offline) {
            finish();
            return;
        }
        if (Build.VERSION.SDK_INT >= 19) {
            web.evaluateJavascript("(function(){try{return window.mfBack?window.mfBack()===true:false}catch(e){return false}})()",
                    value -> {
                        // Le site n'avait plus rien à fermer : on est à l'accueil.
                        if (!"true".equals(value)) finish();
                    });
        } else if (web.canGoBack()) {
            web.goBack();
        } else {
            finish();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        root.removeAllViews();
        web.destroy();
        super.onDestroy();
    }
}
