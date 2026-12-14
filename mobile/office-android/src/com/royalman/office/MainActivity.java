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

/** Shows the Royal Office web app, which is packed inside the APK. Nothing is loaded from the internet. */
public class MainActivity extends Activity {
  private static final String HOST = "appassets.androidplatform.net";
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
      @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
        return asset(req.getUrl());
      }
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
        return !HOST.equals(req.getUrl().getHost()); // never leave the packed app
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picker != null) picker.onReceiveValue(null);
        picker = cb;
        String[] kinds = p.getAcceptTypes();
        boolean pictures = kinds.length > 0 && kinds[0].startsWith("image/");
        Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(pictures ? "image/*" : "*/*");
        startActivityForResult(i, OPEN);
        return true;
      }
    });
    setContentView(web);
    // reopening from the recent apps list must not import the same file again
    if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) take(getIntent());
    web.loadUrl("https://" + HOST + "/office/index.html");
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

  private WebResourceResponse asset(Uri url) {
    String path = url.getPath() == null ? "" : url.getPath().substring(1);
    String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".png") ? "image/png" : path.endsWith(".css") ? "text/css" : "text/html";
    try {
      if (!HOST.equals(url.getHost())) throw new IOException("outside");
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
      picker.onReceiveValue(uri == null ? null : new Uri[] { uri });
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

  @Override public void onBackPressed() {
    String js = "(function(){var s=document.getElementById('show'),b=document.getElementById('back');"
        + "if(!s.hidden){s.hidden=true;return 1}if(!b.hidden){b.click();return 1}return 0})()";
    web.evaluateJavascript(js, new ValueCallback<String>() {
      public void onReceiveValue(String v) { if (!"1".equals(v)) finish(); }
    });
  }
}
