/* PWA Manager: Service Worker Updates, Universal Install Flow (Android/iOS/In-App/Firefox) & Dark Mode */
window.StudyPWA = (() => {
  'use strict';

  const THEME_KEY = 'estudos_enf_theme';
  const DISMISS_KEY = 'estudos_enf_install_dismissed_at';
  const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias
  let deferredPrompt = null;
  let waitingWorker = null;

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  function detectEnv() {
    if (isStandalone()) return 'standalone';
    if (deferredPrompt) return 'native';

    const ua = navigator.userAgent || '';
    const isIOS = (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) && !window.MSStream;
    const isAndroid = /Android/i.test(ua);
    const isInApp = /WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Line\/|MicroMessenger|Telegram|TikTok|wv\)/i.test(ua);

    if (isInApp) return isIOS ? 'inapp_ios' : 'inapp_android';
    if (isIOS) {
      const isOtherIOS = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
      return isOtherIOS ? 'ios_other' : 'ios_safari';
    }
    if (isAndroid) return 'android_manual';
    return 'desktop_other';
  }

  function isDismissedRecently() {
    const raw = localStorage.getItem(DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return (Date.now() - ts) < DISMISS_TTL_MS;
  }

  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    const meta = document.getElementById('meta-theme-color');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0b1414' : '#0b6b62');
    const lbl = document.getElementById('theme-label');
    if (lbl) lbl.textContent = resolved === 'dark' ? 'Usar modo claro' : 'Usar modo escuro';
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      applyTheme('dark');
    } else {
      applyTheme('light');
    }

    const btn = document.getElementById('btn-toggle-theme');
    if (btn) {
      btn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
        const next = cur === 'dark' ? 'light' : 'dark';
        localStorage.setItem(THEME_KEY, next);
        applyTheme(next);
      });
    }
  }

  const GUIDE_COPY = {
    inapp_android: {
      cardTitle: 'Abrir como aplicativo',
      cardDesc: 'Você abriu dentro de outro app (ex.: WhatsApp). Abra no Chrome para instalar.',
      btnText: 'Como instalar',
      guideTitle: 'Instalar a partir do WhatsApp / App',
      guideSub: 'Leva menos de 15 segundos no Android',
      showCopy: true,
      steps: [
        'Toque nos <strong>3 pontinhos (⋮)</strong> no canto superior direito desta tela.',
        'Escolha <strong>“Abrir no Chrome”</strong> (ou <strong>“Abrir no navegador”</strong>).',
        'No Chrome, toque em <strong>Instalar</strong> no topo do site (ou menu ⋮ → <strong>Instalar aplicativo</strong>).'
      ]
    },
    inapp_ios: {
      cardTitle: 'Adicionar à Tela de Início',
      cardDesc: 'Abra no Safari para adicionar o ícone do aplicativo no iPhone.',
      btnText: 'Como instalar',
      guideTitle: 'Instalar no iPhone (via WhatsApp)',
      guideSub: 'Precisa abrir no Safari para fixar na tela inicial',
      showCopy: true,
      steps: [
        'Toque no ícone de <strong>bússola / Abrir no Safari</strong> no canto da tela (ou copie o link abaixo e cole no Safari).',
        'No Safari, toque em <strong>Compartilhar</strong> (quadrado com seta para cima).',
        'Toque em <strong>“Adicionar à Tela de Início”</strong> e depois em <strong>Adicionar</strong>.'
      ]
    },
    ios_safari: {
      cardTitle: 'Instalar no iPhone / iPad',
      cardDesc: 'Adicione à Tela de Início em 2 toques e estude até offline.',
      btnText: 'Como instalar',
      guideTitle: 'Instalar no iPhone / iPad (Safari)',
      guideSub: 'O ícone da Lâmpada aparece igual a um aplicativo nativo',
      showCopy: false,
      steps: [
        'Toque no botão <strong>Compartilhar</strong> (quadrado com seta para cima) na barra inferior do Safari.',
        'Role a lista para baixo e toque em <strong>“Adicionar à Tela de Início”</strong>.',
        'Toque em <strong>Adicionar</strong> no canto superior direito. Pronto!'
      ]
    },
    ios_other: {
      cardTitle: 'Instalar no iPhone',
      cardDesc: 'No iPhone, abra no Safari para adicionar o atalho na tela inicial.',
      btnText: 'Como instalar',
      guideTitle: 'Instalar no iPhone (via Safari)',
      guideSub: 'A Apple libera instalação de PWA direto pelo Safari',
      showCopy: true,
      steps: [
        'Toque em <strong>Copiar link</strong> abaixo e abra o navegador <strong>Safari</strong>.',
        'Cole <strong>enfermeira.web.app</strong> e toque em <strong>Compartilhar</strong> (quadrado com seta para cima).',
        'Toque em <strong>“Adicionar à Tela de Início”</strong> e confirme em <strong>Adicionar</strong>.'
      ]
    },
    android_manual: {
      cardTitle: 'Adicionar atalho de aplicativo',
      cardDesc: 'Instale na tela inicial do celular para abrir em 1 toque e estudar offline.',
      btnText: 'Como instalar',
      guideTitle: 'Instalar no Android (Chrome / Firefox)',
      guideSub: 'Adiciona o ícone na tela inicial com suporte offline',
      showCopy: false,
      steps: [
        'Toque no menu do navegador (<strong>⋮</strong> no canto superior ou inferior).',
        'Toque em <strong>“Instalar aplicativo”</strong> ou <strong>“Adicionar à tela inicial”</strong>.',
        'Confirme em <strong>Instalar</strong>. O ícone da Lâmpada ficará junto aos seus apps!'
      ]
    }
  };

  function refreshInstallUI() {
    const card = document.getElementById('install-card');
    const cardTitle = document.getElementById('install-card-title');
    const cardDesc = document.getElementById('install-card-desc');
    const btnNow = document.getElementById('btn-install-now');
    const accBtn = document.getElementById('btn-install-account');
    const loginBtn = document.getElementById('btn-install-login');
    const loginLbl = document.getElementById('btn-install-login-lbl');

    const env = detectEnv();
    if (env === 'standalone' || env === 'desktop_other') {
      if (card) card.hidden = true;
      if (accBtn) accBtn.hidden = true;
      if (loginBtn) loginBtn.hidden = true;
      return;
    }

    const dismissed = isDismissedRecently();
    if (env === 'native') {
      if (cardTitle) cardTitle.textContent = 'Instalar aplicativo no celular';
      if (cardDesc) cardDesc.textContent = 'Adicione à tela inicial em 1 toque e estude até offline.';
      if (btnNow) btnNow.textContent = 'Instalar agora';
      if (loginLbl) loginLbl.textContent = 'Instalar aplicativo (1 toque)';
    } else {
      const g = GUIDE_COPY[env] || GUIDE_COPY.android_manual;
      if (cardTitle) cardTitle.textContent = g.cardTitle;
      if (cardDesc) cardDesc.textContent = g.cardDesc;
      if (btnNow) btnNow.textContent = g.btnText;
      if (loginLbl) loginLbl.textContent = g.cardTitle;
    }

    if (card) card.hidden = dismissed;
    if (accBtn) accBtn.hidden = false;
    if (loginBtn) loginBtn.hidden = false;
  }

  function openInstallGuide(env) {
    const g = GUIDE_COPY[env] || GUIDE_COPY.android_manual;
    const sheet = document.getElementById('ios-sheet');
    const titleEl = document.getElementById('install-guide-title');
    const subEl = document.getElementById('install-guide-sub');
    const listEl = document.getElementById('install-guide-steps');
    const copyBtn = document.getElementById('btn-copy-app-url');
    const copyMsg = document.getElementById('install-copy-msg');

    if (titleEl) titleEl.textContent = g.guideTitle;
    if (subEl) subEl.textContent = g.guideSub;
    if (listEl) listEl.innerHTML = g.steps.map((s) => `<li>${s}</li>`).join('');
    if (copyBtn) copyBtn.hidden = !g.showCopy;
    if (copyMsg) copyMsg.hidden = true;
    if (sheet) sheet.hidden = false;
  }

  async function triggerInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch (_) {}
      deferredPrompt = null;
      refreshInstallUI();
      return;
    }
    const env = detectEnv();
    if (env !== 'standalone') openInstallGuide(env);
  }

  function initInstall() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      refreshInstallUI();
    });
    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      refreshInstallUI();
    });

    const btnNow = document.getElementById('btn-install-now');
    const btnAcc = document.getElementById('btn-install-account');
    const btnLogin = document.getElementById('btn-install-login');
    const btnDismiss = document.getElementById('btn-install-dismiss');
    const iosClose = document.getElementById('ios-close');
    const iosSheet = document.getElementById('ios-sheet');
    const copyBtn = document.getElementById('btn-copy-app-url');
    const copyMsg = document.getElementById('install-copy-msg');

    if (btnNow) btnNow.addEventListener('click', triggerInstall);
    if (btnLogin) btnLogin.addEventListener('click', triggerInstall);
    if (btnAcc) btnAcc.addEventListener('click', () => {
      const accSheet = document.getElementById('account-sheet');
      if (accSheet) accSheet.hidden = true;
      triggerInstall();
    });
    if (btnDismiss) btnDismiss.addEventListener('click', () => {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
      const card = document.getElementById('install-card');
      if (card) card.hidden = true;
    });
    if (iosClose && iosSheet) {
      iosClose.addEventListener('click', () => { iosSheet.hidden = true; });
      iosSheet.addEventListener('click', (e) => { if (e.target === iosSheet) iosSheet.hidden = true; });
    }
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        const url = 'https://enfermeira.web.app';
        try {
          await navigator.clipboard.writeText(url);
          if (copyMsg) {
            copyMsg.textContent = 'Link copiado! Agora cole no Safari ou Chrome para instalar.';
            copyMsg.hidden = false;
          }
        } catch (_) {
          window.prompt('Copie o link abaixo:', url);
        }
      });
    }
    refreshInstallUI();
  }

  function initServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;

    const toast = document.getElementById('update-toast');
    const applyBtn = document.getElementById('btn-apply-update');

    function showUpdateToast(worker) {
      waitingWorker = worker;
      if (toast) toast.hidden = false;
    }

    let applyingUpdate = false;
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        if (!waitingWorker) return;
        applyingUpdate = true;
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        if (toast) toast.hidden = true;
      });
    }

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!applyingUpdate) return;
      applyingUpdate = false;
      window.location.reload();
    });

    navigator.serviceWorker.register('/sw.js').then((reg) => {
      if (reg.waiting) showUpdateToast(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateToast(nw);
          }
        });
      });
    }).catch(() => {});
  }

  function init() {
    initTheme();
    initInstall();
    initServiceWorker();
  }

  return { init, refreshInstallUI };
})();
