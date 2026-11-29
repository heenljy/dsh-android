package com.dsh.android;

/**
 * 原生启动握手对 Web 层的依赖。界面选择器另见 ui-default.js/css。
 *
 * 为什么要集中：这几个值是 **DSH 上游的约定**（DOM 属性、页面标记、事件流路径），
 * 不是我们定的。升级 dsh 内核（换 assets/runtime.tar.gz）时它们可能变，
 * 变了会同时影响启动页收起、页面就绪检测和失败归因。
 *
 * 升级时的自检清单：
 *   1. 抓一次运行中的页面 DOM，确认 BOOT_OVERLAY_ATTR 仍然出现在启动遮罩上；
 *   2. 确认首屏 HTML 里仍有 PAGE_MARKER（否则 checkPageReady 会一直判失败）；
 *   3. 确认插件事件流仍是 PLUGIN_EVENTS_PATH（只影响日志归类，不致命）。
 *
 * 对应的验证见 docs/build-apk.md 的「升级 dsh 后要复验的三处」。
 */
final class WebContract {

    /** Web 启动遮罩（HARNESS / Loading plugins…）根节点上的属性。 */
    static final String BOOT_OVERLAY_ATTR = "data-dsh-boot";

    /** 首屏 HTML 里必须出现的标记，用来判断页面是否已就绪。 */
    static final String PAGE_MARKER = "@deepseek-ai/dsh-client-modules/client.js";

    /** 插件事件流的路径片段；用来把这类失败归为可重试。 */
    static final String PLUGIN_EVENTS_PATH = "/plugins/events";

    /**
     * 判断「Web 启动遮罩是否已从 DOM 移除」的 JS。
     *
     * 返回 1 表示不存在、0 表示仍在（含异常兜底）。
     */
    static String bootOverlayGoneJs() {
        return "(function(){try{return document.querySelector('[" + BOOT_OVERLAY_ATTR
                + "]')===null?1:0}catch(e){return 0}})()";
    }

    /** Require restored host state, not merely the transient welcome shell. */
    static String clientReadyJs() {
        return "(function(){try{return !document.querySelector('[data-dsh-boot]')"
                + "&&!!window.__dshUiTweak&&typeof window.__dshUiState==='function'"
                + "&&typeof window.__dshStartupReady==='function'&&window.__dshStartupReady()"
                + "&&!!document.getElementById('root')&&document.getElementById('root').childElementCount>0?1:0}catch(e){return 0}})()";
    }

    /** 诊断用：把启动遮罩数量拼进探测表达式。 */
    static String bootOverlayCountJsFragment() {
        return "+\" boot=\"+document.querySelectorAll(\"[" + BOOT_OVERLAY_ATTR + "]\").length";
    }

    private WebContract() {
    }
}
