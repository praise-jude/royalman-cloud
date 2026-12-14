package com.royalman.office;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.provider.OpenableColumns;
import org.json.JSONObject;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;

/**
 * Royal Office. The app's screens and code are packed inside the APK and answered from there, so it opens without
 * internet. They are served under the website's own address, so signing in, saving online and shared files work
 * when there is a connection: only those requests leave the phone.
 */
public class MainActivity extends Activity {
  private static final String HOST = "www.royalmancloud.com";
  private static final String HOME = "https://" + HOST + "/office";
  private static final int SAVE = 1, OPEN = 2;
  private WebView web;
  private byte[] pending;
  private ValueCallback<Uri[]> picker;
  private boolean ready;
  private Uri incoming;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.getSettings().setJavaScriptEnabled(true);
    web.getSettings().setDomStorageEnabled(true);
    web.getSettings().setAllowFileAccess(false);
    web.addJavascriptInterface(new Bridge(), "Android");
    web.setWebViewClient(new WebViewClient() {
      @Override public void onPageFinished(WebView v, String url) { ready = true; openIncoming(); }
      @Override public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError error) {
        if (req.isForMainFrame() && !packed(req.getUrl())) {
          Toast.makeText(MainActivity.this, "You need internet for that", Toast.LENGTH_LONG).show();
          v.loadUrl(HOME);
        }
      }
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
        return "GET".equals(req.getMethod()) && packed(req.getUrl()) ? asset(req.getUrl()) : null; // null: the internet
      }
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
        Uri to = req.getUrl();
        return !("https".equals(to.getScheme()) && HOST.equals(to.getHost())); // never leave our own site
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picker != null) picker.onReceiveValue(null);
        picker = cb;
        String[] kinds = p.getAcceptTypes();
        boolean pictures = kinds.length > 0 && kinds[0].startsWith("image/");
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(pictures ? "image/*" : "*/*");
        if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(i, OPEN);
        return true;
      }
    });
    setContentView(web);
    // reopening from the recent apps list must not import the same file again
    if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) take(getIntent());
    web.loadUrl(HOME);
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    take(intent);
    openIncoming();
  }

  /* only files another app hands over through Android; never a path of our own choosing */
  private void take(Intent intent) {
    Uri uri = intent == null ? null : intent.getData();
    if (uri != null && Intent.ACTION_VIEW.equals(intent.getAction()) && "content".equals(uri.getScheme())) incoming = uri;
  }

  private void openIncoming() {
    if (!ready || incoming == null) return;
    final Uri uri = incoming;
    incoming = null;
    new Thread(new Runnable() { public void run() {
      try {
        String name = nameOf(uri);
        InputStream in = getContentResolver().openInputStream(uri);
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        try {
          byte[] part = new byte[65536];
          for (int n; (n = in.read(part)) > 0; ) {
            all.write(part, 0, n);
            if (all.size() > 15 * 1024 * 1024) throw new IOException("too large");
          }
        } finally { in.close(); }
        final String js = "openIncoming(" + JSONObject.quote(name) + ",'" + Base64.encodeToString(all.toByteArray(), Base64.NO_WRAP) + "')";
        runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript(js, null); } });
      } catch (Exception e) {
        runOnUiThread(new Runnable() { public void run() {
          Toast.makeText(MainActivity.this, "Could not open that file (15 MB at most)", Toast.LENGTH_LONG).show();
        }});
      }
    }}).start();
  }

  private String nameOf(Uri uri) {
    String name = null;
    Cursor c = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
    if (c != null) {
      try { if (c.moveToFirst()) name = c.getString(0); } finally { c.close(); }
    }
    if (name == null) name = "File";
    String type = String.valueOf(getContentResolver().getType(uri));
    String ext = type.contains("wordprocessing") ? "docx" : type.contains("spreadsheetml") ? "xlsx"
        : type.contains("presentationml") ? "pptx" : type.contains("csv") || type.contains("comma") ? "csv" : "txt";
    return name.matches("(?i).*\\.(docx|xlsx|pptx|csv|txt)") ? name : name + "." + ext;
  }

  private boolean packed(Uri url) {
    String path = url.getPath();
    return HOST.equals(url.getHost()) && path != null && (path.equals("/office") || path.startsWith("/office/") || path.equals("/logo-icon.png"));
  }

  private WebResourceResponse asset(Uri url) {
    String path = url.getPath().substring(1);
    if (path.equals("office")) path = "office/index.html";
    String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".png") ? "image/png" : path.endsWith(".css") ? "text/css" : "text/html";
    try {
      return new WebResourceResponse(type, "UTF-8", getAssets().open(path));
    } catch (IOException e) {
      return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
    }
  }

  private class Bridge {
    @JavascriptInterface public void save(final String name, String base64) {
      final byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
      runOnUiThread(new Runnable() { public void run() {
        pending = bytes;
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), SAVE);
      }});
    }
    @JavascriptInterface public void share(final String text) {
      runOnUiThread(new Runnable() { public void run() {
        startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Send the link"));
      }});
    }
    @JavascriptInterface public void print(final String name) {
      runOnUiThread(new Runnable() { public void run() {
        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
        pm.print(name, web.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
      }});
    }
  }

  @Override protected void onActivityResult(int request, int result, Intent data) {
    Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
    if (request == OPEN && picker != null) {
      Uri[] chosen = uri == null ? null : new Uri[] { uri };
      if (result == RESULT_OK && data != null && data.getClipData() != null) {
        chosen = new Uri[data.getClipData().getItemCount()];
        for (int n = 0; n < chosen.length; n++) chosen[n] = data.getClipData().getItemAt(n).getUri();
      }
      picker.onReceiveValue(chosen);
      picker = null;
    }
    if (request == SAVE && uri != null && pending != null) {
      try {
        OutputStream out = getContentResolver().openOutputStream(uri);
        try { out.write(pending); } finally { out.close(); }
        Toast.makeText(this, "Saved", Toast.LENGTH_SHORT).show();
      } catch (Exception e) {
        Toast.makeText(this, "Could not save the file", Toast.LENGTH_LONG).show();
      }
    }
    if (request == SAVE) pending = null;
  }

  @Override protected void onPause() {
    super.onPause();
    CookieManager.getInstance().flush(); // stay signed in
  }

  @Override public void onBackPressed() {
    String path = String.valueOf(Uri.parse(String.valueOf(web.getUrl())).getPath());
    if (!path.startsWith("/office")) { web.loadUrl(HOME); return; } // from the sign-in pages
    String js = "(function(){var s=document.getElementById('show'),b=document.getElementById('back');"
        + "if(!s.hidden){s.hidden=true;return 1}if(!b.hidden){b.click();return 1}return 0})()";
    web.evaluateJavascript(js, new ValueCallback<String>() {
      public void onReceiveValue(String v) { if (!"1".equals(v)) finish(); }
    });
  }
}
