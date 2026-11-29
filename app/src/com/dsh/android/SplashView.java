package com.dsh.android;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.Animatable2;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;

/**
 * 启动页：鲸鱼动图 + 像素进度条 + 百分比 + 一行小字。
 *
 * 几何全部按 1080 宽的设计稿写死，运行时按 getWidth()/1080 等比缩放，
 * 这样任何分辨率下比例都一致（设计稿见 docs/splash-design.md）。
 *
 * 交互：
 *  - 连点 6 下（2 秒内）→ 回调打开诊断控制台
 *  - fail() 后显示「启动失败，N 秒后进入诊断页」，倒计时结束同样回调
 */
public class SplashView extends View {

    /** 打开控制台的请求（6 连点或失败倒计时结束）。 */
    public interface OnSecretRequest {
        void onOpenConsole();
    }

    // ---- 设计稿常量（1080×2376 @3x）----
    private static final float DESIGN_W = 1080f;
    private static final float WHALE_X = 181.4f, WHALE_Y = 526.6f, WHALE_SIZE = 801.1f;
    private static final float PCT_SIZE = 58f, PCT_RIGHT = 864f, PCT_BASELINE = 1218f;
    private static final float BAR_X = 217f, BAR_Y = 1251f, BAR_CELL_W = 24f,
            BAR_CELL_H = 47f, BAR_GAP = 3f;
    private static final int BAR_CELLS = 24;
    private static final float CAP_SIZE = 30f, CAP_CENTER = 538f, CAP_BASELINE = 1355f;

    private static final int COL_BG = 0xFF0B1220;
    private static final int COL_FILL = 0xFFFFFFFF;
    private static final int COL_TRACK = 0xFF263046;
    private static final int COL_CAPTION = 0xFFB6B6B7;
    private static final int COL_ERROR = 0xFFE5484D;

    private static final String CAP_STARTING = "正在启动内置运行环境…";
    private static final String CAP_CONNECTING = "正在连接界面…";

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Handler ui = new Handler(Looper.getMainLooper());

    private Typeface pixelFont;
    private Drawable whale;           // API 28+：AnimatedImageDrawable；以下：静态位图包一层

    private volatile int percent;
    private volatile String caption = CAP_STARTING;
    private volatile boolean failed;
    private volatile int countdown;

    private OnSecretRequest secret;

    private int taps;
    private long firstTapAt;
    private static final int TAPS_REQUIRED = 6;
    private static final long TAP_WINDOW_MS = 2000;

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (!isShown()) {
                return;
            }
            invalidate();
            ui.postDelayed(this, 40);
        }
    };

    public SplashView(Context context) {
        super(context);
        paint.setAntiAlias(false);   // 像素风：不要抗锯齿
        setBackgroundColor(COL_BG);
        loadWhale(context);
        loadFont(context);
    }

    public void setOnSecretRequest(OnSecretRequest listener) {
        this.secret = listener;
    }

    /** 解包进度 0–100（真实字节比）。 */
    public void setProgress(int value) {
        int v = Math.max(0, Math.min(100, value));
        if (v != percent) {
            percent = v;
            // 到 100% 说明解包完成、正在起进程等页面，文案跟着切换
            if (v >= 100 && !failed && CAP_STARTING.equals(caption)) {
                caption = CAP_CONNECTING;
            }
            postInvalidateOnAnimation();
        }
    }

    public void setCaption(String text) {
        if (text != null && !text.equals(caption)) {
            caption = text;
            postInvalidateOnAnimation();
        }
    }

    /** 启动失败：停在启动页，倒计时结束后自动进诊断页。 */
    public void fail() {
        if (failed) {
            return;
        }
        failed = true;
        countdown = 10;
        postInvalidateOnAnimation();
        ui.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (!failed || !isShown()) {
                    return;
                }
                countdown--;
                postInvalidateOnAnimation();
                if (countdown <= 0) {
                    fireSecret();
                } else {
                    ui.postDelayed(this, 1000);
                }
            }
        }, 1000);
    }

    private void fireSecret() {
        OnSecretRequest listener = secret;
        if (listener != null) {
            listener.onOpenConsole();
        }
    }

    // ------------------------------------------------------------ 资源加载

    private void loadWhale(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= 28) {
                Drawable d = android.graphics.ImageDecoder.decodeDrawable(
                        android.graphics.ImageDecoder.createSource(
                                context.getResources(), R.drawable.whale_splash));
                if (d instanceof Animatable2) {
                    ((Animatable2) d).registerAnimationCallback(
                            new Animatable2.AnimationCallback() {
                                @Override
                                public void onAnimationEnd(Drawable drawable) {
                                    if (isAttachedToWindow() && isShown()) ((Animatable2) drawable).start();
                                }
                            });
                }
                whale = d;
                return;
            }
        } catch (Throwable t) {
            android.util.Log.w("DSH-Splash", "animated whale unavailable: " + t);
        }
        try {
            Bitmap bmp = BitmapFactory.decodeResource(
                    context.getResources(), R.drawable.whale_splash_static);
            if (bmp != null) {
                whale = new android.graphics.drawable.BitmapDrawable(context.getResources(), bmp);
                whale.setFilterBitmap(false);
            }
        } catch (Throwable t) {
            android.util.Log.w("DSH-Splash", "static whale unavailable: " + t);
        }
    }

    private void loadFont(Context context) {
        try {
            pixelFont = Typeface.createFromAsset(context.getAssets(), "fonts/cubic11_splash.ttf");
        } catch (Throwable t) {
            android.util.Log.w("DSH-Splash", "pixel font unavailable: " + t);
        }
    }

    // ------------------------------------------------------------ 绘制

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        syncAnimation();
    }

    @Override
    protected void onDetachedFromWindow() {
        ui.removeCallbacksAndMessages(null);
        if (whale instanceof android.graphics.drawable.Animatable) ((android.graphics.drawable.Animatable) whale).stop();
        super.onDetachedFromWindow();
    }

    @Override
    protected void onVisibilityChanged(View changedView, int visibility) {
        super.onVisibilityChanged(changedView, visibility);
        syncAnimation();
    }

    private void syncAnimation() {
        // View construction can dispatch visibility before fields are initialized.
        if (ui == null) return;
        ui.removeCallbacks(ticker);
        boolean visible = isAttachedToWindow() && isShown();
        if (whale instanceof android.graphics.drawable.Animatable) {
            android.graphics.drawable.Animatable animation = (android.graphics.drawable.Animatable) whale;
            if (visible) animation.start(); else animation.stop();
        }
        if (visible) ui.post(ticker);
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float s = getWidth() / DESIGN_W;
        if (s <= 0) {
            return;
        }

        // 鲸鱼
        if (whale != null) {
            int size = Math.round(WHALE_SIZE * s);
            int left = Math.round(WHALE_X * s);
            int top = Math.round(WHALE_Y * s);
            whale.setBounds(left, top, left + size, top + size);
            whale.draw(canvas);
        }

        // 进度条
        paint.setStyle(Paint.Style.FILL);
        float cellW = BAR_CELL_W * s;
        float cellH = BAR_CELL_H * s;
        float gap = BAR_GAP * s;
        float barX = BAR_X * s;
        float barY = BAR_Y * s;
        int filled = Math.round(percent / 100f * BAR_CELLS);
        for (int i = 0; i < BAR_CELLS; i++) {
            paint.setColor(i < filled ? COL_FILL : COL_TRACK);
            float x = barX + i * (cellW + gap);
            canvas.drawRect(x, barY, x + cellW, barY + cellH, paint);
        }

        // 百分比（右端与进度条右端对齐）
        paint.setTypeface(pixelFont);
        paint.setTextSize(PCT_SIZE * s);
        paint.setColor(COL_FILL);
        String pct = percent + "%";
        paint.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText(pct, PCT_RIGHT * s, PCT_BASELINE * s, paint);

        // 小字：失败时红色并显示倒计时
        paint.setTextSize(CAP_SIZE * s);
        paint.setTextAlign(Paint.Align.LEFT);
        String text = failed
                ? ("启动失败，" + Math.max(0, countdown) + " 秒后进入诊断页")
                : caption;
        paint.setColor(failed ? COL_ERROR : COL_CAPTION);
        float textW = paint.measureText(text);
        canvas.drawText(text, CAP_CENTER * s - textW / 2f, CAP_BASELINE * s, paint);

        if (failed) {
            return;
        }
    }

    // ------------------------------------------------------------ 交互

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (event.getAction() != MotionEvent.ACTION_UP) {
            return true;
        }
        long now = SystemClock.elapsedRealtime();
        if (taps == 0 || now - firstTapAt > TAP_WINDOW_MS) {
            taps = 1;
            firstTapAt = now;
            return true;
        }
        taps++;
        if (taps >= TAPS_REQUIRED) {
            taps = 0;
            android.util.Log.i("DSH-Splash", "secret tap: open console");
            fireSecret();
        }
        return true;
    }

    /** 无障碍/测试用：当前进度。 */
    public int getPercent() {
        return percent;
    }
}
