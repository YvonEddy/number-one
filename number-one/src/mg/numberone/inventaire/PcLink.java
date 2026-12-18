package mg.numberone.inventaire;

import android.app.job.JobInfo;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.util.AtomicFile;
import org.json.JSONObject;
import org.json.JSONArray;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Comparator;

final class PcLink {
    private static final int JOB=42619;
    private static final long LINK_CHECK_INTERVAL=30000;
    private static final UUID SERVICE=UUID.fromString("2d022db0-4b31-41fd-bce6-59a31064b533");
    private static final java.util.concurrent.ExecutorService checks=Executors.newSingleThreadExecutor();
    private static final Object checkLock=new Object();
    private static final Object radioLock=new Object();
    private static volatile boolean sending=false;
    private static volatile String checking="";
    private static long attemptedAt;
    private PcLink(){}

    private static android.content.SharedPreferences prefs(Context c) { return c.getSharedPreferences("liaison-pc",Context.MODE_PRIVATE); }
    private static File folder(Context c) { return new File(c.getNoBackupFilesDir(),"fiches-a-envoyer"); }
    private static File image(Context c,String id) { return new File(new File(c.getFilesDir(),"photos"),id+".jpg"); }
    private static File[] pending(Context c) {
        File[] files=folder(c).listFiles((dir,name)->name.matches("[a-f0-9-]{36}\\.json"));
        if (files==null) return new File[0];
        Arrays.sort(files,Comparator.comparingLong(File::lastModified));
        return files;
    }
    private static android.bluetooth.BluetoothAdapter adapter(Context c) {
        BluetoothManager manager=c.getSystemService(BluetoothManager.class);
        return manager==null?null:manager.getAdapter();
    }
    private static java.util.Set<BluetoothDevice> devices(Context c) {
        try {
            android.bluetooth.BluetoothAdapter radio=adapter(c);
            if (radio!=null && radio.isEnabled()) return radio.getBondedDevices();
        } catch (SecurityException ignored) {}
        return java.util.Collections.emptySet();
    }
    private static BluetoothDevice find(Context c,String address) {
        for (BluetoothDevice device:devices(c)) if (device.getAddress().equals(address)) return device;
        return null;
    }
    static boolean pair(Context c,String address) {
        BluetoothDevice device=find(c,address);
        if (device==null) return false;
        boolean saved=prefs(c).edit().putString("bluetooth",device.getAddress()).remove("pairing").remove("host").remove("key")
            .remove("error").remove("linkAt").remove("linkError").commit();
        if (saved) {
            JobScheduler jobs=c.getSystemService(JobScheduler.class);
            if (jobs!=null) jobs.cancel(JOB);
            checkConnection(c,true);
            schedule(c);
        }
        return saved;
    }
    static String pairQr(Context c,String value) {
        if (value==null || !value.matches("N1BT1:[0-9A-F]{12}")) return "Ce QR code ne correspond pas à Number One.";
        String address=value.substring(6).replaceAll("(.{2})(?=.)","$1:");
        if (pair(c,address)) return "Association confirmée. Connexion à Number One sur le PC…";
        try {
            android.bluetooth.BluetoothAdapter radio=adapter(c);
            if (radio==null || !radio.isEnabled()) return "Activez le Bluetooth du téléphone, puis scannez de nouveau le QR code.";
            BluetoothDevice device=radio.getRemoteDevice(address);
            prefs(c).edit().putString("pairing",address).apply();
            if (device.getBondState()==BluetoothDevice.BOND_BONDING || device.createBond())
                return "Confirmez l’association Bluetooth si Android ou Windows le demande.";
            prefs(c).edit().remove("pairing").apply();
            return "Association indisponible. Vérifiez que le Bluetooth est activé sur le PC.";
        } catch (RuntimeException error) {
            prefs(c).edit().remove("pairing").apply();
            return "Android n’a pas pu lancer l’association Bluetooth.";
        }
    }
    static String finishPair(Context c,boolean failed) {
        String pending=prefs(c).getString("pairing","");
        if (pending.isEmpty()) return "";
        if (pair(c,pending)) return "Association confirmée. Connexion à Number One sur le PC…";
        if (failed) {
            prefs(c).edit().remove("pairing").apply();
            return "Association interrompue. Scannez de nouveau le QR code du PC.";
        }
        return "";
    }
    static boolean isPendingPair(Context c,String address) {
        return address!=null && address.equals(prefs(c).getString("pairing",""));
    }
    static void checkConnection(Context context,boolean force) {
        if (sending) return;
        Context c=context.getApplicationContext();
        String address=prefs(c).getString("bluetooth","");
        BluetoothDevice device=find(c,address);
        if (device==null) return;
        synchronized (checkLock) {
            long now=android.os.SystemClock.elapsedRealtime();
            if (checking.equals(address) || (!force && attemptedAt!=0 && now-attemptedAt<LINK_CHECK_INTERVAL)) return;
            checking=address;
            attemptedAt=now;
        }
        checks.execute(()->{
            try {
                String name=android.os.Build.MODEL.trim();
                if (name.length()>80) name=name.substring(0,80);
                JSONObject hello=new JSONObject().put("version",1).put("type","hello").put("name",name);
                synchronized (radioLock) {
                    if (sending) return;
                    transmit(device,hello.toString().getBytes(StandardCharsets.UTF_8),null,15);
                }
                verifyLink(c,address);
            } catch (Exception error) {
                if (address.equals(prefs(c).getString("bluetooth",""))) {
                    String message=error.getMessage();
                    boolean refused="Reçu du PC invalide.".equals(message);
                    prefs(c).edit().putString("linkError",refused?
                        "Le PC répond, mais Number One a refusé le reçu. Vérifiez la version Windows.":
                        "PC associé, mais la réception Number One ne répond pas. Ouvrez Liaison sur le PC.").apply();
                }
            } finally {
                synchronized (checkLock) { if (checking.equals(address)) checking=""; }
            }
        });
    }
    private static void verifyLink(Context c,String address) {
        if (address.equals(prefs(c).getString("bluetooth","")))
            prefs(c).edit().putLong("linkAt",System.currentTimeMillis()).remove("linkError").apply();
    }
    static String status(Context c) {
        try {
            String address=prefs(c).getString("bluetooth","");
            JSONArray paired=new JSONArray();
            String current="";
            for (BluetoothDevice device:devices(c)) {
                String name=device.getName();
                if (name==null || name.trim().isEmpty()) name=device.getAddress();
                paired.put(new JSONObject().put("address",device.getAddress()).put("name",name));
                if (device.getAddress().equals(address)) current=name;
            }
            return new JSONObject().put("host",current).put("devices",paired).put("address",address)
                .put("pending",pending(c).length).put("last",prefs(c).getLong("last",0))
                .put("sending",sending)
                .put("connecting",!address.isEmpty()&&checking.equals(address)).put("linkAt",prefs(c).getLong("linkAt",0))
                .put("linkError",prefs(c).getString("linkError",""))
                .put("error",prefs(c).getString("error","")).toString();
        } catch (Exception error) { return "{}"; }
    }
    private static void atomicWrite(File file,String json) throws IOException {
        AtomicFile atomic=new AtomicFile(file);
        FileOutputStream out=null;
        try {
            out=atomic.startWrite();
            out.write(json.getBytes(StandardCharsets.UTF_8));
            atomic.finishWrite(out);
        } catch (IOException error) { atomic.failWrite(out); throw error; }
    }
    static boolean enqueue(Context c,String id,String mode) {
        if (id==null || !id.matches("[a-f0-9-]{36}") || !("stock".equals(mode)||"sale".equals(mode)||"in".equals(mode)) ||
            !image(c,id).isFile()) return false;
        File dir=folder(c);
        if (!dir.isDirectory() && !dir.mkdirs()) return false;
        try {
            File file=new File(dir,id+".json");
            if (!file.exists()) {
                atomicWrite(file,new JSONObject().put("version",1).put("id",id).put("mode",mode)
                    .put("capturedAt",System.currentTimeMillis()).toString());
            }
            schedule(c);
            return true;
        } catch (Exception error) { return false; }
    }
    static void schedule(Context c) {
        if (pending(c).length==0) return;
        JobScheduler jobs=c.getSystemService(JobScheduler.class);
        if (jobs==null || jobs.getPendingJob(JOB)!=null) return;
        jobs.schedule(new JobInfo.Builder(JOB,new ComponentName(c,PcLinkJob.class))
            .setMinimumLatency(1200).setBackoffCriteria(30000,JobInfo.BACKOFF_POLICY_EXPONENTIAL).build());
    }
    static void retryNow(Context c) {
        JobScheduler jobs=c.getSystemService(JobScheduler.class);
        if (!sending && jobs!=null) jobs.cancel(JOB);
        schedule(c);
    }
    static synchronized boolean flush(Context c) {
        String address=prefs(c).getString("bluetooth","");
        BluetoothDevice device=find(c,address);
        if (device==null) return false;
        File[] batch=pending(c);
        boolean retry=false;
        sending=batch.length>0;
        try { for (File metadata:batch) {
            try {
                JSONObject packet=new JSONObject(new String(new AtomicFile(metadata).readFully(),StandardCharsets.UTF_8));
                String id=packet.getString("id");
                File photo=image(c,id);
                if (!photo.isFile() || photo.length()>5*1024*1024) throw new RejectedPhoto("Photo absente ou trop volumineuse.");
                packet.remove("ocr");
                packet.remove("jpeg");
                synchronized (radioLock) {
                    transmit(device,packet.toString().getBytes(StandardCharsets.UTF_8),photo,150);
                }
                verifyLink(c,address);
                if (!metadata.delete()) throw new IOException("File d’attente non modifiable.");
                photo.delete();
                prefs(c).edit().putLong("last",System.currentTimeMillis()).remove("error").apply();
            } catch (Exception error) {
                prefs(c).edit().putString("error","Fiche en attente · "+(error.getMessage()==null?
                    "La réception Bluetooth n’a pas confirmé l’envoi.":error.getMessage())).apply();
                retry=true;
                if (!(error instanceof RejectedPhoto)) break;
            }
        }} finally { sending=false; }
        File[] remaining=pending(c);
        return retry || (device!=null && remaining.length>0) || remaining.length>batch.length;
    }
    private static final class RejectedPhoto extends IOException {
        RejectedPhoto(String message) { super(message); }
    }
    private static void transmit(BluetoothDevice device,byte[] contents,File photo,int maxSeconds) throws IOException {
        long length=contents.length+(photo==null?0:6+photo.length());
        if (length>8*1024*1024 || (photo!=null&&contents.length>4096)) throw new RejectedPhoto("Fiche trop volumineuse.");
        try (BluetoothSocket socket=device.createRfcommSocketToServiceRecord(SERVICE)) {
            java.util.concurrent.ScheduledExecutorService timeout=Executors.newSingleThreadScheduledExecutor();
            timeout.schedule(()->{try {socket.close();} catch (IOException ignored) {}},maxSeconds,TimeUnit.SECONDS);
            try {
                socket.connect();
                DataOutputStream out=new DataOutputStream(socket.getOutputStream());
                out.writeInt((int)length);
                if (photo!=null) { out.writeBytes("N1P2"); out.writeShort(contents.length); }
                out.write(contents);
                if (photo!=null) try (DataInputStream input=new DataInputStream(new java.io.FileInputStream(photo))) {
                    byte[] buffer=new byte[8192];
                    int count;
                    while ((count=input.read(buffer))!=-1) out.write(buffer,0,count);
                }
                out.flush();
                int ack=socket.getInputStream().read();
                if (ack==0) throw new RejectedPhoto("Le PC a refusé la fiche. Consultez Liaison sur Windows.");
                if (ack!=1) throw new IOException("Le PC n’a pas confirmé l’enregistrement de la photo.");
            } finally { timeout.shutdownNow(); }
        }
    }
}
