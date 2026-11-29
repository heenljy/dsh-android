package com.dsh.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Serves a file read-only as a content:// URI so another app can open it.
 *
 * Android 7+ refuses file:// URIs in an outgoing Intent (FileUriExposedException),
 * so handing a file to a viewer requires a provider. The authority is declared in
 * the manifest with exported="false" and grantUriPermissions="true": only URIs
 * handed out through an intent grant are readable, and only for as long as the
 * receiving app is in the foreground.
 */
public class FileBridge extends ContentProvider {

    public static final String AUTHORITY = "com.dsh.android.files";

    /** content:// URI for an absolute path. */
    public static Uri uriFor(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .path(file.getAbsolutePath())
                .build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        String path = uri.getPath();
        if (path == null) {
            throw new FileNotFoundException("no path in " + uri);
        }
        File file = new File(path);
        if (!file.isFile()) {
            throw new FileNotFoundException("not a file: " + path);
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public String getType(Uri uri) {
        String path = uri.getPath();
        if (path == null) {
            return "application/octet-stream";
        }
        String lower = path.toLowerCase(java.util.Locale.US);
        if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".log")) return "text/plain";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
        return "application/octet-stream";
    }

    /**
     * 让接收方（QQ 等）能查到文件名和大小。
     *
     * 只实现 openFile/getType 时，很多应用会先用 OpenableColumns 查询生成分享项；
     * 拿到 null 就直接判定「文件不存在」。这里回一行 DISPLAY_NAME/SIZE。
     */
    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        String path = uri == null ? null : uri.getPath();
        if (path == null) {
            return null;
        }
        File file = new File(path);
        if (!file.isFile()) {
            return null;
        }
        String[] cols = projection != null && projection.length > 0
                ? projection
                : new String[]{android.provider.OpenableColumns.DISPLAY_NAME,
                               android.provider.OpenableColumns.SIZE};
        android.database.MatrixCursor cursor = new android.database.MatrixCursor(cols);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            String col = cols[i];
            if (android.provider.OpenableColumns.DISPLAY_NAME.equals(col)) {
                row[i] = file.getName();
            } else if (android.provider.OpenableColumns.SIZE.equals(col)) {
                row[i] = file.length();
            } else if ("_data".equals(col)) {
                row[i] = file.getAbsolutePath();
            } else {
                row[i] = null;
            }
        }
        cursor.addRow(row);
        return cursor;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}
