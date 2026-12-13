package de.rezeptfresh

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.os.Build
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebStorage
import android.net.http.SslError
import android.webkit.SslErrorHandler
import android.graphics.Bitmap
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections

/**
 * Drei Reiter:
 *  - „Rezept“: das Artefakt auf claude.ai, mit deinem Claude-Login. Claude liest dort das Foto.
 *    „Für Warenkorb kopieren“ übergibt die Liste direkt an den Reiter „Liste“.
 *  - „Liste“: eigene Oberfläche (assets/app), sucht Produkte und füllt den Warenkorb.
 *  - „REWE“: rewe.de mit deinem REWE-Login. Suche und Warenkorb laufen per fetch() in dieser Seite.
 * Bestellen und Bezahlen macht die App nicht.
 */
class MainActivity : Activity() {

    private enum class Reiter { REZEPT, ZETTEL, LISTE, REWE, EINSTELLUNGEN }

    private lateinit var rezept: WebView
    private lateinit var zettel: WebView
    private lateinit var liste: WebView
    private lateinit var rewe: WebView
    private val knoepfe = mutableMapOf<Reiter, Button>()
    private var aktiv = Reiter.REZEPT
    private val offen = Collections.synchronizedSet(mutableSetOf<String>())
    private var geteilterText: String? = null
    private var letzteListe: String? = null

    private var dateiRueckruf: ValueCallback<Array<Uri>>? = null
    private var kameraDatei: File? = null
    private var kameraUri: Uri? = null
    private var wartendeApk: File? = null
    private val protokoll = ArrayDeque<String>()
    @Volatile private var quelle: String? = null
    private var logDatei: File? = null
    private var warLogin = false
    private lateinit var inhalt: FrameLayout
    private var popup: WebView? = null

    /** claude.ai-Ansicht mit dem Artefakt; modus sagt dem Artefakt, ob Rezept oder Einkaufszettel. */
    @SuppressLint("SetJavaScriptEnabled")
    private fun claudeAnsicht(name: String, modus: String): WebView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            // Das Artefakt ruft RezeptApp.liste(text) auf, wenn es in dieser App läuft
            addJavascriptInterface(RezeptBruecke(modus), "RezeptApp")
            settings.databaseEnabled = true
            settings.javaScriptCanOpenWindowsAutomatically = true
            // Google-Login öffnet ein Popup, das sich danach bei claude.ai zurückmeldet: echte Fenster nötig
            settings.setSupportMultipleWindows(true)
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = object : LogClient(name) {
                override fun seiteGewechselt(view: WebView, url: String) {
                    // Nach dem Login landet claude.ai auf der Startseite: einmal zurück zum Rezept-Artefakt
                    val u = Uri.parse(url)
                    val pfad = u.path ?: "/"
                    if (u.host != "claude.ai") return
                    if (pfad.startsWith("/artifact")) rahmenFaerben(view)
                    if (pfad.startsWith("/login") || pfad.startsWith("/magic-link") || pfad.startsWith("/verify") || pfad.startsWith("/onboarding")) {
                        warLogin = true
                    } else if (warLogin && (pfad == "/" || pfad == "/new" || pfad.startsWith("/recents") || pfad.startsWith("/chat"))) {
                        warLogin = false
                        merke(name, "nach Login zurück zum Artefakt")
                        view.post { view.loadUrl(ARTEFAKT) }
                    }
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    merke(name, "Seite abgestürzt (crash=${detail.didCrash()}), lade neu")
                    view.post { view.loadUrl(ARTEFAKT) }
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                    dateiRueckruf?.onReceiveValue(null)
                    dateiRueckruf = cb
                    // Das Artefakt meldet vorher per RezeptApp.quelle(), welcher Knopf es war.
                    // claude.ai reicht das capture-Attribut nicht immer durch.
                    val mehrere = p.mode == FileChooserParams.MODE_OPEN_MULTIPLE
                    val frisch = System.currentTimeMillis() - quelleZeit < 10_000
                    val q = if (frisch) quelle else null
                    quelle = null
                    merke(name, "Dateiauswahl: capture=${p.isCaptureEnabled} quelle=$q")
                    when {
                        q == "kamera" || p.isCaptureEnabled -> kameraStarten()
                        q == "galerie" -> galerieStarten(mehrere)
                        else -> fotoWaehlen(mehrere)
                    }
                    return true
                }

                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    konsole(name, m)
                    return true
                }

                override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                    merke(name, "neues Fenster (Popup)")
                    popupSchliessen()
                    val neu = popupErstellen()
                    val transport = resultMsg.obj as WebView.WebViewTransport
                    transport.webView = neu
                    resultMsg.sendToTarget()
                    return true
                }

                override fun onCloseWindow(window: WebView) {
                    merke(name, "Hauptfenster schließen ignoriert")
                }
            }
        }

    /** Popup-Fenster (z. B. Google-Anmeldung) über dem Reiter Rezept. */
    @SuppressLint("SetJavaScriptEnabled")
    private fun popupErstellen(): WebView {
        val w = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.javaScriptCanOpenWindowsAutomatically = true
            setBackgroundColor(Color.WHITE)
            webViewClient = LogClient("Popup")
            webChromeClient = object : WebChromeClient() {
                override fun onCloseWindow(window: WebView) {
                    merke("Popup", "Fenster schließt sich")
                    popupSchliessen()
                }

                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    konsole("Popup", m)
                    return true
                }
            }
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true)
        inhalt.addView(w, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        popup = w
        zeige(if (aktiv == Reiter.ZETTEL) Reiter.ZETTEL else Reiter.REZEPT)
        return w
    }

    private fun popupSchliessen() {
        val w = popup ?: return
        popup = null
        inhalt.removeView(w)
        w.destroy()
    }
    @Volatile private var quelleZeit = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        logDatei = File(filesDir, "protokoll.txt")
        val alt = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { th, ex ->
            merke("App", "ABSTURZ: ${android.util.Log.getStackTraceString(ex).take(3000)}")
            alt?.uncaughtException(th, ex)
        }
        val wv = try { WebView.getCurrentWebViewPackage()?.let { "${it.packageName} ${it.versionName}" } } catch (e: Exception) { null }
        merke("App", "Start: RezeptFresh ${versionName()}, Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}), ${Build.MANUFACTURER} ${Build.MODEL}, WebView $wv")
        WebView.setWebContentsDebuggingEnabled(true) // Fehlersuche per chrome://inspect

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        rezept = claudeAnsicht("Rezept", "rezept")
        zettel = claudeAnsicht("Zettel", "zettel")

        liste = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true // Filter merken
            settings.allowFileAccess = false
            addJavascriptInterface(AppBruecke(), "Android")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    konsole("Liste", m)
                    return true
                }
            }
            webViewClient = object : LogClient("Liste") {
                override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? =
                    loader.shouldInterceptRequest(req.url)

                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    if (req.url.host == "appassets.androidplatform.net") return false
                    startActivity(Intent(Intent.ACTION_VIEW, req.url))
                    return true
                }
            }
        }

        rewe = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            addJavascriptInterface(ReweBruecke(), "ReweBruecke")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                    konsole("REWE", m)
                    return true
                }
            }
            webViewClient = object : LogClient("REWE") {
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    val host = req.url.host ?: return true
                    if (host == "rewe.de" || host.endsWith(".rewe.de") || host.endsWith(".cloudflare.com")) return false
                    startActivity(Intent(Intent.ACTION_VIEW, req.url))
                    return true
                }
            }
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(rezept, true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(zettel, true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(rewe, true)

        inhalt = FrameLayout(this).apply {
            listOf(rewe, liste, zettel, rezept).forEach { addView(it, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }
        }
        val leiste = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setBackgroundColor(Color.parseColor("#3B1F3A"))
            for ((r, name) in listOf(Reiter.REZEPT to "Rezept", Reiter.ZETTEL to "Zettel", Reiter.LISTE to "Liste", Reiter.REWE to "REWE", Reiter.EINSTELLUNGEN to "⚙")) {
                val b = tab(name) { zeige(r) }
                b.contentDescription = if (r == Reiter.EINSTELLUNGEN) "Einstellungen" else name
                knoepfe[r] = b
                addView(b, LinearLayout.LayoutParams(0, WRAP_CONTENT, if (r == Reiter.EINSTELLUNGEN) 0.6f else 1f))
            }
        }
        // Statusleiste und Navigationsleiste in Aubergine statt Grau, helle Symbole
        androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        setContentView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#3B1F3A"))
            fitsSystemWindows = true
            addView(inhalt, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
            addView(leiste, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        })

        // Falls das Artefakt nur in die Zwischenablage kopiert: Liste trotzdem übernehmen
        (getSystemService(CLIPBOARD_SERVICE) as ClipboardManager).addPrimaryClipChangedListener {
            zwischenablageText().takeIf { it.contains("\"rezeptWarenkorb\"") }?.let { listeUebergeben(it) }
        }

        geteilterText = textAus(intent)
        rezept.loadUrl(ARTEFAKT)
        zettel.loadUrl(ARTEFAKT)
        liste.loadUrl("https://appassets.androidplatform.net/assets/app/index.html")
        rewe.loadUrl("https://www.rewe.de/")
        zeige(if (geteilterText != null) Reiter.LISTE else Reiter.REZEPT)
        updateSuchen(manuell = false)
    }

    // ---------- In-App-Update über GitHub-Releases (Tag vN = versionCode N) ----------
    private fun versionCode(): Long =
        PackageInfoCompat.getLongVersionCode(packageManager.getPackageInfo(packageName, 0))

    private fun versionName(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: "?"

    private fun meldung(text: String) = runOnUiThread { Toast.makeText(this, text, Toast.LENGTH_LONG).show() }

    private fun updateSuchen(manuell: Boolean) {
        Thread {
            try {
                val c = URL("https://api.github.com/repos/$UPDATE_REPO/releases/latest").openConnection() as HttpURLConnection
                c.setRequestProperty("Accept", "application/vnd.github+json")
                c.connectTimeout = 10000
                c.readTimeout = 10000
                if (c.responseCode != 200) {
                    if (manuell) meldung("Update-Prüfung fehlgeschlagen (${c.responseCode})")
                    return@Thread
                }
                val rel = JSONObject(c.inputStream.bufferedReader().readText())
                val neu = rel.optString("tag_name").removePrefix("v").toLongOrNull() ?: 0
                val assets = rel.optJSONArray("assets")
                var url: String? = null
                for (i in 0 until (assets?.length() ?: 0)) {
                    val a = assets!!.getJSONObject(i)
                    if (a.optString("name").endsWith(".apk")) url = a.optString("browser_download_url")
                }
                val ziel = url
                if (neu <= versionCode() || ziel == null) {
                    if (manuell) meldung("Du hast die neueste Version (${versionName()}).")
                    return@Thread
                }
                runOnUiThread {
                    AlertDialog.Builder(this)
                        .setTitle("Update verfügbar")
                        .setMessage("Version $neu ist da. Jetzt laden und installieren?")
                        .setPositiveButton("Installieren") { _, _ -> apkLaden(ziel) }
                        .setNegativeButton("Später", null)
                        .show()
                }
            } catch (e: Exception) {
                if (manuell) meldung("Update-Prüfung fehlgeschlagen: ${e.message}")
            }
        }.start()
    }

    private fun apkLaden(url: String) {
        meldung("Update wird geladen …")
        Thread {
            try {
                val ordner = File(cacheDir, "updates").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
                val datei = File(ordner, "RezeptFresh.apk")
                var c = URL(url).openConnection() as HttpURLConnection
                // GitHub leitet auf den Download-Server weiter
                var schritte = 0
                while (c.responseCode in 300..399 && schritte++ < 5) {
                    c = URL(c.getHeaderField("Location")).openConnection() as HttpURLConnection
                }
                if (c.responseCode != 200) throw Exception("HTTP ${c.responseCode}")
                c.inputStream.use { ein -> datei.outputStream().use { aus -> ein.copyTo(aus) } }
                runOnUiThread { apkInstallieren(datei) }
            } catch (e: Exception) {
                meldung("Update-Download fehlgeschlagen: ${e.message}")
            }
        }.start()
    }

    private fun apkInstallieren(datei: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            // Einmalig erlauben: „Apps aus dieser Quelle installieren“
            wartendeApk = datei
            meldung("Bitte „Aus dieser Quelle zulassen“ einschalten und zurückkehren.")
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            return
        }
        wartendeApk = null
        val uri = FileProvider.getUriForFile(this, "de.rezeptfresh.dateien", datei)
        startActivity(Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        })
    }

    override fun onResume() {
        super.onResume()
        val apk = wartendeApk
        if (apk != null && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls())) {
            apkInstallieren(apk)
        }
    }

    private fun tab(text: String, klick: () -> Unit) = Button(this).apply {
        this.text = text
        textSize = 16f
        gravity = Gravity.CENTER
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.TRANSPARENT)
        setOnClickListener { klick() }
    }

    private fun ansicht(r: Reiter) = when (r) {
        Reiter.REZEPT -> rezept
        Reiter.ZETTEL -> zettel
        Reiter.LISTE, Reiter.EINSTELLUNGEN -> liste
        Reiter.REWE -> rewe
    }

    private fun zeige(r: Reiter) {
        aktiv = r
        val sichtbar = ansicht(r)
        for (v in listOf(rezept, zettel, liste, rewe)) v.visibility = if (v == sichtbar) View.VISIBLE else View.INVISIBLE
        popup?.visibility = if (r == Reiter.REZEPT || r == Reiter.ZETTEL) View.VISIBLE else View.INVISIBLE
        for (x in Reiter.values()) knoepfe[x]?.alpha = if (x == r) 1f else 0.6f
        if (r == Reiter.LISTE || r == Reiter.EINSTELLUNGEN) {
            val seite = if (r == Reiter.LISTE) "liste" else "einstellungen"
            liste.evaluateJavascript("window.zeigeSeite && window.zeigeSeite('$seite')", null)
        }
    }

    /** Protokoll aller Reiter: im Speicher und in protokoll.txt (überlebt Neustarts). */
    private fun merke(reiter: String, text: String) {
        val zeile = "${java.text.SimpleDateFormat("dd.MM. HH:mm:ss", java.util.Locale.GERMANY).format(java.util.Date())} [$reiter] $text"
        android.util.Log.i("RezeptFresh", zeile)
        synchronized(protokoll) {
            protokoll.addLast(zeile)
            while (protokoll.size > 400) protokoll.removeFirst()
            val f = logDatei ?: return
            try {
                if (f.length() > 400_000) f.writeText(f.readText().takeLast(200_000))
                f.appendText(zeile + "\n")
            } catch (_: Exception) {}
        }
    }

    private fun protokollText(): String = synchronized(protokoll) {
        val f = logDatei
        if (f != null && f.exists()) f.readText().takeLast(150_000) else protokoll.joinToString("\n")
    }

    private fun konsole(reiter: String, m: ConsoleMessage) {
        val stufe = m.messageLevel()
        // Rezept-Seite: alles; sonst nur Warnungen und Fehler
        if (reiter == "Rezept" || stufe == ConsoleMessage.MessageLevel.ERROR || stufe == ConsoleMessage.MessageLevel.WARNING) {
            merke(reiter, "Konsole $stufe: ${m.message().take(400)} (${m.sourceId().substringAfterLast('/').take(60)}:${m.lineNumber()})")
        }
    }

    /** claude.ai-Rahmen ums Artefakt in den App-Farben (Hinweistext bleibt sichtbar). */
    private fun rahmenFaerben(view: WebView) {
        val css = "html,body,#top-edge,#hdr,#legal-notice,#host-attribution{background:#3b1f3a!important;color:#fbf3fa!important;border-color:#3b1f3a!important;box-shadow:none!important}" +
            "#top-edge *{border-color:#5a3a58!important}#hdr button,#hdr a{color:#fbf3fa!important}" +
            "#legal-notice,#legal-notice *{color:#dccbd9!important}#legal-notice a{color:#f2b705!important}"
        // Konstruierte Stylesheets gehen auch mit der strengen CSP von claude.ai
        view.evaluateJavascript("""(function(){try{if(window.__rfFarbe)return;var s=new CSSStyleSheet();s.replaceSync(${JSONObject.quote(css)});document.adoptedStyleSheets=document.adoptedStyleSheets.concat([s]);window.__rfFarbe=1}catch(e){}})()""", null)
    }

    /** Was zeigt die Seite gerade? Hilft bei weißen oder schwarzen Bildschirmen. */
    private fun seiteUntersuchen(reiter: String, view: WebView) {
        view.evaluateJavascript("""(function(){try{var b=document.body;return JSON.stringify({titel:document.title,zustand:document.readyState,text:b?b.innerText.trim().length:-1,elemente:document.getElementsByTagName('*').length,iframes:document.getElementsByTagName('iframe').length,hintergrund:b?getComputedStyle(b).backgroundColor:'',anfang:b?b.innerText.trim().slice(0,120):''})}catch(e){return 'Fehler '+e}})()""") {
            merke(reiter, "Seite: ${view.url} → $it")
        }
    }

    /** WebViewClient, der Seitenwechsel und Fehler ins Protokoll schreibt. */
    private open inner class LogClient(val reiter: String) : WebViewClient() {
        open fun seiteGewechselt(view: WebView, url: String) {}

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            merke(reiter, "lädt: $url")
        }

        override fun onPageFinished(view: WebView, url: String) {
            merke(reiter, "geladen: $url")
            if ((reiter == "Rezept" || reiter == "Zettel") && url.startsWith("https://claude.ai/artifact")) rahmenFaerben(view)
            view.postDelayed({ seiteUntersuchen(reiter, view) }, 4000)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            merke(reiter, "Adresse: $url")
            seiteGewechselt(view, url)
            view.postDelayed({ seiteUntersuchen(reiter, view) }, 4000)
        }

        override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
            merke(reiter, "Fehler ${err.errorCode} ${err.description}${if (req.isForMainFrame) " (Hauptseite)" else ""}: ${req.url.toString().take(200)}")
        }

        override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, res: WebResourceResponse) {
            merke(reiter, "HTTP ${res.statusCode}${if (req.isForMainFrame) " (Hauptseite)" else ""}: ${req.url.host}${req.url.path?.take(150)}")
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            merke(reiter, "SSL-Fehler ${error.primaryError}: ${error.url}")
            handler.cancel()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            merke(reiter, "Seite abgestürzt (crash=${detail.didCrash()}), lade neu")
            view.post { view.reload() }
            return true
        }
    }

    /** Liste aus dem Artefakt an den Reiter „Liste“ geben (dieselbe Liste nur einmal). */
    private fun listeUebergeben(text: String) {
        if (text == letzteListe) return
        letzteListe = text
        zeige(Reiter.LISTE)
        liste.evaluateJavascript("window.geteilt && window.geteilt(${JSONObject.quote(text)})", null)
    }

    private fun zwischenablageText(): String {
        val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip ?: return ""
        if (clip.itemCount == 0) return ""
        return clip.getItemAt(0).coerceToText(this)?.toString() ?: ""
    }

    // ---------- Foto für das Artefakt: eigene Auswahl Kamera oder Galerie ----------
    private fun fotoWaehlen(mehrere: Boolean) {
        AlertDialog.Builder(this)
            .setTitle("Rezeptfoto")
            .setItems(arrayOf("Foto machen", "Aus der Galerie")) { _, welche ->
                if (welche == 0) kameraStarten() else galerieStarten(mehrere)
            }
            .setOnCancelListener { abbrechen() }
            .show()
    }

    private fun kameraStarten() {
        val ordner = File(cacheDir, "fotos").apply { mkdirs() }
        ordner.listFiles()?.forEach { it.delete() } // alte Fotos wegräumen
        val datei = File(ordner, "rezept-${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(this, "de.rezeptfresh.dateien", datei)
        kameraDatei = datei
        kameraUri = uri
        val kamera = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            clipData = ClipData.newRawUri("foto", uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            startActivityForResult(kamera, FOTO)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, "Keine Kamera-App gefunden", Toast.LENGTH_LONG).show()
            abbrechen()
        }
    }

    private fun galerieStarten(mehrere: Boolean) {
        kameraDatei = null
        kameraUri = null
        val galerie = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "image/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, mehrere)
        }
        try {
            startActivityForResult(galerie, FOTO)
        } catch (e: ActivityNotFoundException) {
            abbrechen()
        }
    }

    private fun abbrechen() {
        dateiRueckruf?.onReceiveValue(null)
        dateiRueckruf = null
    }

    @Deprecated("startActivityForResult reicht hier")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != FOTO) return
        val cb = dateiRueckruf ?: return
        dateiRueckruf = null
        if (resultCode != RESULT_OK) {
            cb.onReceiveValue(null)
            return
        }
        val uris = mutableListOf<Uri>()
        data?.clipData?.let { c -> for (i in 0 until c.itemCount) uris.add(c.getItemAt(i).uri) }
        data?.data?.let { if (it !in uris) uris.add(it) }
        if (uris.isEmpty()) {
            // Kamera: Foto liegt in der vorher übergebenen Datei
            val f = kameraDatei
            val u = kameraUri
            if (f != null && u != null && f.length() > 0) uris.add(u)
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private fun textAus(i: Intent?): String? =
        if (i?.action == Intent.ACTION_SEND) i.getStringExtra(Intent.EXTRA_TEXT) else null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        textAus(intent)?.let { listeUebergeben(it) }
    }

    @Deprecated("Activity.onBackPressed reicht hier")
    override fun onBackPressed() {
        val v = ansicht(aktiv)
        val pop = popup
        when {
            (aktiv == Reiter.REZEPT || aktiv == Reiter.ZETTEL) && pop != null -> if (pop.canGoBack()) pop.goBack() else popupSchliessen()
            (aktiv == Reiter.REZEPT || aktiv == Reiter.ZETTEL || aktiv == Reiter.REWE) && v.canGoBack() -> v.goBack()
            aktiv != Reiter.REZEPT -> zeige(Reiter.REZEPT)
            else -> super.onBackPressed()
        }
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    /** Im Artefakt-Fenster: nimmt nur eine Zutatenliste im Format des Artefakts an. */
    inner class RezeptBruecke(private val art: String) {
        /** Welcher Reiter: "rezept" oder "zettel". */
        @JavascriptInterface
        fun modus(): String = art

        @JavascriptInterface
        fun liste(text: String): Boolean {
            val ok = try {
                JSONObject(text).optInt("rezeptWarenkorb") == 1
            } catch (e: Exception) {
                false
            }
            if (ok) runOnUiThread { listeUebergeben(text) }
            return ok
        }

        /** Das Artefakt sagt vor dem Öffnen der Dateiauswahl: "kamera" oder "galerie". */
        @JavascriptInterface
        fun quelle(art: String) {
            quelle = art
            quelleZeit = System.currentTimeMillis()
        }
    }

    /** Für die eigene Oberfläche („Liste“). Diese lädt nur Dateien aus der App. */
    inner class AppBruecke {
        @JavascriptInterface
        fun zwischenablage(): String = zwischenablageText()

        @JavascriptInterface
        fun geteilterText(): String = geteilterText.also { geteilterText = null } ?: ""

        @JavascriptInterface
        fun zeigeRewe() = runOnUiThread { zeige(Reiter.REWE) }

        @JavascriptInterface
        fun zeigeRezept() = runOnUiThread { zeige(Reiter.REZEPT) }

        @JavascriptInterface
        fun version(): String = versionName()

        @JavascriptInterface
        fun rezeptNeuLaden() = runOnUiThread {
            merke("App", "Rezept-Seite neu laden")
            rezept.loadUrl(ARTEFAKT)
            zettel.loadUrl(ARTEFAKT)
            zeige(Reiter.REZEPT)
        }

        @JavascriptInterface
        fun reweNeuLaden() = runOnUiThread {
            rewe.loadUrl("https://www.rewe.de/")
            zeige(Reiter.REWE)
        }

        @JavascriptInterface
        fun protokoll(): String = protokollText()

        @JavascriptInterface
        fun protokollTeilen() = runOnUiThread {
            val senden = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, "RezeptFresh Protokoll")
                putExtra(Intent.EXTRA_TEXT, protokollText().takeLast(90_000))
            }
            startActivity(Intent.createChooser(senden, "Protokoll teilen"))
        }

        @JavascriptInterface
        fun protokollLeeren() {
            synchronized(protokoll) { protokoll.clear(); logDatei?.delete() }
            merke("App", "Protokoll geleert, Version ${versionName()}")
        }

        @JavascriptInterface
        fun claudeAbmelden() = runOnUiThread {
            merke("App", "Claude-Daten in der App löschen")
            val cm = CookieManager.getInstance()
            for (seite in listOf("https://claude.ai", "https://www.claude.ai")) {
                cm.getCookie(seite)?.split(";")?.map { it.substringBefore("=").trim() }?.filter { it.isNotEmpty() }?.forEach { name ->
                    cm.setCookie(seite, "$name=; Max-Age=0; Path=/")
                    cm.setCookie(seite, "$name=; Max-Age=0; Path=/; Domain=.claude.ai")
                }
            }
            cm.flush()
            WebStorage.getInstance().deleteOrigin("https://claude.ai")
            rezept.clearCache(false)
            zettel.clearCache(false)
            rezept.loadUrl(ARTEFAKT)
            zettel.loadUrl(ARTEFAKT)
            zeige(Reiter.REZEPT)
        }

        @JavascriptInterface
        fun kopieren(text: String) = runOnUiThread {
            val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("RezeptFresh", text))
            Toast.makeText(this@MainActivity, "Kopiert", Toast.LENGTH_SHORT).show()
        }

        @JavascriptInterface
        fun updateSuchen() = this@MainActivity.updateSuchen(manuell = true)

        @JavascriptInterface
        fun oeffne(url: String) {
            if (url.startsWith("https://")) startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }

        /** Führt einen fetch() in der rewe.de-Seite aus; die Antwort kommt über window.reweAntwort zurück. */
        @JavascriptInterface
        fun anfrage(id: String, anfrageJson: String) {
            offen.add(id)
            runOnUiThread {
                val url = rewe.url ?: ""
                if (!url.startsWith("https://www.rewe.de/")) {
                    antworten(id, JSONObject().put("fehler", "keine-rewe-seite").toString())
                    return@runOnUiThread
                }
                val js = """
                    (async () => {
                      const id = ${JSONObject.quote(id)};
                      try {
                        const q = JSON.parse(${JSONObject.quote(anfrageJson)});
                        if (!q.url.startsWith("/")) throw new Error("nur rewe.de");
                        const r = await fetch(q.url, { method: q.method, headers: q.headers, body: q.body, credentials: "include" });
                        const text = await r.text();
                        ReweBruecke.fertig(id, JSON.stringify({ status: r.status, ctype: r.headers.get("content-type") || "", text }));
                      } catch (e) {
                        ReweBruecke.fertig(id, JSON.stringify({ fehler: String(e) }));
                      }
                    })();
                """.trimIndent()
                rewe.evaluateJavascript(js, null)
            }
        }
    }

    /** Im rewe.de-Fenster: nimmt nur Antworten auf eigene, offene Anfragen an. */
    inner class ReweBruecke {
        @JavascriptInterface
        fun fertig(id: String, antwortJson: String) {
            if (offen.remove(id)) runOnUiThread { antworten(id, antwortJson) }
        }
    }

    private fun antworten(id: String, json: String) {
        offen.remove(id)
        liste.evaluateJavascript("window.reweAntwort(${JSONObject.quote(id)}, ${JSONObject.quote(json)})", null)
    }

    companion object {
        private const val ARTEFAKT = "https://claude.ai/artifact/CTqeg7ntUtPdtQjPBK7ZTU"
        private const val FOTO = 7
        private const val UPDATE_REPO = "Monaco85/RezeptFresh"
    }
}
