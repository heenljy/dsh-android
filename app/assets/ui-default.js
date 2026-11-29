/*
 * deephand：悬浮按钮的定位 + 文件页返回按钮。
 *
 * CSS 已经负责外观（外框、圆角、图标 mask、主题色），这里只做两件事：
 *   1. 用内联 !important 强制定位/尺寸（站点对 top/width 用了 !important，外层的赢不了）
 *   2. 文件页时插入圆形返回按钮
 *
 * 颜色：从输入框卡片取底色，按亮度算描边，文字色当图标色，
 * 结果写进 --dsh-surface / --dsh-border / --dsh-icon 给 CSS 用。
 */
(function () {
  if (window.__dshUiTweak) { window.__dshUiTweak.apply(); return 'ok' }
  var cleanup = []
  var disposed = false
  var panelContext = null
  var fileRows = []
  var filesRequest = 0

  function sat() {
    var v = getComputedStyle(document.documentElement).getPropertyValue('--dsh-sat')
    return (v || '0px').trim()
  }

  function safePx(name) {
    return Math.max(0, parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0)
  }

  function parse(c) {
    var hex = /^#([0-9a-f]{6})$/i.exec(c || '')
    if (hex) return [0, 2, 4].map(function (i) { return parseInt(hex[1].slice(i, i + 2), 16) })
    var m = /rgba?\(([^)]+)\)/.exec(c || '')
    if (!m) return null
    var p = m[1].split(',').map(function (s) { return parseFloat(s) })
    return p.length >= 3 ? p : null
  }

  function luminance(c) {
    var p = parse(c)
    if (!p) return 255
    return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
  }

  function mix(base, target, amount) {
    var a = parse(base)
    var b = parse(target)
    if (!a || !b) return base
    return 'rgb(' + [0, 1, 2].map(function (i) {
      return Math.round(a[i] + (b[i] - a[i]) * amount)
    }).join(',') + ')'
  }

  /* 把当前主题色写进 CSS 变量 */
  function publishVars() {
    var card = document.querySelector('[class*="uV2eYG_card"]')
    var cs = card ? getComputedStyle(card) : null
    var text = getComputedStyle(document.body).color || 'rgb(26,29,33)'
    var light = luminance(text) < 150   /* 文字是深色 → 浅色主题 */
    var bg = cs ? cs.backgroundColor : ''
    if (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') {
      bg = light ? '#ffffff' : '#1c1c1e'
    }
    var border = mix(bg, light ? '#000000' : '#ffffff', light ? 0.22 : 0.22)
    /* 浮动按钮单独取色：浅色用淡灰边，深色用比底色更深的边，避免亮白描边。 */
    var floatBorder = mix(bg, '#000000', light ? 0.10 : 0.35)
    var s = document.documentElement.style
    s.setProperty('--dsh-surface', bg)
    s.setProperty('--dsh-border', border)
    s.setProperty('--dsh-float-border', floatBorder)
    s.setProperty('--dsh-float-shadow', light
      ? '0 1px 2px rgba(0,0,0,0.06)'
      : '0 1px 2px rgba(0,0,0,0.28)')
    s.setProperty('--dsh-icon', text)
  }

  /*
   * 站点把 top / width / height 写成了 !important（还在 cascade layer 里），
   * CSS 打不过，只能内联 !important。两个按钮尺寸必须在这里统一，
   * 否则会出现一个 40px、一个 36px 的情况。
   */
  function pin(btn, side) {
    if (!btn) return
    var s = btn.style
    s.setProperty('position', 'fixed', 'important')
    s.setProperty('top', 'calc(' + sat() + ' + 8px)', 'important')
    s.setProperty(side, '16px', 'important')
    s.setProperty(side === 'left' ? 'right' : 'left', 'auto', 'important')
    s.setProperty('width', '40px', 'important')
    s.setProperty('height', '40px', 'important')
    s.setProperty('min-width', '40px', 'important')
    s.setProperty('min-height', '40px', 'important')
    s.setProperty('border-radius', '50%', 'important')
    s.setProperty('box-sizing', 'border-box', 'important')
    s.setProperty('z-index', '300', 'important')
    s.setProperty('display', 'inline-flex', 'important')
  }

  function hostState() {
    try { return typeof window.__dshUiState === 'function' ? window.__dshUiState() : {} } catch (e) { return {} }
  }
  function readMode() { return hostState().mode === 'work' ? 'work' : 'chat' }
  function validPanel() {
    var now = hostState()
    return panelContext && now.mode === 'work' && now.sessionId === panelContext.sessionId && now.cwd === panelContext.cwd
  }

  /*
   * 模式切换时站点要把会话从 .dsh-chat 换到工作区（或反向），
   * 这段时间 projectionValues.agentPreset 会抖几帧、DOM 也会重建。
   * 直接跟着 mode 改显隐，用户看到的就是文件夹/工作区胶囊闪几下。
   *
   * 这里给模式加一个稳定窗口：只有新值持续 MODE_SETTLE_MS 才真正生效，
   * 过渡期沿用上一次稳定值，并把相关控件临时藏起来（不显示中间态）。
   */
  var chromeMode = null
  var workSince = 0
  var showTimer = 0
  var SHOW_SETTLE_MS = 350

  /*
   * 模式相关的显隐，两个方向要区别对待（实测结论）：
   *
   *   chat → work：要「显示」文件夹/工作区胶囊。但会话这时正从 .dsh-chat 换到
   *                工作区，DOM 会先渲染一版旧数据再刷新——立刻显示就会闪。
   *                所以等状态稳定 SHOW_SETTLE_MS 再显示。
   *
   *   work → chat：要「隐藏」。隐藏没有副作用，必须立刻做；晚一帧用户就看见
   *                胶囊多赖了一会儿（上一版加 320ms 窗口就是这么闪的）。
   *
   *   mode 缺失（切换中间态）：沿用上一次的值，不动显隐。
   */
  function readChromeMode() {
    var raw = hostState().mode
    var now = Date.now()
    if (raw !== 'chat' && raw !== 'work') {
      return { mode: chromeMode || 'chat', settled: false }
    }
    if (raw === 'chat') {
      chromeMode = 'chat'
      workSince = 0
      return { mode: 'chat', settled: true }
    }
    /* raw === 'work' */
    if (chromeMode === null || chromeMode === 'work') {
      chromeMode = 'work'
      return { mode: 'work', settled: true }
    }
    if (!workSince) workSince = now
    if (now - workSince >= SHOW_SETTLE_MS) {
      chromeMode = 'work'
      workSince = 0
      return { mode: 'work', settled: true }
    }
    /* 等稳定期间不会有新的 DOM 变更，自己补一次重算，否则永远不显示 */
    if (!showTimer) {
      showTimer = setTimeout(function () {
        showTimer = 0
        schedule()
      }, SHOW_SETTLE_MS + 20)
    }
    return { mode: chromeMode, settled: false }
  }

  function applyHeader() {
    pin(document.querySelector('[data-mobile-nav="toggle"]'), 'left')
    pin(document.querySelector('[class*="pI_x6G_frame"] > button'), 'left')
    var chrome = readChromeMode()
    var showChrome = chrome.mode === 'work' && chrome.settled
    var files = document.querySelector('[data-mobile-nav="files"]')
    if (files) {
      if (showChrome) {
        pin(files, 'right')
        files.style.removeProperty('display')
      } else {
        /* 对话模式、或正处在「切到工作模式」的过渡期：先不显示 */
        files.style.setProperty('display', 'none', 'important')
      }
    }
    var workspaceRow = document.querySelector('[class*="wSkVaW_heroWorkspaceRow"]')
    var workspaceChip = workspaceRow && workspaceRow.querySelector('button')
    if (workspaceChip) {
      /*
       * 只在「工作模式且状态已稳定」时显示。
       * 过渡期隐藏是必要的：站点这时会先用旧数据渲染一版，直接显示就会闪。
       */
      if (showChrome) workspaceChip.style.removeProperty('display')
      else workspaceChip.style.setProperty('display', 'none', 'important')
    }
  }

  /*
   * 预览头部的实际底边。
   *
   * 之前把返回键写死成 top: sat + 47px，站点改过预览头高度后它就压在
   * 「打开」按钮上了。改成跟着头部的真实位置走，头部多高都不会重叠。
   */
  function previewHeaderBottom() {
    var marker = document.querySelector('[aria-label="重新读取文件"]')
    if (!marker) return 0
    var row = marker.parentElement
    var box = (row && row.getBoundingClientRect().height > 4) ? row : marker
    var rect = box.getBoundingClientRect()
    return rect.bottom > 0 ? rect.bottom : 0
  }

  function ensurePreviewBack() {
    var btn = document.getElementById('dsh-preview-back')
    if (!hostState().expanded) { if (btn) btn.remove(); return }
    if (btn) {
      var bottom = previewHeaderBottom()
      if (bottom > 0) btn.style.setProperty('top', (bottom + 10) + 'px', 'important')
      return
    }
    btn = document.createElement('button')
    btn.id = 'dsh-preview-back'
    btn.setAttribute('aria-label', '返回')
    btn.className = 'dsh-preview-back'
    btn.addEventListener('click', function () {
      var state = hostState()
      if (typeof window.__dshClosePreview === 'function') window.__dshClosePreview(state.sessionId)
      applyAll()
    })
    document.body.appendChild(btn)
    var headerBottom = previewHeaderBottom()
    if (headerBottom > 0) btn.style.setProperty('top', (headerBottom + 10) + 'px', 'important')
  }

  /*
   * 旧的文件浏览器返回键。
   *
   * 文件浏览器那套（点文件夹打开标签页）已经被砍掉，这个逻辑留着只会误伤：
   * 页面上常驻一个 0×0 的 _tabHost_，判定成立后就把工作模式的文件夹按钮
   * 隐藏了，用户看到的就是「文件夹按钮变成返回按钮」。
   * 现在返回键只由预览页自己提供（#dsh-preview-back），这里直接空转。
   */
  /*
   * 旧的「文件页返回键」逻辑已停用。
   * 它会给文件夹按钮写 display:none，把「工作模式显示文件夹」的规则顶掉，
   * 表现就是文件夹按钮变成返回按钮。预览页的返回由 #dsh-preview-back 负责。
   */
  function ensureBack() {
    var stale = document.getElementById('dsh-back')
    if (stale) stale.parentNode.removeChild(stale)
  }



  /*
   * 设置浮层：站点用自己的 !important 锁定 top，CSS 改不动（cascade layer），
   * 只能用内联 !important 把它推到状态栏下方。
   */
  function ensureSettings() {
    var panel = document.querySelector('[class*="VOzbGW_panel"]')
    if (!panel) return
    var s = panel.style
    s.setProperty('top', 'calc(12px + ' + sat() + ')', 'important')
    s.setProperty('max-height', 'calc(100% - ' + sat() + ' - 24px)', 'important')
  }

  /*
   * 站点的 cascade layer 会压过外部 CSS 的 !important。侧栏和 App 根框架
   * 因此必须使用内联安全区；变量变化时（旋转、沉浸模式、键盘）会由原生事件重算。
   */
  function applyKnownSafeInsets() {
    var top = safePx('--dsh-sat')
    var bottom = safePx('--dsh-sab')
    var kb = safePx('--dsh-kb')
    var frames = document.querySelectorAll('[class*="pI_x6G_frame"]')
    for (var i = 0; i < frames.length; i++) {
      frames[i].style.setProperty('padding-top', top + 'px', 'important')
      frames[i].style.setProperty('padding-bottom', Math.max(bottom, kb) + 'px', 'important')
      frames[i].style.setProperty('box-sizing', 'border-box', 'important')
    }
    var sidebars = document.querySelectorAll('[class*="hHd-Xa_root"]')
    for (var j = 0; j < sidebars.length; j++) {
      sidebars[j].style.setProperty('padding-top', top + 'px', 'important')
      sidebars[j].style.setProperty('padding-bottom', bottom + 'px', 'important')
      sidebars[j].style.setProperty('box-sizing', 'border-box', 'important')
    }
    var sessionless = document.querySelectorAll('[class*="wSkVaW_headerSessionless"]')
    for (var k = 0; k < sessionless.length; k++) {
      sessionless[k].style.setProperty('padding-top', top + 'px', 'important')
      sessionless[k].style.setProperty('box-sizing', 'border-box', 'important')
    }
    /*
     * 会话页顶栏必须保持「高度 0」的折叠状态。
     *
     * 站点切屏时会复用同一个 header 元素：class 从 headerSessionless 换成
     * header，但上面写过的内联 padding-top / box-sizing 不会被 class 变化清掉。
     * 结果折叠的顶栏被 padding 撑成 40px，露出背景色 —— 就是切屏后那条灰带。
     * 这里对「纯 header」显式清掉这两个内联属性。
     */
    var headers = document.querySelectorAll('[class*="wSkVaW_header"]')
    for (var h = 0; h < headers.length; h++) {
      var cls = ' ' + String(headers[h].className || '') + ' '
      if (cls.indexOf(' wSkVaW_header ') < 0) continue
      headers[h].style.removeProperty('padding-top')
      headers[h].style.removeProperty('box-sizing')
    }
  }

  /*
   * 记忆面板是独立 iframe（/memory?embed=1），里面的 .pill 按钮样式写死成深色：
   * 背景 rgba(255,255,255,0.07)、边框 rgba(255,255,255,0.18)、.solid 是白底，
   * 浅色主题下白底白字完全看不见。这里按当前主题给它补一套。
   */
  var FRAME_LIGHT = [
    '.pill{background:rgba(0,0,0,0.05)!important;color:#1a1d21!important;',
    'border-color:rgba(0,0,0,0.12)!important}',
    '.pill.solid{background:#1a1d21!important;color:#ffffff!important;',
    'border-color:#1a1d21!important}',
  ].join('')

  function ensureFrameStyles() {
    var light = luminance(getComputedStyle(document.body).color) < 150
    var frames = document.querySelectorAll('iframe')
    for (var i = 0; i < frames.length; i++) {
      var doc = null
      try {
        var url = new URL(frames[i].src, location.href)
        if (url.origin !== location.origin || url.pathname !== '/memory') continue
        doc = frames[i].contentDocument
      } catch (e) {
        continue
      }
      if (!doc || !doc.head) continue
      var st = doc.getElementById('dsh-frame-style')
      if (!st) {
        st = doc.createElement('style')
        st.id = 'dsh-frame-style'
        doc.head.appendChild(st)
      }
      var css = light ? FRAME_LIGHT : ''
      if (st.textContent !== css) st.textContent = css
    }
  }

  /* ============================================================
   * 本对话的文件面板（A11）
   *
   * 旧的文件浏览器面板整个不用了：点文件夹按钮时拦下事件，
   * 打开我们自己的列表，只列「工具写出来的文件」。
   * 路径来自当前 Session 的 workspace/changes 与成功写入事件；原生
   * SessionFilesBridge 只负责校验这些路径并读取当前文件元数据。
   * ============================================================ */
  function humanSize(bytes) {
    if (bytes < 1024) return bytes + ' B'
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
  }

  function humanTime(ms) {
    var d = Math.max(0, Date.now() - ms)
    var m = Math.floor(d / 60000)
    if (m < 1) return '刚刚'
    if (m < 60) return m + ' 分钟前'
    var h = Math.floor(m / 60)
    if (h < 24) return h + ' 小时前'
    return Math.floor(h / 24) + ' 天前'
  }

  function renderFiles(list) {
    var box = document.getElementById('dsh-files-list')
    if (!box) return
    box.textContent = ''
    fileRows = Array.isArray(list) ? list : []
    if (!fileRows.length) {
      var empty = document.createElement('div')
      empty.className = 'dsh-files-empty'
      empty.textContent = '这个对话还没有产出文件'
      box.appendChild(empty)
    }
    fileRows.forEach(function (f, index) {
      var row = document.createElement('div')
      row.className = 'dsh-file-row'
      row.dataset.index = String(index)
      var open = document.createElement('button')
      open.className = 'dsh-file'
      var name = document.createElement('span')
      name.className = 'dsh-file-name'
      name.textContent = f.name
      var meta = document.createElement('span')
      meta.className = 'dsh-file-meta'
      meta.textContent = humanSize(f.size) + ' · ' + humanTime(f.mtime)
      open.appendChild(name); open.appendChild(meta); row.appendChild(open)
      var download = document.createElement('button')
      download.className = 'dsh-file-dl'
      download.setAttribute('aria-label', '下载')
      download.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v8M4.5 7L8 10.5 11.5 7M2.5 13.5h11"/></svg>'
      row.appendChild(download); box.appendChild(row)
    })
  }
  function renderFilesMessage(message) {
    var box = document.getElementById('dsh-files-list')
    if (!box) return
    box.textContent = ''
    var note = document.createElement('div')
    note.className = 'dsh-files-empty'
    note.textContent = message
    box.appendChild(note)
  }

  async function openFilesPanel() {
    var state = hostState()
    if (state.mode !== 'work' || !state.sessionId || !state.cwd) { toast('工作区尚未就绪'); return }
    var panel = document.getElementById('dsh-files')
    if (!panel) return
    panelContext = { sessionId: state.sessionId, cwd: state.cwd }
    var context = panelContext
    var request = ++filesRequest
    panel.classList.add('dsh-open')
    renderFilesMessage('正在读取本对话的文件…')
    try {
      if (typeof window.__dshSessionFiles !== 'function') throw new Error('会话文件服务尚未就绪')
      var recorded = await window.__dshSessionFiles(context.sessionId)
      if (request !== filesRequest || context !== panelContext || !validPanel() || recorded.stale) return
      if (recorded.error) throw new Error(recorded.error)
      var paths = Array.isArray(recorded.paths) ? recorded.paths : []
      var list = JSON.parse(window.dshSessionFiles.listSessionFiles(context.cwd, JSON.stringify(paths)))
      /*
       * 会话记录可能为空（历史被压缩、文件是更早的轮次产出的），
       * 这时按记录过滤就只剩空列表——用户看到「明明有文件却打不开」。
       * 退一步直接列工作区，宁可多列几个，也不要空白。
       */
      if (!list || list.length === 0) {
        /*
         * 不能只看「记录数为 0」：会话记录里常有工作区之外的路径
         * （.dsh/memory 下的记忆文件、/storage 下的引用文件），
         * 它们会被 listSessionFiles 全部过滤掉，结果同样是空。
         * 只要过滤后为空就退回列工作区。
         */
        list = JSON.parse(window.dshSessionFiles.listWorkspace(context.cwd))
      }
      if (request !== filesRequest || context !== panelContext || !validPanel()) return
      renderFiles(list)
      if (recorded.complete === false) toast('较早的部分会话记录暂时不可用')
    } catch (e) {
      if (request === filesRequest && context === panelContext && validPanel()) {
        renderFilesMessage(e && e.message ? e.message : '读取会话文件失败')
      }
    }
  }

  function closeFilesPanel() {
    filesRequest++
    panelContext = null
    var panel = document.getElementById('dsh-files')
    if (panel) panel.classList.remove('dsh-open')
  }

  function toast(msg) {
    if (disposed) return
    var el = document.getElementById('dsh-toast')
    if (!el) {
      el = document.createElement('div')
      el.id = 'dsh-toast'
      document.body.appendChild(el)
    }
    el.textContent = msg
    el.classList.add('dsh-toast-on')
    clearTimeout(window.__dshToastTimer)
    window.__dshToastTimer = setTimeout(function () {
      el.classList.remove('dsh-toast-on')
    }, 1600)
  }

  function fileAddress(file) {
    if (!validPanel() || !file.relative) return ''
    return 'dsh-resource://file/session/' + encodeURIComponent(panelContext.sessionId) + '/' + file.relative.split('/').map(encodeURIComponent).join('/')
  }
  function bindFileActions(box) {
    if (!box || box.__dshBound) return
    box.__dshBound = true
    var timer = null, longFired = false
    cleanup.push(function () { clearTimeout(timer) })
    function fileOf(node) {
      var row = node.closest ? node.closest('.dsh-file-row') : null
      return row ? fileRows[Number(row.dataset.index)] : null
    }
    box.addEventListener('pointerdown', function (ev) {
      clearTimeout(timer); longFired = false
      if (ev.target.closest && ev.target.closest('.dsh-file-dl')) return
      var file = fileOf(ev.target), context = panelContext
      if (!file || !validPanel()) return
      timer = setTimeout(function () {
        if (disposed || context !== panelContext || !validPanel()) return
        longFired = true
        if (!navigator.clipboard) { toast('复制不可用'); return }
        navigator.clipboard.writeText(file.path).then(function () { toast('路径已复制') }, function () { toast('复制失败') })
      }, 3000)
    })
    ;['pointerup', 'pointercancel', 'pointerleave', 'pointermove'].forEach(function (name) {
      box.addEventListener(name, function () { clearTimeout(timer) })
    })
    box.addEventListener('click', function (ev) {
      var file = fileOf(ev.target)
      if (!file) return
      if (!validPanel()) { closeFilesPanel(); toast('会话已切换，请重新打开文件面板'); return }
      if (longFired) { longFired = false; return }
      var context = panelContext
      try {
        if (ev.target.closest('.dsh-file-dl')) { toast(window.dshSessionFiles.exportFile(context.cwd, file.path) || '下载失败'); return }
        var address = fileAddress(file)
        if (address && typeof window.__dshOpenPreview === 'function' && !window.__dshOpenPreview(address, context.sessionId)) {
          closeFilesPanel(); applyAll(); return
        }
        var error = window.dshSessionFiles.openFile(context.cwd, file.path)
        if (error) toast(error)
      } catch (e) { toast('文件操作失败') }
    })
  }

  function ensureFilesPanel() {
    if (document.getElementById('dsh-files')) return
    var panel = document.createElement('div')
    panel.id = 'dsh-files'
    panel.innerHTML =
      '<div class="dsh-files-mask"></div>' +
      '<div class="dsh-files-sheet">' +
      '<div class="dsh-files-head"><span>本对话的文件</span>' +
      '<button class="dsh-files-close" aria-label="关闭">×</button></div>' +
      '<div class="dsh-files-list" id="dsh-files-list"></div>' +
      '<div class="dsh-files-hint">点击打开 · 长按 3 秒复制路径</div>' +
      '</div>'
    document.body.appendChild(panel)
    panel.querySelector('.dsh-files-mask').addEventListener('click', closeFilesPanel)
    panel.querySelector('.dsh-files-close').addEventListener('click', closeFilesPanel)
    bindFileActions(panel.querySelector('.dsh-files-list'))
  }

  /* 拦下文件夹按钮：不让它打开原来的文件浏览器 */
  function onFilesClick(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-mobile-nav="files"]') : null
    if (!btn) return
    ev.preventDefault(); ev.stopPropagation()
    ensureFilesPanel(); openFilesPanel()
  }

  /*
   * 兜底：让所有「内容压到状态栏上」的浮层统统让开。
   *
   * 背景：安卓 WebView 里 env(safe-area-inset-top) 恒为 0（它只上报刘海，
   * 不上报状态栏），所以 Web 层自己的安全区逻辑拿不到值；页面又很多，
   * 逐个页面写选择器既慢又容易漏。
   *
   * 这里反过来做：找「全屏浮层 + 内部确实有内容画在状态栏带子里」的容器，
   * 给它们加 padding-top。已经让开的（padding >= sat）不会被动到。
   */
  function fixOverlaps() {
    var sat = safePx('--dsh-sat')
    var sab = safePx('--dsh-sab')
    var W = window.innerWidth
    var H = window.innerHeight
    var roots = Array.prototype.slice.call(document.querySelectorAll(
      'body > div, body > section, body > main, [role="dialog"], [data-dsh-safe-top], [data-dsh-safe-bottom]'))
    var seen = []
    for (var i = 0; i < roots.length; i++) {
      var el = roots[i]
      if (seen.indexOf(el) >= 0) continue
      seen.push(el)
      if (el.id === 'dsh-files' || el.id === 'dsh-toast' || el.id === 'dsh-back') continue
      var c = getComputedStyle(el)
      var positioned = c.position === 'fixed' || c.position === 'absolute'
      var visible = c.display !== 'none' && c.visibility !== 'hidden'
      var r = el.getBoundingClientRect()
      var large = r.width >= W * 0.85 || r.height >= H * 0.85
      var topMarked = el.hasAttribute('data-dsh-safe-top')
      var bottomMarked = el.hasAttribute('data-dsh-safe-bottom')
      var topNeeded = positioned && visible && large && r.top <= 2
        && sat > 2 && (topMarked || hasContentInBand(el, sat))
      var bottomNeeded = positioned && visible && large && r.bottom >= H - 2
        && sab > 2 && (bottomMarked || hasContentInBottomBand(el, sab))
      if (topNeeded) {
        var naturalTop = parseFloat(c.paddingTop) || 0
        if (topMarked || naturalTop < sat - 2) {
          el.style.setProperty('padding-top', sat + 'px', 'important')
          el.setAttribute('data-dsh-safe-top', '')
          el.style.setProperty('box-sizing', 'border-box', 'important')
        }
      } else if (topMarked) {
        el.style.removeProperty('padding-top')
        el.removeAttribute('data-dsh-safe-top')
      }
      if (bottomNeeded) {
        var naturalBottom = parseFloat(c.paddingBottom) || 0
        if (bottomMarked || naturalBottom < sab - 2) {
          el.style.setProperty('padding-bottom', sab + 'px', 'important')
          el.setAttribute('data-dsh-safe-bottom', '')
          el.style.setProperty('box-sizing', 'border-box', 'important')
        }
      } else if (bottomMarked) {
        el.style.removeProperty('padding-bottom')
        el.removeAttribute('data-dsh-safe-bottom')
      }
    }
  }

  function hasContentInBand(root, sat) {
    var nodes = root.querySelectorAll('*')
    for (var i = 0; i < nodes.length && i < 400; i++) {
      var el = nodes[i]
      var tag = el.tagName.toLowerCase()
      var hasText = false
      for (var k = 0; k < el.childNodes.length; k++) {
        var n = el.childNodes[k]
        if (n.nodeType === 3 && (n.nodeValue || '').trim()) {
          hasText = true
          break
        }
      }
      if (!hasText && tag !== 'svg' && tag !== 'img' && tag !== 'input') continue
      var c = getComputedStyle(el)
      if (c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0') continue
      var r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) continue
      if (r.top < sat - 2 && r.bottom > 0) return true
    }
    return false
  }

  function hasContentInBottomBand(root, sab) {
    var nodes = root.querySelectorAll('*')
    var edge = window.innerHeight - sab + 2
    for (var i = 0; i < nodes.length && i < 400; i++) {
      var el = nodes[i]
      var c = getComputedStyle(el)
      if (c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0') continue
      var r = el.getBoundingClientRect()
      if (r.width >= 2 && r.height >= 2 && r.bottom > edge) return true
    }
    return false
  }

  /*
   * 消息区整体下移，让第一条气泡从状态栏下方开始。
   *
   * 为什么不用 CSS：站点对滚动容器的 padding 也写了 !important（cascade layer），
   * 外部样式改不动，只能写内联 !important。
   * 空会话（有 hero）不加，否则会把鲸鱼和欢迎语一起往下推。
   */
  function padChatTop() {
    var sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-sat')) || 0
    var body = document.querySelector('[class*="wSkVaW_scrollBody"]')
    if (!body) return
    var hero = document.querySelector('[class*="pXSMma_stack"]')
    /*
     * 留出悬浮按钮的高度：按钮占据 sat+8 ~ sat+48，
     * 内容从按钮下方开始（sat+56），视觉上才不挤。
     */
    var want = hero ? '0px' : (sat + 56) + 'px'
    if (body.style.getPropertyValue('padding-top') !== want) {
      body.style.setProperty('padding-top', want, 'important')
      body.style.setProperty('box-sizing', 'border-box', 'important')
    }
  }

  /*
   * 输入框放大一档：输入行 28 → 40，加号 28 → 32，发送 34 → 40，
   * 圆角 28 → 30，顶部留 6px。
   * 站点把这些尺寸也锁了 !important，所以走内联。
   */
  /*
   * 按用户给的参考图校准（图宽 873px 对应 360 CSS px）：
   *   卡片 325×80、发送 33、加号 27、文字 14。
   * 之前放大过头了（92 / 40 / 32），这里收回来。
   */
  var COMPOSER_SIZE = {
    inputMinH: '32px',
    inputPadTop: '5px',
    addSize: '28px',
    sendSize: '34px',
    cardPadTop: '5px',
    cardPadBottom: '6px',
    cardRadius: '26px',
  }

  function ensureComposerSize() {
    var card = document.querySelector('[class*="uV2eYG_card"]')
    if (!card) return
    function put(el, prop, value) {
      if (el && el.style.getPropertyValue(prop) !== value) {
        el.style.setProperty(prop, value, 'important')
      }
    }
    put(card, 'padding-top', COMPOSER_SIZE.cardPadTop)
    put(card, 'padding-bottom', COMPOSER_SIZE.cardPadBottom)
    put(card, 'border-radius', COMPOSER_SIZE.cardRadius)
    var scroll = card.querySelector('[class*="uV2eYG_scroll"]')
    var grow = card.querySelector('[class*="uV2eYG_grow"]')
    var input = card.querySelector('[class*="uV2eYG_input"]')
    put(scroll, 'min-height', COMPOSER_SIZE.inputMinH)
    put(grow, 'min-height', COMPOSER_SIZE.inputMinH)
    put(input, 'min-height', COMPOSER_SIZE.inputMinH)
    put(input, 'padding-top', COMPOSER_SIZE.inputPadTop)
    var add = card.querySelector('[class*="uV2eYG_add"]')
    put(add, 'width', COMPOSER_SIZE.addSize)
    put(add, 'height', COMPOSER_SIZE.addSize)
    var send = card.querySelector('[class*="uV2eYG_primary"]')
    put(send, 'width', COMPOSER_SIZE.sendSize)
    put(send, 'height', COMPOSER_SIZE.sendSize)
  }

  /*
   * 面板页（插件 / 自动化任务等）的标题行：
   *   1. 占满宽度（标题在左、按钮在右，不再换行堆叠）
   *   2. 让开悬浮的 ☰（站点给标题留的顶部间距不够，会压在按钮上）
   * 标题的 margin-left 被站点写在 cascade layer 里，外部 !important 压不住，只能内联。
   */
  function ensurePanelHeader() {
    var heads = document.querySelectorAll('[class*="_pageHead"]')
    for (var i = 0; i < heads.length; i++) {
      var head = heads[i]
      /* [class*] 会把 _pageHeading 也选进来，padding 会叠两次 */
      if (/(^|\s)[^\s]*_pageHeading(\s|$)/.test(head.className || '')) continue
      var r = head.getBoundingClientRect()
      if (r.width < 50 || r.height < 10) continue
      head.style.setProperty('width', '100%', 'important')
      head.style.setProperty('max-width', 'none', 'important')
      head.style.setProperty('margin', '0', 'important')
      head.style.setProperty('flex-wrap', 'nowrap', 'important')
      head.style.setProperty('align-items', 'flex-start', 'important')
      head.style.setProperty('padding-top', '80px', 'important')
      var kids = head.querySelectorAll('h1,h2,h3,[class*="_pageTitle"],[class*="_pageHeading"]')
      for (var k = 0; k < kids.length; k++) {
        kids[k].style.setProperty('margin-left', '0', 'important')
      }
    }
    /*
     * 有些面板没有 _pageHead 包裹（例如「自动化任务」），
     * 标题直接挂在 _pageHeading 下，需要单独给它留出顶部间距；
     * 同时统一去掉标题自身的左边距。
     */
    var headings = document.querySelectorAll('[class*="_pageHeading"]')
    for (var h = 0; h < headings.length; h++) {
      var heading = headings[h]
      if (heading.closest('[class*="_pageHead"]:not([class*="_pageHeading"])')) continue
      heading.style.setProperty('padding-top', '80px', 'important')
      var own = heading.querySelectorAll('h1,h2,h3')
      for (var j = 0; j < own.length; j++) {
        own[j].style.setProperty('margin-left', '0', 'important')
      }
    }
  }

  function applyAll() {
    if (disposed || !document.body) return
    if (panelContext && !validPanel()) closeFilesPanel()
    publishVars()
    applyKnownSafeInsets()
    applyHeader()
    ensureBack()
    ensureSettings()
    ensureFrameStyles()
    ensureFilesPanel()
    ensurePanelHeader()
    padChatTop()
    ensureComposerSize()
    ensurePreviewBack()
    fixOverlaps()
  }

  var frame = null
  function schedule() {
    if (!disposed && frame === null) frame = requestAnimationFrame(function () { frame = null; applyAll() })
  }
  var observer = new MutationObserver(schedule)
  observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
  document.addEventListener('click', onFilesClick, true)
  window.addEventListener('dsh-state-changed', schedule)
  window.addEventListener('dsh-safe-area-changed', schedule)
  function dispose() {
    disposed = true
    closeFilesPanel()
    observer.disconnect(); clearTimeout(window.__dshToastTimer)
    cleanup.forEach(function (fn) { fn() })
    ;['dsh-files', 'dsh-preview-back', 'dsh-toast'].forEach(function (id) {
      var node = document.getElementById(id); if (node) node.remove()
    })
    if (frame !== null) cancelAnimationFrame(frame)
    document.removeEventListener('click', onFilesClick, true)
    window.removeEventListener('dsh-state-changed', schedule)
    window.removeEventListener('dsh-safe-area-changed', schedule)
    window.removeEventListener('pagehide', onPageHide)
    delete window.__dshUiTweak
  }
  function onPageHide(event) { if (!event.persisted) dispose() }
  window.addEventListener('pagehide', onPageHide)
  function handleBack() {
    if (disposed) return false
    function visible(el) {
      if (!el || !el.isConnected) return false
      var style = getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden'
        && style.opacity !== '0' && el.getClientRects().length > 0
    }
    var settings = document.querySelector('[data-shortcut-modal="settings"]')
    if (visible(settings)) {
      // A nested confirmation must retain ownership; never close its parent.
      var dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
      for (var i = 0; i < dialogs.length; i++) {
        if (dialogs[i] !== settings && visible(dialogs[i])) return true
      }
      var close = settings.querySelector('button.VOzbGW_close')
      if (visible(close) && !close.disabled) close.click()
      return true
    }
    var panel = document.getElementById('dsh-files')
    if (panel && panel.classList.contains('dsh-open')) { closeFilesPanel(); return true }
    var backdrop = document.querySelector('[data-mobile-nav="backdrop"]')
    if (visible(backdrop)) {
      // Reuse mobile's capture-phase handler, including its gesture guards.
      if (getComputedStyle(backdrop).pointerEvents !== 'none') backdrop.click()
      return true
    }
    var current = hostState()
    if (current.expanded && typeof window.__dshClosePreview === 'function') {
      window.__dshClosePreview(current.sessionId)
      schedule()
      return true
    }
    return false
  }
  window.__dshUiTweak = { apply: applyAll, dispose: dispose, handleBack: handleBack }
  applyAll()
  return 'ok'
})()
