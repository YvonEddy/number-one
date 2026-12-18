package mg.numberone.inventaire;

import android.app.Activity;
import android.content.Intent;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.Gravity;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.FrameLayout;
import android.widget.TextView;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

@SuppressWarnings("deprecation")
public final class PairingCamera extends Activity implements SurfaceHolder.Callback {
    private Camera camera;
    private long lastFrame;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout layout=new FrameLayout(this);
        SurfaceView preview=new SurfaceView(this);
        layout.addView(preview,new FrameLayout.LayoutParams(-1,-1));
        TextView instructions=new TextView(this);
        instructions.setText("Visez le QR code affiché dans Number One sur le PC.");
        instructions.setTextSize(17);
        instructions.setTextColor(0xffffffff);
        instructions.setBackgroundColor(0xdd143a2b);
        instructions.setPadding(24,24,24,24);
        layout.addView(instructions,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));
        setContentView(layout);
        preview.getHolder().addCallback(this);
    }

    @Override public void surfaceCreated(SurfaceHolder holder) {
        try {
            camera=Camera.open();
            camera.setDisplayOrientation(90);
            Camera.Parameters parameters=camera.getParameters();
            if (parameters.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                parameters.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(parameters);
            Camera.Size size=camera.getParameters().getPreviewSize();
            camera.setPreviewDisplay(holder);
            camera.setPreviewCallback((bytes,source)->scan(bytes,size.width,size.height));
            camera.startPreview();
        } catch (Exception error) {
            setResult(RESULT_FIRST_USER);
            finish();
        }
    }

    private void scan(byte[] bytes,int width,int height) {
        long now=android.os.SystemClock.elapsedRealtime();
        if (now-lastFrame<220 || isFinishing() || bytes==null) return;
        lastFrame=now;
        try {
            PlanarYUVLuminanceSource frame=new PlanarYUVLuminanceSource(bytes,width,height,0,0,width,height,false);
            String text=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(frame))).getText();
            if (!text.matches("N1BT1:[0-9A-F]{12}")) return;
            setResult(RESULT_OK,new Intent().putExtra("code",text));
            finish();
        } catch (ReaderException ignored) {}
    }

    @Override public void surfaceChanged(SurfaceHolder holder,int format,int width,int height) {}
    @Override public void surfaceDestroyed(SurfaceHolder holder) { closeCamera(); }
    @Override protected void onPause() { closeCamera(); super.onPause(); }

    private void closeCamera() {
        if (camera==null) return;
        camera.setPreviewCallback(null);
        camera.release();
        camera=null;
    }
}
