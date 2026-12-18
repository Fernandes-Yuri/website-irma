/* PWA Manager: Service Worker Updates, Android/iOS Install Flow & Dark Mode */
window.StudyPWA = (() => {
  'use strict';

  const THEME_KEY = 'estudos_enf_theme';
  const DISMISS_KEY = 'estudos_enf_install_dismissed';
  let deferredPrompt = null;
  let waitingWorker = null;

  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const isIOS = () =>
    /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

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

  function refreshInstallUI() {
    const card = document.getElementById('install-card');
    const accBtn = document.getElementById('btn-install-account');
    const desc = document.getElementById('install-card-desc');
    if (isStandalone()) {
      if (card) card.hidden = true;
      if (accBtn) accBtn.hidden = true;
      return;
    }
    const dismissed = localStorage.getItem(DISMISS_KEY) === '1';
    if (deferredPrompt) {
      if (card && !dismissed) card.hidden = false;
      if (accBtn) accBtn.hidden = false;
      if (desc) desc.textContent = 'Adicione à tela inicial para abrir como aplicativo e estudar offline.';
    } else if (isIOS()) {
      if (card && !dismissed) card.hidden = false;
      if (accBtn) accBtn.hidden = false;
      if (desc) desc.textContent = 'No Safari, adicione à Tela de Início em 2 toques.';
    }
  }

  async function triggerInstall() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try { await deferredPrompt.userChoice; } catch (_) {}
      deferredPrompt = null;
      refreshInstallUI();
    } else if (isIOS()) {
      const sheet = document.getElementById('ios-sheet');
      if (sheet) sheet.hidden = false;
    }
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
    const btnDismiss = document.getElementById('btn-install-dismiss');
    const iosClose = document.getElementById('ios-close');
    const iosSheet = document.getElementById('ios-sheet');

    if (btnNow) btnNow.addEventListener('click', triggerInstall);
    if (btnAcc) btnAcc.addEventListener('click', () => {
      const accSheet = document.getElementById('account-sheet');
      if (accSheet) accSheet.hidden = true;
      triggerInstall();
    });
    if (btnDismiss) btnDismiss.addEventListener('click', () => {
      localStorage.setItem(DISMISS_KEY, '1');
      const card = document.getElementById('install-card');
      if (card) card.hidden = true;
    });
    if (iosClose && iosSheet) {
      iosClose.addEventListener('click', () => { iosSheet.hidden = true; });
      iosSheet.addEventListener('click', (e) => { if (e.target === iosSheet) iosSheet.hidden = true; });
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
      // First install and updates from other tabs must not interrupt a login or quiz.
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
