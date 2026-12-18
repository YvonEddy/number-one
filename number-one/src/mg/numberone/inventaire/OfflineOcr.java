package mg.numberone.inventaire;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.util.AtomicFile;
import com.googlecode.tesseract.android.ResultIterator;
import com.googlecode.tesseract.android.TessBaseAPI;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.MessageDigest;

final class OfflineOcr {
    private static final int WORD = TessBaseAPI.PageIteratorLevel.RIL_WORD;
    private static final int MAX_WORDS = 2000;

    private OfflineOcr() {}

    static JSONObject read(Context context, File photo, double[] crop, boolean sale) throws Exception {
        File modelPath = model(context);
        Bitmap bitmap = BitmapFactory.decodeFile(photo.getPath());
        if (bitmap == null) throw new IOException("PHOTO");
        Bitmap page = null;
        try {
            page = cropAndScale(bitmap,crop);
            TessBaseAPI reader = new TessBaseAPI();
            try {
                if (!reader.init(modelPath.getAbsolutePath(),"fra",TessBaseAPI.OEM_LSTM_ONLY)) throw new IOException("MODELE");
                reader.setVariable("preserve_interword_spaces","1");
                JSONArray passes = new JSONArray();
                JSONObject printed = readWords(reader,page,6);
                passes.put(printed);
                if (sale || printed.getJSONArray("words").length()<35) passes.put(readWords(reader,page,11));
                JSONObject result = new JSONObject().put("passes",passes);
                if (sale) {
                    Bitmap ink = blueInk(page);
                    try {
                        reader.setVariable(TessBaseAPI.VAR_CHAR_WHITELIST,"xX0123456789");
                        result.put("ink",readWords(reader,ink,11).getJSONArray("words"));
                    } finally {
                        ink.recycle();
                    }
                    result.put("fingerprint",fingerprint(photo));
                }
                return result;
            } finally {
                reader.recycle();
            }
        } finally {
            if (page != null && page != bitmap) page.recycle();
            bitmap.recycle();
        }
    }

    private static File model(Context context) throws IOException {
        File base = new File(context.getNoBackupFilesDir(),"ocr-tesseract-4.9");
        File data = new File(base,"tessdata");
        if (!data.isDirectory() && !data.mkdirs()) throw new IOException("MODELE");
        AtomicFile model = new AtomicFile(new File(data,"fra.traineddata"));
        if (model.getBaseFile().length()>0) return base;
        FileOutputStream output = null;
        try (InputStream input = context.getAssets().open("ocr-fra.traineddata")) {
            output=model.startWrite();
            byte[] buffer=new byte[32768];
            int read;
            while ((read=input.read(buffer))!=-1) output.write(buffer,0,read);
            model.finishWrite(output);
        } catch (IOException error) {
            model.failWrite(output);
            throw new IOException("MODELE",error);
        }
        return base;
    }

    private static Bitmap cropAndScale(Bitmap bitmap,double[] crop) throws IOException {
        for (double value : crop) if (!Double.isFinite(value) || value<0 || value>1) throw new IOException("CADRAGE");
        if (crop[2]-crop[0]<.08 || crop[3]-crop[1]<.08) throw new IOException("CADRAGE");
        int w=bitmap.getWidth(), h=bitmap.getHeight();
        int x=(int)Math.round(w*crop[0]), y=(int)Math.round(h*crop[1]);
        int width=(int)Math.round(w*crop[2])-x, height=(int)Math.round(h*crop[3])-y;
        if (width<5 || height<5) throw new IOException("CADRAGE");
        Bitmap trimmed=Bitmap.createBitmap(bitmap,x,y,width,height);
        double scale=Math.min(1.65,2300.0/Math.max(width,height));
        Bitmap page=Bitmap.createScaledBitmap(trimmed,Math.round((float)(width*scale)),Math.round((float)(height*scale)),true);
        if (trimmed!=bitmap && trimmed!=page) trimmed.recycle();
        return page;
    }

    private static JSONObject readWords(TessBaseAPI reader,Bitmap page,int segmentation) throws Exception {
        reader.setPageSegMode(segmentation);
        reader.setImage(page);
        JSONArray words=new JSONArray();
        String text=reader.getUTF8Text();
        if (text!=null && !text.trim().isEmpty()) {
            ResultIterator iterator=reader.getResultIterator();
            if (iterator!=null) {
                try {
                    iterator.begin();
                    do {
                        String word=iterator.getUTF8Text(WORD);
                        Rect box=iterator.getBoundingRect(WORD);
                        float confidence=iterator.confidence(WORD);
                        if (word!=null && box!=null && !word.trim().isEmpty() && word.length()<=100 &&
                            box.width()>0 && box.height()>0 && Float.isFinite(confidence) && confidence>=18) {
                            words.put(new JSONObject().put("text",word.trim()).put("x",box.left).put("y",box.top)
                                .put("w",box.width()).put("h",box.height()).put("confidence",confidence));
                        }
                    } while (words.length()<MAX_WORDS && iterator.next(WORD));
                } finally { iterator.delete(); }
            }
        }
        return new JSONObject().put("width",page.getWidth()).put("height",page.getHeight()).put("words",words);
    }

    private static Bitmap blueInk(Bitmap original) {
        int width=original.getWidth(), height=original.getHeight();
        Bitmap mask=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
        int[] row=new int[width];
        for (int y=0;y<height;y++) {
            original.getPixels(row,0,width,0,y,width,1);
            for (int x=0;x<width;x++) {
                int red=row[x] >>> 16 & 255, green=row[x] >>> 8 & 255, blue=row[x] & 255;
                int value=255-Math.max(0,Math.min(255,(blue-red-9)*9+(blue-green-7)*4));
                row[x]=0xff000000 | value<<16 | value<<8 | value;
            }
            mask.setPixels(row,0,width,0,y,width,1);
        }
        return mask;
    }

    private static String fingerprint(File image) throws Exception {
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try (FileInputStream input=new FileInputStream(image)) {
            byte[] buffer=new byte[32768];
            int read;
            while ((read=input.read(buffer))!=-1) digest.update(buffer,0,read);
        }
        StringBuilder result=new StringBuilder(64);
        for (byte b : digest.digest()) {
            result.append(Character.forDigit((b>>>4)&15,16)).append(Character.forDigit(b&15,16));
        }
        return result.toString();
    }
}
