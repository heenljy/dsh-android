package com.dsh.android;

import android.webkit.JavascriptInterface;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;

/**
 * 暴露给 WebView 的文件索引：只读地列出会话工作区里「工具写出来的文件」。
 *
 * 为什么需要这一层：前端要做一个「本对话产出的文件」面板，
 * 但 DeviceServer 出于安全考虑拒绝浏览器来源（Origin）的请求，
 * 页面拿不到那些接口；而 WebView 自己可以读应用私有目录，
 * 所以用 addJavascriptInterface 直接给页面一个只读能力。
 *
 * 列出当前工作区，允许系统打开和导出副本；不修改源文件。
 */
public final class SessionFilesBridge {

    /** 目录里最多列多少个文件，防止一次塞爆页面。 */
    private static final int MAX_FILES = 400;
    /** 递归深度上限。 */
    private static final int MAX_DEPTH = 6;

    private final android.app.Activity activity;
    private final File homeDir;

    SessionFilesBridge(android.app.Activity activity) {
        this.activity = activity;
        this.homeDir = new File(activity.getFilesDir(), "home");
    }

    /**
     * Ensure the one fixed private directory used by chat-mode Sessions.
     * The Web client cannot choose a path, so this interface cannot create
     * arbitrary directories even if page code is compromised.
     */
    @JavascriptInterface
    public String ensureChatWorkspace() {
        try {
            File home = homeDir.getCanonicalFile();
            File chat = new File(home, ".dsh-chat");
            if (!chat.mkdirs() && !chat.isDirectory()) return "";
            chat = chat.getCanonicalFile();
            return inside(home, chat) && chat.isDirectory() ? chat.getAbsolutePath() : "";
        } catch (Throwable error) {
            return "";
        }
    }

    /** The caller supplies the host-reported cwd, never a guessed session folder. */
    @JavascriptInterface
    public String listWorkspace(String cwd) {
        File workspace = workspace(cwd);
        if (workspace == null) return "[]";
        List<File> found = new ArrayList<>();
        collect(workspace, workspace, found, 0, new java.util.HashSet<String>(), new int[]{0});
        return filesJson(workspace, found);
    }

    /**
     * Return metadata only for paths recorded in this Session's durable event log.
     * Relative paths are resolved against the Host-reported cwd; absolute paths
     * are accepted only when their canonical target is inside that same cwd.
     */
    @JavascriptInterface
    public String listSessionFiles(String cwd, String pathsJson) {
        File workspace = workspace(cwd);
        if (workspace == null || pathsJson == null || pathsJson.length() > 256 * 1024) return "[]";
        try {
            org.json.JSONArray paths = new org.json.JSONArray(pathsJson);
            java.util.LinkedHashMap<String, File> unique = new java.util.LinkedHashMap<>();
            int count = Math.min(paths.length(), 2000);
            for (int i = 0; i < count; i++) {
                String requested = paths.optString(i, null);
                File file = resolve(workspace, requested);
                if (file != null) unique.put(file.getCanonicalPath(), file);
            }
            return filesJson(workspace, new ArrayList<>(unique.values()));
        } catch (Throwable invalid) {
            return "[]";
        }
    }

    private String filesJson(File workspace, List<File> found) {
        Collections.sort(found, new Comparator<File>() {
            @Override
            public int compare(File a, File b) {
                return Long.compare(b.lastModified(), a.lastModified());
            }
        });
        StringBuilder sb = new StringBuilder("[");
        int written = 0;
        for (File file : found) {
            if (written >= MAX_FILES) {
                break;
            }
            if (written > 0) {
                sb.append(',');
            }
            sb.append("{\"name\":").append(json(file.getName()));
            sb.append(",\"path\":").append(json(file.getAbsolutePath()));
            sb.append(",\"size\":").append(file.length());
            sb.append(",\"mtime\":").append(file.lastModified());
            sb.append(",\"relative\":").append(json(relative(workspace, file)));
            sb.append('}');
            written++;
        }
        sb.append(']');
        return sb.toString();
    }

    /**
     * 用系统默认应用打开一个工作区里的文件。
     *
     * @return 空字符串表示成功，否则是错误说明
     */
    @JavascriptInterface
    public String openFile(String cwd, String path) {
        File file = resolve(cwd, path);
        if (file == null) {
            return "文件不存在或不在此工作区";
        }
        try {
            android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            intent.setDataAndType(FileBridge.uriFor(file), mimeOf(file.getName()));
            intent.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            return "";
        } catch (Throwable t) {
            return "没有可以打开这种文件的应用";
        }
    }

    /**
     * 复制一份到系统「下载」目录（MediaStore，不需要存储权限）。
     *
     * @return 成功时是可见路径，失败时是错误说明
     */
    @JavascriptInterface
    public String exportFile(String cwd, String path) {
        File file = resolve(cwd, path);
        if (file == null) {
            return "文件不存在或不在此工作区";
        }
        if (android.os.Build.VERSION.SDK_INT < 29) return "请使用系统打开后另存为（下载需要 Android 10 或更新版本）";
        android.content.ContentResolver resolver = activity.getContentResolver();
        android.net.Uri target = null;
        java.io.InputStream in = null;
        java.io.OutputStream out = null;
        try {
            android.content.ContentValues values = new android.content.ContentValues();
            values.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, file.getName());
            values.put(android.provider.MediaStore.Downloads.MIME_TYPE, mimeOf(file.getName()));
            values.put(android.provider.MediaStore.Downloads.RELATIVE_PATH,
                    android.os.Environment.DIRECTORY_DOWNLOADS + "/deephand");
            values.put(android.provider.MediaStore.Downloads.IS_PENDING, 1);
            target = resolver.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (target == null) {
                return "无法写入下载目录";
            }
            in = new java.io.FileInputStream(file);
            out = resolver.openOutputStream(target);
            if (out == null) throw new java.io.IOException("无法打开下载文件");
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
            }
            out.flush();
            out.close();
            out = null;
            android.content.ContentValues ready = new android.content.ContentValues();
            ready.put(android.provider.MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(target, ready, null, null);
            return "已下载到 Download/deephand/" + file.getName();
        } catch (Throwable t) {
            if (target != null) {
                try {
                    resolver.delete(target, null, null);
                } catch (Throwable ignored) {
                }
            }
            return "下载失败：" + t;
        } finally {
            try {
                if (in != null) {
                    in.close();
                }
            } catch (Throwable ignored) {
            }
            try {
                if (out != null) {
                    out.close();
                }
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 用系统分享面板把这个文件发给别的应用（微信、邮件、网盘…）。
     *
     * 走 FileBridge 的 content:// URI + 一次性读授权：不暴露 file://，
     * 也不给对方长期访问权限。文件本身不复制、不改动。
     *
     * @return 空字符串表示已打开分享面板，否则是错误说明
     */
    @JavascriptInterface
    public String shareFile(String cwd, String path) {
        File file = resolve(cwd, path);
        if (file == null) {
            return "文件不存在或不在此工作区";
        }
        try {
            android.net.Uri uri = FileBridge.uriFor(file);
            /*
             * 只给目标 Intent 加 FLAG_GRANT_READ_URI_PERMISSION 是不够的：
             * 走 createChooser 时，接收方拿到的 intent 里没有这个授权，
             * 打开文件就会报「文件不存在」。必须同时：
             *   1) 用 ClipData 带上 URI（系统按 ClipData 分配一次性读权限）
             *   2) chooser 自己也带授权
             */
            android.content.Intent send = new android.content.Intent(android.content.Intent.ACTION_SEND);
            send.setType(mimeOf(file.getName()));
            send.putExtra(android.content.Intent.EXTRA_STREAM, uri);
            send.setClipData(android.content.ClipData.newUri(
                    activity.getContentResolver(), file.getName(), uri));
            send.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            android.content.Intent chooser =
                    android.content.Intent.createChooser(send, "分享 " + file.getName());
            chooser.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
            chooser.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(chooser);
            return "";
        } catch (Throwable t) {
            return "没有可以分享的应用";
        }
    }

    private boolean inside(File base, File file) {
        return file.getPath().equals(base.getPath()) || file.getPath().startsWith(base.getPath() + File.separator);
    }

    private File workspace(String cwd) {
        if (cwd == null || !new File(cwd).isAbsolute()) return null;
        try {
            File home = homeDir.getCanonicalFile();
            File dir = new File(cwd).getCanonicalFile();
            if (!inside(home, dir) || !dir.isDirectory() || hidden(home, dir)) return null;
            return dir;
        } catch (java.io.IOException e) { return null; }
    }

    private boolean hidden(File base, File file) {
        String rel = relative(base, file);
        for (String part : rel.split("/")) if (part.startsWith(".")) return true;
        return false;
    }

    private String relative(File base, File file) {
        String rel = file.getPath().substring(base.getPath().length());
        return rel.startsWith(File.separator) ? rel.substring(1) : rel;
    }

    /** Canonical checks reject traversal, sibling-prefix matches and escaping symlinks. */
    private File resolve(String cwd, String path) {
        File dir = workspace(cwd);
        return resolve(dir, path);
    }

    private File resolve(File dir, String path) {
        if (dir == null || path == null || path.trim().length() == 0) return null;
        try {
            File requested = new File(path);
            File file = (requested.isAbsolute() ? requested : new File(dir, path)).getCanonicalFile();
            File home = homeDir.getCanonicalFile();
            if (!inside(dir, file) || hidden(home, file) || home.equals(file.getParentFile())) return null;
            return file.isFile() ? file : null;
        } catch (java.io.IOException e) { return null; }
    }

    private static String mimeOf(String name) {
        String lower = name.toLowerCase(java.util.Locale.US);
        if (lower.endsWith(".txt") || lower.endsWith(".log")) {
            return "text/plain";
        }
        if (lower.endsWith(".md")) {
            return "text/markdown";
        }
        if (lower.endsWith(".json")) {
            return "application/json";
        }
        if (lower.endsWith(".html") || lower.endsWith(".htm")) {
            return "text/html";
        }
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lower.endsWith(".pdf")) {
            return "application/pdf";
        }
        if (lower.endsWith(".csv")) {
            return "text/csv";
        }
        if (lower.endsWith(".zip")) {
            return "application/zip";
        }
        return "application/octet-stream";
    }

    /** 只要工作区根目录的绝对路径，页面用来显示位置。 */
    @JavascriptInterface
    public String root() {
        return homeDir.getAbsolutePath();
    }

    private void collect(File workspace, File dir, List<File> into, int depth,
                         java.util.Set<String> visited, int[] examined) {
        if (depth > MAX_DEPTH || examined[0] >= 20000) return;
        try {
            dir = dir.getCanonicalFile();
            if (!inside(workspace, dir) || !visited.add(dir.getPath())) return;
        } catch (java.io.IOException e) { return; }
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            if (++examined[0] > 20000) break;
            if (child.getName().startsWith(".")) continue;
            if (child.isDirectory()) collect(workspace, child, into, depth + 1, visited, examined);
            else {
                File file = resolve(workspace.getPath(), child.getPath());
                if (file != null) into.add(file);
            }
        }
    }

    /** 最小 JSON 字符串转义。 */
    private static String json(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        return sb.append('"').toString();
    }
}
