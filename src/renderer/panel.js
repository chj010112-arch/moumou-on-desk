'use strict';

(function initControlPanel() {
  const heroAvatar = document.getElementById('hero-avatar');
  const heroStatePill = document.getElementById('hero-state-pill');
  const heroMeta = document.getElementById('hero-meta');
  const btnToggleMini = document.getElementById('btn-toggle-mini');
  const btnToggleDnd = document.getElementById('btn-toggle-dnd');
  const btnResetPos = document.getElementById('btn-reset-pos');
  const stateGrid = document.getElementById('state-grid');
  const bubbleForm = document.getElementById('bubble-form');
  const inputBubbleTitle = document.getElementById('input-bubble-title');
  const selectBubbleTone = document.getElementById('select-bubble-tone');
  const inputBubbleText = document.getElementById('input-bubble-text');
  const bubbleFeedback = document.getElementById('bubble-feedback');
  const selectRenderMode = document.getElementById('select-render-mode');
  const labelGlb = document.getElementById('label-glb');
  const btnPickGlb = document.getElementById('btn-pick-glb');
  const btnClearGlb = document.getElementById('btn-clear-glb');
  const rangeSize = document.getElementById('range-size');
  const labelSize = document.getElementById('label-size');
  const rangeOpacity = document.getElementById('range-opacity');
  const labelOpacity = document.getElementById('label-opacity');
  const selectSleep = document.getElementById('select-sleep');
  const chkTopmost = document.getElementById('chk-topmost');
  const chkSound = document.getElementById('chk-sound');
  const chkSnap = document.getElementById('chk-snap');
  const sessionCount = document.getElementById('session-count');
  const sessionList = document.getElementById('session-list');
  const btnClearSessions = document.getElementById('btn-clear-sessions');
  const runtimePathEl = document.getElementById('runtime-path');
  const apiSnippetEl = document.getElementById('api-snippet');
  const btnCopySnippet = document.getElementById('btn-copy-snippet');
  const aistoreForm = document.getElementById('aistore-form');
  const aistoreStatusPill = document.getElementById('aistore-status-pill');
  const inputSiteName = document.getElementById('input-site-name');
  const inputSiteHotkey = document.getElementById('input-site-hotkey');
  const inputSiteUrl = document.getElementById('input-site-url');
  const btnFillLocal = document.getElementById('btn-fill-local');
  const chkSiteEnabled = document.getElementById('chk-site-enabled');
  const chkSitePoll = document.getElementById('chk-site-poll');
  const btnOpenAistore = document.getElementById('btn-open-aistore');
  const btnPollAistore = document.getElementById('btn-poll-aistore');
  const btnLogoutAistore = document.getElementById('btn-logout-aistore');
  const aistoreFeedback = document.getElementById('aistore-feedback');
  const agentsSummaryPill = document.getElementById('agents-summary-pill');
  const agentsFeedback = document.getElementById('agents-feedback');
  const agentControls = {
    antigravity: {
      pill: document.getElementById('pill-agent-antigravity'),
      meta: document.getElementById('meta-agent-antigravity'),
      pathEl: document.getElementById('path-agent-antigravity'),
      btnInstall: document.getElementById('btn-install-antigravity'),
      btnUninstall: document.getElementById('btn-uninstall-antigravity'),
      btnTest: document.getElementById('btn-test-antigravity'),
    },
    codex: {
      pill: document.getElementById('pill-agent-codex'),
      meta: document.getElementById('meta-agent-codex'),
      pathEl: document.getElementById('path-agent-codex'),
      btnInstall: document.getElementById('btn-install-codex'),
      btnUninstall: document.getElementById('btn-uninstall-codex'),
      btnTest: document.getElementById('btn-test-codex'),
    },
  };

  const PREVIEW_MESSAGES = {
    idle: '',
    drafting: '竖起耳朵等你输入指令中…',
    listening: '我在认真听你说话哦～',
    thinking: '让我想一想最佳方案…',
    reading: '正在翻阅门店知识库资料…',
    searching: '举起放大镜，正在检索实时数据…',
    working: '正在奋笔疾书整理内容…',
    waiting: '有一步需要你确认一下再继续哦～',
    brief: '今日门店重点简报已准备好！',
    done: '处理完成啦，快来看看吧！',
    celebrate: '大功告成，耶！',
    error: '哎呀，刚刚执行遇到了点异常…',
    sleeping: '',
  };

  let latestPayload = null;
  let stateButtonsRendered = false;
  let aistoreDirty = false;

  function renderStateGrid(statesCatalog, activeState) {
    if (!stateButtonsRendered && statesCatalog) {
      stateButtonsRendered = true;
      stateGrid.innerHTML = '';
      const order = [
        'idle',
        'drafting',
        'listening',
        'thinking',
        'reading',
        'searching',
        'working',
        'waiting',
        'brief',
        'done',
        'celebrate',
        'error',
        'sleeping',
      ];
      order.forEach((id) => {
        const meta = statesCatalog[id];
        if (!meta) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'state-tile';
        btn.dataset.stateId = id;
        btn.innerHTML = `
          <img src="../../assets/poses/${meta.pose}" alt="${meta.label}" />
          <span class="state-tile-label">${meta.label}</span>
          <span class="state-tile-id">${id}</span>
        `;
        btn.addEventListener('click', () => {
          window.moumouPanel.previewState(id, PREVIEW_MESSAGES[id] || '');
        });
        stateGrid.appendChild(btn);
      });
    }

    stateGrid.querySelectorAll('.state-tile').forEach((tile) => {
      tile.classList.toggle('active', tile.dataset.stateId === activeState);
    });
  }

  function renderSessions(sessions) {
    sessionCount.textContent = String(sessions.length);
    if (!sessions.length) {
      sessionList.innerHTML =
        '<div class="empty-state">暂无外部系统或 AI 工具上报会话，点击上方状态卡片或调用本地 HTTP 接口即可联动。</div>';
      return;
    }
    sessionList.innerHTML = '';
    sessions.forEach((s) => {
      const row = document.createElement('div');
      row.className = 'session-item';
      const timeStr = new Date(s.updatedAt).toLocaleTimeString('zh-CN', { hour12: false });
      row.innerHTML = `
        <div class="session-main">
          <div class="session-title">${escapeHtml(s.title || s.sessionId)} <span class="pill">${escapeHtml(s.state)}</span></div>
          <div class="session-meta">来源：${escapeHtml(s.source)}${s.toolName ? ` · 工具：${escapeHtml(s.toolName)}` : ''} · 更新于 ${timeStr}</div>
        </div>
      `;
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-ghost btn-sm';
      rmBtn.textContent = '移除';
      rmBtn.addEventListener('click', () => window.moumouPanel.removeSession(s.key));
      row.appendChild(rmBtn);
      sessionList.appendChild(row);
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  }

  function renderAgentIntegrations(integrations) {
    if (!integrations) return;
    let enabledCount = 0;

    ['antigravity', 'codex'].forEach((id) => {
      const info = integrations[id];
      const ui = agentControls[id];
      if (!info || !ui) return;

      if (info.enabled) enabledCount += 1;

      if (info.error) {
        ui.pill.textContent = '配置异常';
        ui.pill.className = 'pill pill-danger';
        ui.meta.textContent = info.error;
      } else if (info.enabled) {
        ui.pill.textContent = '已接入';
        ui.pill.className = 'pill pill-success';
        ui.meta.textContent =
          id === 'codex'
            ? `已注册 ${info.registeredEvents}/${info.totalEvents} 个事件 · [features].hooks = true`
            : '已注册对话思考 / 工具执行 / 完成状态 Hook（完整保留原有分组）';
      } else if (info.connected && id === 'codex' && info.featureState !== 'on') {
        ui.pill.textContent = '待开启开关';
        ui.pill.className = 'pill pill-warning';
        ui.meta.textContent = 'hooks.json 已写入，点击「一键接入」自动开启 config.toml 的 hooks = true';
      } else if (info.detected) {
        ui.pill.textContent = '已检测到本机 · 未接入';
        ui.pill.className = 'pill pill-warning';
        ui.meta.textContent = '点击「一键接入」即可自动配置，立即联动桌面哞哞';
      } else {
        ui.pill.textContent = '未检测到配置目录';
        ui.pill.className = 'pill pill-muted';
        ui.meta.textContent = '仍可点击「一键接入」预先生成标准 Hook 配置';
      }

      ui.pathEl.textContent =
        id === 'codex'
          ? `${info.configPath}`
          : info.configPath;
      ui.btnInstall.textContent = info.enabled ? '更新接入配置' : '一键接入';
      ui.btnUninstall.disabled = !info.connected;
    });

    if (enabledCount === 2) {
      agentsSummaryPill.textContent = 'Codex & Antigravity 均已接入';
      agentsSummaryPill.className = 'pill pill-success';
    } else if (enabledCount === 1) {
      agentsSummaryPill.textContent = '已接入 1 / 2';
      agentsSummaryPill.className = 'pill pill-brand';
    } else {
      agentsSummaryPill.textContent = '未接入';
      agentsSummaryPill.className = 'pill pill-muted';
    }
  }

  function render(payload) {
    if (!payload || !payload.snapshot) return;
    latestPayload = payload;
    const { prefs, snapshot, httpPort, runtimePath, statesCatalog } = payload;

    const animCount = Object.keys(payload.availableAnimations || {}).length;
    heroAvatar.src = `../../assets/poses/${snapshot.pose}`;
    heroStatePill.textContent = snapshot.dnd ? '免打扰休眠' : snapshot.label;
    heroStatePill.className = `pill pill-${snapshot.tone || 'brand'}`;
    heroMeta.textContent = httpPort
      ? `本地接口：http://127.0.0.1:${httpPort} · 已加载 ${animCount} 条 20fps 动图 · ${prefs.miniMode ? '贴边极简模式' : '桌面自由模式'}`
      : '本地接口未就绪';

    btnToggleMini.classList.toggle('active', Boolean(prefs.miniMode));
    btnToggleMini.textContent = prefs.miniMode ? '退出贴边' : '贴边极简';

    btnToggleDnd.classList.toggle('active', Boolean(snapshot.dnd));
    btnToggleDnd.textContent = snapshot.dnd ? '解除免打扰' : '免打扰';

    rangeSize.value = String(prefs.petSize);
    labelSize.textContent = String(prefs.petSize);
    selectRenderMode.value = prefs.renderMode || '3d-live';
    labelGlb.textContent = prefs.customGlbPath
      ? `自定义：${prefs.customGlbPath.split(/[\\/]/).pop()}`
      : '内置：moumou.glb（混元 3D V3.6 精雕 · 49k 面）';

    const opacityPct = Math.round((prefs.opacity ?? 1) * 100);
    rangeOpacity.value = String(opacityPct);
    labelOpacity.textContent = String(opacityPct);

    selectSleep.value = String(prefs.sleepTimeoutSec ?? 90);
    chkTopmost.checked = Boolean(prefs.alwaysOnTop);
    chkSound.checked = Boolean(prefs.soundEnabled);
    chkSnap.checked = Boolean(prefs.edgeSnapEnabled);

    // 关联站点配置回填：有未保存草稿时绝不被后台状态推送覆盖
    const siteCfg = prefs.aistore || {};
    if (!aistoreDirty) {
      inputSiteName.value = siteCfg.siteName || '门店 AI 助手';
      inputSiteHotkey.value = siteCfg.hotkey || 'Alt+M';
      inputSiteUrl.value = siteCfg.baseUrl || '';
      chkSiteEnabled.checked = Boolean(siteCfg.enabled);
      chkSitePoll.checked = siteCfg.pollUnread !== false;
    }

    const st = payload.aistoreStatus;
    if (!siteCfg.enabled || !siteCfg.baseUrl) {
      aistoreStatusPill.textContent = '未启用（独立模式）';
      aistoreStatusPill.className = 'pill pill-muted';
    } else if (st?.authenticated) {
      const who = [st.actorName, st.storeName].filter(Boolean).join(' · ') || '已登录';
      aistoreStatusPill.textContent = `${who}${st.unreadCount ? ` · 未读 ${st.unreadCount}` : ''}`;
      aistoreStatusPill.className = 'pill pill-success';
    } else if (st?.connected) {
      aistoreStatusPill.textContent = '已连通 · 待登录';
      aistoreStatusPill.className = 'pill pill-warning';
    } else {
      aistoreStatusPill.textContent = st?.lastError ? '连接异常' : '检测中…';
      aistoreStatusPill.className = 'pill pill-danger';
    }

    renderAgentIntegrations(payload.agentIntegrations);
    renderStateGrid(statesCatalog, snapshot.state);
    renderSessions(snapshot.sessions || []);

    if (runtimePath) runtimePathEl.textContent = runtimePath;
    const port = httpPort || 24560;
    apiSnippetEl.textContent =
      `# 1) 上报状态（支持门店 AI 后端 / 任意脚本 / AI 工具）\n` +
      `curl -X POST http://127.0.0.1:${port}/state -H "Content-Type: application/json" ^\n` +
      `  -d "{\\"source\\":\\"aistore\\",\\"sessionId\\":\\"main\\",\\"state\\":\\"searching\\",\\"title\\":\\"门店助手\\",\\"message\\":\\"正在查询今日复购提醒…\\"}"\n\n` +
      `# 2) 推送独立气泡提醒\n` +
      `node adapters/send-state.mjs --bubble --title "跟进提醒" --message "3 位客户即将断粮，建议今日联系" --tone warning`;
  }

  btnToggleMini.addEventListener('click', () => window.moumouPanel.toggleMiniMode());
  btnToggleDnd.addEventListener('click', () => {
    const currentlyDnd = Boolean(latestPayload?.snapshot?.dnd);
    window.moumouPanel.updatePrefs({ dnd: !currentlyDnd });
  });
  btnResetPos.addEventListener('click', () => window.moumouPanel.resetPosition());
  btnClearSessions.addEventListener('click', () => window.moumouPanel.clearSessions());

  bubbleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await window.moumouPanel.sendBubble({
      title: inputBubbleTitle.value.trim(),
      text: inputBubbleText.value.trim(),
      tone: selectBubbleTone.value,
      sound: 'notify',
    });
    bubbleFeedback.textContent = res.ok ? '已推送到桌面哞哞！' : '请输入提醒内容';
    setTimeout(() => {
      bubbleFeedback.textContent = '';
    }, 2200);
  });

  selectRenderMode.addEventListener('change', () => {
    window.moumouPanel.updatePrefs({ renderMode: selectRenderMode.value });
  });

  btnPickGlb.addEventListener('click', () => {
    window.moumouPanel.pickGlbModel();
  });

  btnClearGlb.addEventListener('click', () => {
    window.moumouPanel.clearGlbModel();
  });

  rangeSize.addEventListener('input', () => {
    labelSize.textContent = rangeSize.value;
    window.moumouPanel.updatePrefs({ petSize: Number(rangeSize.value) });
  });

  rangeOpacity.addEventListener('input', () => {
    labelOpacity.textContent = rangeOpacity.value;
    window.moumouPanel.updatePrefs({ opacity: Number(rangeOpacity.value) / 100 });
  });

  selectSleep.addEventListener('change', () => {
    window.moumouPanel.updatePrefs({ sleepTimeoutSec: Number(selectSleep.value) });
  });

  chkTopmost.addEventListener('change', () => {
    window.moumouPanel.updatePrefs({ alwaysOnTop: chkTopmost.checked });
  });

  chkSound.addEventListener('change', () => {
    window.moumouPanel.updatePrefs({ soundEnabled: chkSound.checked });
  });

  chkSnap.addEventListener('change', () => {
    window.moumouPanel.updatePrefs({ edgeSnapEnabled: chkSnap.checked });
  });

  btnCopySnippet.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(apiSnippetEl.textContent);
      btnCopySnippet.textContent = '已复制';
      setTimeout(() => {
        btnCopySnippet.textContent = '复制测试命令';
      }, 1500);
    } catch {
      btnCopySnippet.textContent = '复制失败';
    }
  });

  [inputSiteName, inputSiteHotkey, inputSiteUrl].forEach((el) => {
    el.addEventListener('input', () => {
      aistoreDirty = true;
      if (el === inputSiteUrl && el.value.trim()) {
        chkSiteEnabled.checked = true;
      }
    });
  });

  chkSitePoll.addEventListener('change', () => {
    aistoreDirty = true;
  });

  btnFillLocal.addEventListener('click', () => {
    aistoreDirty = true;
    inputSiteUrl.value = 'http://127.0.0.1:18581';
    chkSiteEnabled.checked = true;
    aistoreFeedback.style.color = '#2563eb';
    aistoreFeedback.textContent = '已填入本地预览地址，请点「保存并测试连通」';
  });

  aistoreForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = inputSiteUrl.value.trim();
    // 填了网址点「保存并测试连通」直接自动启用关联；留空网址则切回独立模式
    const enabled = Boolean(url);
    chkSiteEnabled.checked = enabled;
    aistoreDirty = false;
    aistoreFeedback.style.color = '#2563eb';
    aistoreFeedback.textContent = enabled ? '正在保存并测试站点连通性…' : '正在关闭关联…';
    await window.moumouPanel.updatePrefs({
      aistore: {
        enabled,
        siteName: inputSiteName.value.trim() || '门店 AI 助手',
        baseUrl: url,
        hotkey: inputSiteHotkey.value.trim() || 'Alt+M',
        pollUnread: chkSitePoll.checked,
      },
    });
    if (!enabled) {
      aistoreFeedback.style.color = '#64748b';
      aistoreFeedback.textContent = '已关闭关联，切回纯净独立桌宠模式';
      return;
    }
    const res = await window.moumouPanel.testAistore(url);
    if (!res.ok) {
      aistoreFeedback.style.color = '#dc2626';
      aistoreFeedback.textContent = `连接失败：${res.error || '无法访问该站点'}`;
    } else if (res.authenticated) {
      aistoreFeedback.style.color = '#059669';
      aistoreFeedback.textContent = '关联成功！已登录，简报提醒与悬浮窗（Alt+M）已就绪。';
    } else {
      aistoreFeedback.style.color = '#d97706';
      aistoreFeedback.textContent = '站点已连通！请点「打开悬浮工作台 / 登录」完成账号登录。';
    }
  });

  chkSiteEnabled.addEventListener('change', async () => {
    if (!chkSiteEnabled.checked) {
      aistoreDirty = false;
      await window.moumouPanel.updatePrefs({
        aistore: {
          enabled: false,
          siteName: inputSiteName.value.trim() || '门店 AI 助手',
          baseUrl: inputSiteUrl.value.trim(),
          hotkey: inputSiteHotkey.value.trim() || 'Alt+M',
          pollUnread: chkSitePoll.checked,
        },
      });
      aistoreFeedback.style.color = '#64748b';
      aistoreFeedback.textContent = '已停用关联，切回纯净独立桌宠模式';
    } else {
      aistoreDirty = true;
    }
  });

  btnOpenAistore.addEventListener('click', async () => {
    const url = inputSiteUrl.value.trim();
    if (url) {
      aistoreDirty = false;
      chkSiteEnabled.checked = true;
      await window.moumouPanel.updatePrefs({
        aistore: {
          enabled: true,
          siteName: inputSiteName.value.trim() || '门店 AI 助手',
          baseUrl: url,
          hotkey: inputSiteHotkey.value.trim() || 'Alt+M',
          pollUnread: chkSitePoll.checked,
        },
      });
    }
    const res = await window.moumouPanel.openAistore();
    if (!res.ok) {
      aistoreFeedback.textContent = res.error || '请先填写关联站点网址';
    }
  });

  btnPollAistore.addEventListener('click', async () => {
    const res = await window.moumouPanel.pollAistoreUnread();
    aistoreFeedback.textContent = res?.ok
      ? `检查完成，当前未读简报：${res.status?.unreadCount ?? 0}`
      : '请先启用并登录关联站点';
  });

  btnLogoutAistore.addEventListener('click', async () => {
    await window.moumouPanel.logoutAistore();
    aistoreFeedback.textContent = '已清除关联站点的本机登录状态';
  });

  ['antigravity', 'codex'].forEach((id) => {
    const ui = agentControls[id];
    const label = id === 'codex' ? 'Codex' : 'Antigravity';
    ui.btnInstall.addEventListener('click', async () => {
      agentsFeedback.style.color = '#2563eb';
      agentsFeedback.textContent = `正在一键写入 ${label} Hook 配置…`;
      const res = await window.moumouPanel.installAgentIntegration(id);
      if (res?.ok) {
        agentsFeedback.style.color = '#059669';
        agentsFeedback.textContent =
          id === 'codex'
            ? `Codex 接入成功！已写入 hooks.json 并开启 [features].hooks = true（若 Codex 正在运行，新开会话或执行 /hooks 即可生效）。`
            : `Antigravity 接入成功！已写入 ~/.gemini/config/hooks.json 的 moumou-on-desk 分组，下次对话立即联动。`;
      } else {
        agentsFeedback.style.color = '#dc2626';
        agentsFeedback.textContent = `${label} 接入失败：${res?.error || '未知错误'}`;
      }
    });

    ui.btnUninstall.addEventListener('click', async () => {
      const res = await window.moumouPanel.uninstallAgentIntegration(id);
      if (res?.ok) {
        agentsFeedback.style.color = '#64748b';
        agentsFeedback.textContent = `已断开 ${label} 联动（仅移除哞哞自身条目，未改动其他工具配置）。`;
      } else {
        agentsFeedback.style.color = '#dc2626';
        agentsFeedback.textContent = `断开 ${label} 失败：${res?.error || '未知错误'}`;
      }
    });

    ui.btnTest.addEventListener('click', async () => {
      await window.moumouPanel.testAgentIntegration(id);
      agentsFeedback.style.color = '#059669';
      agentsFeedback.textContent = `已向桌面哞哞发送一条 ${label} 测试联动动作！`;
    });
  });

  window.moumouPanel.onUpdate((payload) => render(payload));
  window.moumouPanel.getSnapshot().then((payload) => render(payload));
})();
