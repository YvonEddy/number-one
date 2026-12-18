package mg.numberone.inventaire;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.AtomicFile;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String SITE = "https://numberone.invalid";
    private static final int CAMERA = 1;
    private static final int GALLERY = 2;
    private static final int EXPORT = 3;
    private static final int IMPORT = 4;
    private static final int PAIRING = 5;
    private static final String BACKUP_HEADER = "NUMBER-ONE-1";
    private static final int PHOTO_SIDE = 3000;
    private static final int PHOTO_TARGET_BYTES = 550000;
    private static final long BACKUP_CACHE_AGE = 12L * 60 * 60 * 1000;

    private WebView web;
    private AtomicFile store;
    private File photos;
    private String cameraId;
    private boolean selectingPhoto;
    private boolean pageReady;
    private String queuedPhoto;
    private String queuedError;
    private boolean queuedResult;
    private boolean sharingBackup;
    private final ExecutorService ocrExecutor = Executors.newSingleThreadExecutor();
    private final android.content.BroadcastReceiver bondReceiver=new android.content.BroadcastReceiver() {
        @Override public void onReceive(android.content.Context context,Intent intent) {
            String action=android.bluetooth.BluetoothDevice.ACTION_BOND_STATE_CHANGED;
            if (!action.equals(intent.getAction())) return;
            android.bluetooth.BluetoothDevice device=intent.getParcelableExtra(android.bluetooth.BluetoothDevice.EXTRA_DEVICE);
            if (device==null || !PcLink.isPendingPair(MainActivity.this,device.getAddress())) return;
            int state=intent.getIntExtra(android.bluetooth.BluetoothDevice.EXTRA_BOND_STATE,-1);
            pairingMessage(PcLink.finishPair(MainActivity.this,state==android.bluetooth.BluetoothDevice.BOND_NONE));
        }
    };

    @Override public void onCreate(Bundle previous) {
        super.onCreate(previous);
        android.content.IntentFilter bondFilter=new android.content.IntentFilter(android.bluetooth.BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        if (android.os.Build.VERSION.SDK_INT>=33) registerReceiver(bondReceiver,bondFilter,android.content.Context.RECEIVER_EXPORTED);
        else registerReceiver(bondReceiver,bondFilter);
        getWindow().setStatusBarColor(Color.rgb(20,58,43));
        getWindow().setNavigationBarColor(Color.rgb(250,251,246));
        getWindow().getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        store = new AtomicFile(new File(getFilesDir(),"inventaire.json"));
        photos = new File(getFilesDir(),"photos");
        photos.mkdirs();
        clearExpiredBackups();
        if (previous != null) {
            cameraId = previous.getString("camera");
            selectingPhoto = previous.getBoolean("selecting");
        }

        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Phone(),"Phone");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equals(uri.getScheme()) && "numberone.invalid".equals(uri.getHost())) {
                    String path = uri.getPath();
                    try {
                        switch (path == null ? "" : path) {
                            case "/": return asset("index.html","text/html");
                            case "/app.css": return asset("app.css","text/css");
                            case "/app.js": return asset("app.js","text/javascript");
                            case "/logic.js": return asset("logic.js","text/javascript");
                            case "/ocr.js": return asset("ocr.js","text/javascript");
                            default:
                                if (path != null && path.matches("/ocr/(?:tesseract\\.min\\.js|worker\\.min\\.js|tesseract-core-(?:relaxedsimd-|simd-)?lstm\\.wasm\\.js)")) {
                                    return asset("ocr-" + uri.getLastPathSegment(),"text/javascript");
                                }
                                if ("/ocr/fra.traineddata".equals(path)) {
                                    return new WebResourceResponse("application/octet-stream",null,getAssets().open("ocr-fra.traineddata"));
                                }
                                if (path != null && path.matches("/photos/[a-f0-9-]{36}\\.jpg")) {
                                    return new WebResourceResponse("image/jpeg",null,
                                        new FileInputStream(new File(photos,uri.getLastPathSegment())));
                                }
                        }
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",
                    java.util.Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (!url.equals(SITE + "/")) return;
                pageReady = true;
                if (queuedResult) sendPhoto(queuedPhoto,queuedError);
            }
        });
        setContentView(web);
        web.loadUrl(SITE + "/");
    }

    private WebResourceResponse asset(String name,String type) throws IOException {
        return new WebResourceResponse(type,"UTF-8",getAssets().open(name));
    }

    @Override protected void onSaveInstanceState(Bundle out) {
        out.putString("camera",cameraId);
        out.putBoolean("selecting",selectingPhoto);
        super.onSaveInstanceState(out);
    }

    public final class Phone {
        @JavascriptInterface public synchronized String load() {
            try { return new String(store.readFully(),StandardCharsets.UTF_8); }
            catch (java.io.FileNotFoundException absent) { return ""; }
            catch (IOException error) { return null; }
        }

        @JavascriptInterface public synchronized boolean save(String value) {
            FileOutputStream out = null;
            try {
                out = store.startWrite();
                out.write(value.getBytes(StandardCharsets.UTF_8));
                store.finishWrite(out);
                return true;
            } catch (IOException error) {
                store.failWrite(out);
                return false;
            }
        }

        @JavascriptInterface public void photo(boolean camera) { runOnUiThread(() -> {
            if (camera && checkSelfPermission(android.Manifest.permission.CAMERA)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{android.Manifest.permission.CAMERA},428);
            else choosePhoto(camera);
        }); }
        @JavascriptInterface public String pcLinkStatus() { return PcLink.status(MainActivity.this); }
        @JavascriptInterface public boolean pairPc(String address) { return PcLink.pair(MainActivity.this,address); }
        @JavascriptInterface public void scanPairing() { runOnUiThread(()->openPairingCamera()); }
        @JavascriptInterface public void bluetoothSettings() {
            runOnUiThread(()->{
                if (android.os.Build.VERSION.SDK_INT>=31 &&
                    checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT)!=android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{android.Manifest.permission.BLUETOOTH_CONNECT},426);
                } else startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS));
            });
        }
        @JavascriptInterface public boolean queueToPc(String id,String mode) { return PcLink.enqueue(MainActivity.this,id,mode); }
        @JavascriptInterface public void retryPc() { PcLink.schedule(MainActivity.this); PcLink.checkConnection(MainActivity.this,false); }
        @JavascriptInterface public void sendPendingNow() { PcLink.retryNow(MainActivity.this); }
        @JavascriptInterface public void recognizePhoto(int task,String id,boolean sale,double left,double top,double right,double bottom) {
            if (id == null || !id.matches("[a-f0-9-]{36}")) {
                reportOcr(task,null,"PHOTO");
                return;
            }
            ocrExecutor.execute(() -> {
                try {
                    String result=OfflineOcr.read(MainActivity.this,new File(photos,id+".jpg"),
                        new double[]{left,top,right,bottom},sale).toString();
                    reportOcr(task,result,null);
                } catch (LinkageError error) {
                    reportOcr(task,null,"MOTEUR");
                } catch (Exception error) {
                    String code=error.getMessage();
                    reportOcr(task,null,("PHOTO".equals(code)||"MODELE".equals(code)||"CADRAGE".equals(code))?code:"LECTURE");
                }
            });
        }
        @JavascriptInterface public void backup(boolean export) { runOnUiThread(() -> chooseBackup(export)); }
        @JavascriptInterface public void shareBackup() { runOnUiThread(() -> prepareSharedBackup()); }
        @JavascriptInterface public long photoBytes() {
            long total=0;
            File[] images=photos.listFiles((folder,name)->name.endsWith(".jpg"));
            if (images != null) for (File image : images) total+=image.length();
            return total;
        }

        @JavascriptInterface public void discardPhoto(String id) {
            if (id != null && id.matches("[a-f0-9-]{36}")) new File(photos,id + ".jpg").delete();
        }
    }

    private void choosePhoto(boolean camera) {
        if (selectingPhoto) return;
        selectingPhoto = true;
        try {
            if (camera) {
                cameraId = UUID.randomUUID().toString();
                Uri target = Uri.parse("content://" + getPackageName() + ".camera/" + cameraId);
                Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                intent.putExtra(MediaStore.EXTRA_OUTPUT,target);
                intent.setClipData(ClipData.newRawUri("Photo d’inventaire",target));
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                startActivityForResult(intent,CAMERA);
            } else {
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.setType("image/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.putExtra(Intent.EXTRA_LOCAL_ONLY,true);
                startActivityForResult(intent,GALLERY);
            }
        } catch (RuntimeException error) {
            selectingPhoto = false;
            cameraId = null;
            sendPhoto(null,"Impossible d’ouvrir " + (camera ? "l’appareil photo." : "la galerie."));
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request,result,data);
        if (request==PAIRING) {
            if (result==RESULT_OK && data!=null && data.hasExtra("code")) pairingMessage(PcLink.pairQr(this,data.getStringExtra("code")));
            else if (result==RESULT_FIRST_USER) pairingMessage("Impossible d’ouvrir la caméra pour lire le QR code.");
            return;
        }
        if (request == EXPORT || request == IMPORT) {
            if (result == RESULT_OK && data != null && data.getData() != null) {
                Uri target = data.getData();
                new Thread(() -> transferBackup(target,request == EXPORT),"registre-sauvegarde").start();
            }
            return;
        }
        if (request != CAMERA && request != GALLERY) return;
        String id = request == CAMERA ? cameraId : UUID.randomUUID().toString();
        cameraId = null;
        File raw = request == CAMERA && id != null ? new File(getCacheDir(),"camera-" + id + ".jpg") : null;
        Uri uri = data == null ? null : data.getData();
        if (result != RESULT_OK || id == null) {
            if (raw != null) raw.delete();
            sendPhoto(null,null);
            return;
        }
        new Thread(() -> {
            File image = new File(photos,id + ".jpg");
            try {
                ImageDecoder.Source source = raw != null ? ImageDecoder.createSource(raw)
                    : ImageDecoder.createSource(getContentResolver(),uri);
                Bitmap bitmap = ImageDecoder.decodeBitmap(source,(decoder,info,ignored) -> {
                    decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                    int width = info.getSize().getWidth(), height = info.getSize().getHeight();
                    double scale = Math.min(1.0,(double)PHOTO_SIDE / Math.max(width,height));
                    decoder.setTargetSize(Math.max(1,(int)(width * scale)),Math.max(1,(int)(height * scale)));
                });
                try (FileOutputStream out = new FileOutputStream(image)) {
                    out.write(compactJpeg(bitmap));
                    out.getFD().sync();
                } finally { bitmap.recycle(); }
                runOnUiThread(() -> sendPhoto(id,null));
            } catch (IOException | RuntimeException error) {
                image.delete();
                runOnUiThread(() -> sendPhoto(null,"Impossible de copier cette photo sur le téléphone."));
            } finally {
                if (raw != null) raw.delete();
            }
        },"photo-inventaire").start();
    }

    private void chooseBackup(boolean export) {
        Intent intent = new Intent(export ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.setType(export ? "application/octet-stream" : "*/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        if (export) intent.putExtra(Intent.EXTRA_TITLE,"Number-One-" + System.currentTimeMillis() + ".n1backup");
        try { startActivityForResult(intent,export ? EXPORT : IMPORT); }
        catch (RuntimeException error) { backupResult(null,"Impossible d’ouvrir le sélecteur de fichiers.",null); }
    }

    private static byte[] compactJpeg(Bitmap image) throws IOException {
        ByteArrayOutputStream compressed = new ByteArrayOutputStream();
        for (int quality : new int[]{86,81,76}) {
            compressed.reset();
            if (!image.compress(Bitmap.CompressFormat.JPEG,quality,compressed)) throw new IOException("Photo illisible");
            if (compressed.size() <= PHOTO_TARGET_BYTES) break;
        }
        // Keep demanding pages readable even when they exceed the size target.
        return compressed.toByteArray();
    }

    private File sharedBackupFolder() {
        return new File(getCacheDir(),"number-one-backups");
    }

    private void clearExpiredBackups() {
        long window = System.currentTimeMillis() - BACKUP_CACHE_AGE;
        File[] copies = sharedBackupFolder().listFiles();
        if (copies != null) for (File file : copies) if (file.lastModified() < window) file.delete();
    }

    private void prepareSharedBackup() {
        if (sharingBackup) return;
        sharingBackup = true;
        clearExpiredBackups();
        File folder = sharedBackupFolder();
        folder.mkdirs();
        String name = "Number-One-" + System.currentTimeMillis() + "-" + UUID.randomUUID().toString().substring(0,8) + ".n1backup";
        File file = new File(folder,name);
        new Thread(() -> {
            try {
                writeBackup(new FileOutputStream(file));
                runOnUiThread(() -> openBackupShare(name));
            } catch (Exception error) {
                file.delete();
                runOnUiThread(() -> {
                    sharingBackup = false;
                    backupResult(null,"Impossible de préparer la sauvegarde. Vérifiez l’espace libre sur le téléphone.",null);
                });
            }
        },"partage-sauvegarde").start();
    }

    private void openBackupShare(String name) {
        sharingBackup = false;
        Uri file = new Uri.Builder().scheme("content").authority(getPackageName()+".backup").appendPath(name).build();
        Intent share = new Intent(Intent.ACTION_SEND);
        share.setType("application/octet-stream");
        share.putExtra(Intent.EXTRA_STREAM,file);
        share.setClipData(ClipData.newRawUri("Sauvegarde Number One",file));
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { startActivity(Intent.createChooser(share,"Enregistrer la sauvegarde")); }
        catch (RuntimeException error) { backupResult(null,"Le partage est indisponible. Utilisez Enregistrer une sauvegarde.",null); }
    }

    private Set<String> listedPhotos(String data) throws Exception {
        Set<String> ids = new HashSet<>();
        JSONObject json = new JSONObject(data);
        if (json.getInt("version") != 1) throw new IOException("Version inconnue");
        JSONArray logs = json.getJSONArray("logs");
        for (int i=0;i<logs.length();i++) {
            JSONArray photoList = logs.getJSONObject(i).optJSONArray("photos");
            if (photoList == null) continue;
            for (int p=0;p<photoList.length();p++) {
                String id = photoList.getString(p);
                if (!id.matches("[a-f0-9-]{36}")) throw new IOException("Nom de photo incorrect");
                ids.add(id);
            }
        }
        return ids;
    }

    private void writeBackup(OutputStream destination) throws Exception {
        try (BufferedWriter out = new BufferedWriter(new OutputStreamWriter(destination,StandardCharsets.UTF_8))) {
                String data = new String(store.readFully(),StandardCharsets.UTF_8);
                Set<String> ids = listedPhotos(data);
                    out.write(BACKUP_HEADER); out.newLine();
                    out.write(data); out.newLine();
                    for (String id : ids) {
                        File image = new File(photos,id + ".jpg");
                        try (FileInputStream in = new FileInputStream(image)) {
                            byte[] bytes = readImage(in,image.length());
                            out.write(id + "\t" + Base64.encodeToString(bytes,Base64.NO_WRAP));
                            out.newLine();
                        }
                    }
        }
    }

    private void transferBackup(Uri target,boolean export) {
        try {
            if (export) {
                writeBackup(getContentResolver().openOutputStream(target,"wt"));
                runOnUiThread(() -> backupResult(null,null,"Sauvegarde du registre et des photos créée."));
            } else {
                String data;
                try (BufferedReader in = new BufferedReader(new InputStreamReader(
                        getContentResolver().openInputStream(target),StandardCharsets.UTF_8))) {
                    if (!BACKUP_HEADER.equals(in.readLine())) throw new IOException("Format inconnu");
                    data = in.readLine();
                    Set<String> missing = listedPhotos(data);
                    String line;
                    while ((line=in.readLine()) != null) {
                        int tab = line.indexOf('\t');
                        if (tab != 36 || line.length() > 16000000) throw new IOException("Photo invalide");
                        String id = line.substring(0,tab);
                        if (!missing.remove(id)) throw new IOException("Photo inconnue ou dupliquée");
                        byte[] bytes = Base64.decode(line.substring(tab+1),Base64.NO_WRAP);
                        if (!validJpeg(bytes)) throw new IOException("Image invalide");
                        File image = new File(photos,id+".jpg");
                        if (image.exists()) {
                            try (FileInputStream old = new FileInputStream(image)) {
                                if (!java.util.Arrays.equals(readImage(old,image.length()),bytes)) throw new IOException("Photo en conflit");
                            }
                        } else {
                            AtomicFile destination = new AtomicFile(image);
                            FileOutputStream out = destination.startWrite();
                            try { out.write(bytes); destination.finishWrite(out); }
                            catch (IOException error) { destination.failWrite(out); throw error; }
                        }
                    }
                    if (!missing.isEmpty()) throw new IOException("Photos manquantes");
                }
                runOnUiThread(() -> backupResult(data,null,null));
            }
        } catch (Exception error) {
            runOnUiThread(() -> backupResult(null,export ?
                "Impossible d’écrire la sauvegarde. Vérifiez le dossier et l’espace libre." :
                "Le fichier ne correspond pas à une sauvegarde Number One complète.",null));
        }
    }

    private static boolean validJpeg(byte[] bytes) {
        return bytes.length >= 4 && (bytes[0]&255)==255 && (bytes[1]&255)==216 &&
            (bytes[bytes.length-2]&255)==255 && (bytes[bytes.length-1]&255)==217;
    }

    private static byte[] readImage(FileInputStream in,long size) throws IOException {
        if (size < 4 || size > 12000000) throw new IOException("Taille de photo incorrecte");
        byte[] bytes = new byte[(int)size];
        new java.io.DataInputStream(in).readFully(bytes);
        if (!validJpeg(bytes)) throw new IOException("Image invalide");
        return bytes;
    }

    private void backupResult(String data,String error,String message) {
        web.evaluateJavascript("window.backupResult(" + quote(data) + "," + quote(error) + "," + quote(message) + ")",null);
    }

    private void sendPhoto(String id,String error) {
        selectingPhoto = false;
        if (!pageReady) {
            queuedResult = true;
            queuedPhoto = id;
            queuedError = error;
            return;
        }
        queuedResult = false;
        web.evaluateJavascript("window.photoResult(" + quote(id) + "," + quote(error) + ")",null);
    }

    private void reportOcr(int task,String result,String error) {
        runOnUiThread(() -> {
            if (!isDestroyed()) web.evaluateJavascript("window.ocrResult(" + task + "," + quote(result) + "," + quote(error) + ")",null);
        });
    }

    private static String quote(String value) { return value == null ? "null" : JSONObject.quote(value); }

    @Override protected void onResume() {
        super.onResume();
        PcLink.schedule(this);
        PcLink.checkConnection(this,false);
        pairingMessage(PcLink.finishPair(this,false));
        if (pageReady) web.evaluateJavascript("window.bluetoothChanged?.()",null);
    }

    private void openPairingCamera() {
        java.util.List<String> permissions=new java.util.ArrayList<>();
        int granted=android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (checkSelfPermission(android.Manifest.permission.CAMERA)!=granted) permissions.add(android.Manifest.permission.CAMERA);
        if (android.os.Build.VERSION.SDK_INT>=31 && checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT)!=granted)
            permissions.add(android.Manifest.permission.BLUETOOTH_CONNECT);
        if (!permissions.isEmpty()) requestPermissions(permissions.toArray(new String[0]),427);
        else startActivityForResult(new Intent(this,PairingCamera.class),PAIRING);
    }

    private void pairingMessage(String message) {
        if (pageReady && !message.isEmpty()) web.evaluateJavascript("window.bluetoothChanged?.("+quote(message)+")",null);
    }

    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(requestCode,permissions,results);
        if (requestCode==426 && results.length>0 && results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)
            startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS));
        if (requestCode==427 && results.length>0) {
            for (int result:results) if (result!=android.content.pm.PackageManager.PERMISSION_GRANTED) {
                pairingMessage("Autorisez la caméra et le Bluetooth pour scanner le QR code.");
                return;
            }
            openPairingCamera();
        }
        if (requestCode==428 && results.length>0) {
            if (results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED) choosePhoto(true);
            else sendPhoto(null,"Autorisez la caméra pour photographier la fiche.");
        }
    }

    @Override protected void onDestroy() {
        unregisterReceiver(bondReceiver);
        ocrExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.appBack()", result -> {
            if (!"true".equals(result)) super.onBackPressed();
        });
    }
}
