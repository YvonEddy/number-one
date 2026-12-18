package mg.numberone.inventaire;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

public final class CameraProvider extends ContentProvider {
    public boolean onCreate() { return true; }

    private boolean backup(Uri uri) {
        return (getContext().getPackageName() + ".backup").equals(uri.getAuthority());
    }

    private File file(Uri uri) {
        String id = uri.getLastPathSegment();
        if (backup(uri)) {
            if (uri.getPathSegments().size() != 1 || id == null || !id.matches("Number-One-[0-9]{13}-[a-f0-9]{8}\\.n1backup")) {
                throw new IllegalArgumentException("Sauvegarde invalide");
            }
            return new File(new File(getContext().getCacheDir(),"number-one-backups"),id);
        }
        if (uri.getPathSegments().size() != 1 || id == null || !id.matches("[a-f0-9-]{36}")) {
            throw new IllegalArgumentException("Photo invalide");
        }
        return new File(getContext().getCacheDir(), "camera-" + id + ".jpg");
    }

    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (backup(uri) && !"r".equals(mode)) throw new FileNotFoundException("Lecture seule");
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.parseMode(mode));
    }

    public String getType(Uri uri) { return backup(uri) ? "application/octet-stream" : "image/jpeg"; }

    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        File image = file(uri);
        String[] columns = projection == null
            ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) row.add(image.getName());
            else if (OpenableColumns.SIZE.equals(column)) row.add(image.length());
            else row.add(null);
        }
        return cursor;
    }

    public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
    public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
