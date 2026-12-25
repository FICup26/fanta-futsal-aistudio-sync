import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile, sendPasswordResetEmail
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { initializeFirestore } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let auth = null;
let db = null;
let authRefreshPromise = null;
let bootSettled = false;
let bootSignedInFallbackTimer = null;

function finishAppBoot() {
  if (bootSettled) return;
  bootSettled = true;
  if (bootSignedInFallbackTimer) {
    window.clearTimeout(bootSignedInFallbackTimer);
    bootSignedInFallbackTimer = null;
  }
  if (window.__ficupBootFailsafe) {
    window.clearTimeout(window.__ficupBootFailsafe);
    window.__ficupBootFailsafe = null;
  }
  document.documentElement.dataset.appBooting = 'false';
}

window.addEventListener('futsal-boot-ready', () => {
  finishAppBoot();
});

const byId = id => document.getElementById(id);
const targetElement = event => (event?.target instanceof Element ? event.target : event?.target?.parentElement || null);
const authStatus = byId('authStatus');
const authError = byId('authError');
const resetFeedback = byId('resetFeedback');
const authIntentBanner = byId('authIntentBanner');
const authModeTabs = byId('authModeTabs');
const loginForm = byId('loginForm');
const registerForm = byId('registerForm');
const resetPasswordForm = byId('resetPasswordForm');
const forgotPasswordBtn = byId('forgotPasswordBtn');
const backToLoginBtn = byId('backToLoginBtn');
const logoutButton = byId('logoutButton');
let activeAuthMode = 'login';

const NEUTRAL_RESET_MESSAGE = 'Se l’indirizzo è associato a un account, riceverai un’email con le istruzioni per reimpostare la password.';

function showResetFeedback(message) {
  if (!resetFeedback) return;
  resetFeedback.textContent = message || '';
  resetFeedback.hidden = !message;
}

function setAuthMode(mode) {
  activeAuthMode = mode === 'register' ? 'register' : mode === 'reset' ? 'reset' : 'login';
  if (authModeTabs) {
    authModeTabs.hidden = document.body.dataset.authenticated === 'true' || activeAuthMode === 'reset';
    authModeTabs.querySelectorAll('[data-auth-mode]').forEach(btn => {
      const selected = btn.dataset.authMode === activeAuthMode;
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }
  const signedIn = document.body.dataset.authenticated === 'true';
  if (signedIn) {
    if (loginForm) loginForm.hidden = true;
    if (registerForm) registerForm.hidden = true;
    if (resetPasswordForm) resetPasswordForm.hidden = true;
  } else {
    if (loginForm) loginForm.hidden = activeAuthMode !== 'login';
    if (registerForm) registerForm.hidden = activeAuthMode !== 'register';
    if (resetPasswordForm) resetPasswordForm.hidden = activeAuthMode !== 'reset';
  }
  showAuthError('');
  if (activeAuthMode !== 'reset') showResetFeedback('');
}

if (authModeTabs) {
  authModeTabs.addEventListener('click', event => {
    const btn = targetElement(event)?.closest('[data-auth-mode]');
    if (!btn) return;
    setAuthMode(btn.dataset.authMode);
  });
}

if (forgotPasswordBtn) {
  forgotPasswordBtn.addEventListener('click', () => {
    const typedEmail = loginForm?.elements?.email?.value?.trim() || '';
    setAuthMode('reset');
    if (resetPasswordForm?.elements?.email) {
      if (typedEmail) resetPasswordForm.elements.email.value = typedEmail;
      resetPasswordForm.elements.email.focus();
    }
  });
}

if (backToLoginBtn) {
  backToLoginBtn.addEventListener('click', () => {
    setAuthMode('login');
    loginForm?.elements?.email?.focus();
  });
}

document.addEventListener('click', event => {
  const switchBtn = targetElement(event)?.closest('[data-auth-switch]');
  if (!switchBtn) return;
  event.preventDefault();
  const nextMode = switchBtn.dataset.authSwitch === 'register' ? 'register' : 'login';
  setAuthMode(nextMode);
  if (nextMode === 'register') registerForm?.elements?.displayName?.focus();
  else loginForm?.elements?.email?.focus();
});

function showAuthError(message) {
  authError.textContent = message;
  authError.hidden = !message;
}

function firebaseMessage(error) {
  const code = error?.code || '';
  const messages = {
    'auth/email-already-in-use': 'Questa email è già registrata.',
    'auth/invalid-email': 'Inserisci un indirizzo email valido.',
    'auth/weak-password': 'La password deve contenere almeno 6 caratteri.',
    'auth/invalid-credential': 'Email o password non corrette.',
    'auth/user-not-found': 'Account non trovato.',
    'auth/wrong-password': 'Email o password non corrette.',
    'auth/too-many-requests': 'Troppi tentativi. Riprova più tardi.',
    'auth/network-request-failed': 'Connessione non disponibile: verifica la rete e riprova.',
    'permission-denied': 'Accesso ai dati negato dalle regole Firestore del progetto.',
    'unavailable': 'Firebase non è raggiungibile. Verifica la connessione e riprova.'
  };
  return messages[code] || 'Operazione non riuscita. Verifica configurazione e connessione Firebase, poi riprova.';
}

function dispatchAuthState(user) {
  window.dispatchEvent(new CustomEvent('futsal-auth-state', {detail: user ? {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || '',
    db
  } : {uid: null, email: '', displayName: '', db: null}}));
}

function refreshAuthToken() {
  const user = auth?.currentUser;
  if (!user || authRefreshPromise) return authRefreshPromise;
  authRefreshPromise = (async () => {
    try {
      await user.getIdToken(true);
      if (auth?.currentUser === user) dispatchAuthState(user);
    } catch (error) {
      showAuthError(firebaseMessage(error));
    } finally {
      authRefreshPromise = null;
    }
  })();
  return authRefreshPromise;
}
window.__ficupRefreshAdminAuth = () => refreshAuthToken();

if (resetPasswordForm) {
  resetPasswordForm.addEventListener('submit', async event => {
    event.preventDefault();
    showAuthError('');
    showResetFeedback('');
    if (!auth) {
      showAuthError('Servizio di autenticazione non disponibile.');
      return;
    }
    const emailInput = resetPasswordForm.elements.email;
    const email = String(emailInput?.value || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAuthError('Inserisci un indirizzo email valido.');
      return;
    }
    const submit = resetPasswordForm.querySelector('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      await sendPasswordResetEmail(auth, email);
      showResetFeedback(NEUTRAL_RESET_MESSAGE);
    } catch (error) {
      const code = error?.code || '';
      if (code === 'auth/user-not-found') {
        showResetFeedback(NEUTRAL_RESET_MESSAGE);
      } else {
        showAuthError(firebaseMessage(error));
      }
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  showAuthError('');
  showResetFeedback('');
  if (!auth) {
    showAuthError('Servizio di autenticazione non disponibile.');
    return;
  }
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await signInWithEmailAndPassword(auth, loginForm.elements.email.value.trim(), loginForm.elements.password.value);
    loginForm.reset();
    if (!consumePendingIntent() && document.body.dataset.activeView === 'account') {
      setActiveView('home');
    }
  } catch (error) {
    showAuthError(firebaseMessage(error));
  } finally {
    submit.disabled = false;
  }
});

registerForm.addEventListener('submit', async event => {
  event.preventDefault();
  showAuthError('');
  showResetFeedback('');
  if (!auth) {
    showAuthError('Servizio di autenticazione non disponibile.');
    return;
  }
  const name = registerForm.elements.displayName.value.trim();
  if (name.length < 1 || name.length > 60) {
    showAuthError('Il nome deve contenere da 1 a 60 caratteri.');
    return;
  }
  const submit = registerForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const credential = await createUserWithEmailAndPassword(
      auth,
      registerForm.elements.email.value.trim(),
      registerForm.elements.password.value
    );
    // Il profilo resta in Firebase Auth: non è necessario creare users/{uid}.
    await updateProfile(credential.user, {displayName: name});
    window.dispatchEvent(new CustomEvent('futsal-auth-state', {detail: {
      uid: credential.user.uid,
      email: credential.user.email || '',
      displayName: credential.user.displayName || '',
      db
    }}));
    registerForm.reset();
    authStatus.textContent = `Account creato: ${name}`;
    document.body.dataset.authenticated = 'true';
    if (!consumePendingIntent() && document.body.dataset.activeView === 'account') {
      setActiveView('home');
    }
  } catch (error) {
    showAuthError(firebaseMessage(error));
  } finally {
    submit.disabled = false;
  }
});

logoutButton.addEventListener('click', async () => {
  if (!auth) return;
  try {
    try { localStorage.removeItem('futsal_has_session'); } catch (_) {}
    document.documentElement.removeAttribute('data-auth-known');
    document.documentElement.dataset.authFailed = 'true';
    document.body.dataset.authenticated = 'false';
    await signOut(auth);
    showAuthError('');
    showResetFeedback('');
  } catch (error) {
    showAuthError(firebaseMessage(error));
  }
});

const configReady = firebaseConfig.projectId === 'fanta-futsal-autonomo'
  && Object.values(firebaseConfig).every(value => typeof value === 'string' && value.trim() && !value.startsWith('INSERIRE_'));

if (!configReady) {
  document.body.removeAttribute('data-auth-resolving');
  authStatus.textContent = 'Configurazione Firebase da completare in firebase-config.js. Catalogo e interfaccia restano consultabili.';
  showAuthError('Firebase non è configurato: inserisci i parametri dell’app Web nel file firebase-config.js per attivare accesso e registrazione.');
  loginForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
  registerForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
  if (resetPasswordForm) resetPasswordForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
  logoutButton.disabled = true;
  finishAppBoot();
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = initializeFirestore(app, {experimentalForceLongPolling: true});
    window.__ficupGetIdToken = async () => {
      try {
        return auth?.currentUser ? await auth.currentUser.getIdToken() : null;
      } catch {
        return null;
      }
    };
    onAuthStateChanged(auth, user => {
      showAuthError('');
      showResetFeedback('');
      // Contratto mantenuto per game.js e catalog.js.
      window.dispatchEvent(new CustomEvent('futsal-auth-state', {detail: user ? {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        db
      } : {uid: null, email: '', displayName: '', db: null}}));

      document.body.removeAttribute('data-auth-resolving');
      if (user) {
        document.body.dataset.authenticated = 'true';
        document.documentElement.dataset.authKnown = 'true';
        document.documentElement.removeAttribute('data-auth-failed');
        try { localStorage.setItem('futsal_has_session', '1'); } catch (_) {}
        authStatus.textContent = `Accesso effettuato: ${user.displayName || user.email || user.uid}`;
        if (authModeTabs) authModeTabs.hidden = true;
        if (authIntentBanner) { authIntentBanner.hidden = true; authIntentBanner.textContent = ''; }
        loginForm.hidden = true;
        registerForm.hidden = true;
        if (resetPasswordForm) resetPasswordForm.hidden = true;
        logoutButton.hidden = false;
        if (!bootSettled && !bootSignedInFallbackTimer) {
          bootSignedInFallbackTimer = window.setTimeout(() => finishAppBoot(), 2400);
        }
      } else {
        document.body.dataset.authenticated = 'false';
        document.documentElement.removeAttribute('data-auth-known');
        document.documentElement.dataset.authFailed = 'true';
        try { localStorage.removeItem('futsal_has_session'); } catch (_) {}
        authStatus.textContent = 'Non hai ancora effettuato l’accesso.';
        setAuthMode(activeAuthMode === 'reset' ? 'reset' : activeAuthMode);
        logoutButton.hidden = true;
        finishAppBoot();
      }
    }, error => {
      document.body.removeAttribute('data-auth-resolving');
      showAuthError(firebaseMessage(error));
      finishAppBoot();
    });
  } catch (error) {
    document.body.removeAttribute('data-auth-resolving');
    authStatus.textContent = 'Impossibile inizializzare Firebase.';
    showAuthError(firebaseMessage(error));
    loginForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
    registerForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
    if (resetPasswordForm) resetPasswordForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
    logoutButton.disabled = true;
    finishAppBoot();
  }
}

// Nessun obbligo di verifica email per accedere alle funzioni Admin di lega o Super Admin.

const mobileNavToggle = byId('mobileNavToggle');
const mobileNavMenu = byId('mobileNavMenu');
const mobileNavBackdrop = byId('mobileNavBackdrop');
const mobileNavCloseBtn = byId('mobileNavCloseBtn');
const topHeader = document.querySelector('header.topbar');
const setScrollLock = locked => {
  document.documentElement.classList.toggle('nav-scroll-locked', locked);
  document.body.classList.toggle('nav-scroll-locked', locked);
};
const positionMobileNav = () => {
  if (!mobileNavMenu) return;
  const headerBottom = topHeader ? Math.round(topHeader.getBoundingClientRect().bottom) : 64;
  const topPx = Math.max(58, Math.min(headerBottom + 6, Math.round(window.innerHeight * 0.35)));
  mobileNavMenu.style.top = `${topPx}px`;
  mobileNavMenu.style.maxHeight = `calc(100dvh - ${topPx + 14}px - env(safe-area-inset-bottom))`;
};
const closeMobileNav = (restoreFocus = false) => {
  if (!mobileNavMenu || !mobileNavToggle || mobileNavMenu.hidden) return;
  mobileNavMenu.hidden = true;
  mobileNavMenu.style.top = '';
  mobileNavMenu.style.maxHeight = '';
  if (mobileNavBackdrop) mobileNavBackdrop.hidden = true;
  setScrollLock(false);
  mobileNavToggle.setAttribute('aria-expanded', 'false');
  mobileNavToggle.setAttribute('aria-label', 'Apri menu di navigazione');
  if (restoreFocus) mobileNavToggle.focus();
};
if (mobileNavToggle && mobileNavMenu) {
  const openMobileNav = () => {
    positionMobileNav();
    mobileNavMenu.hidden = false;
    mobileNavMenu.scrollTop = 0;
    if (mobileNavBackdrop) mobileNavBackdrop.hidden = false;
    setScrollLock(true);
    mobileNavToggle.setAttribute('aria-expanded', 'true');
    mobileNavToggle.setAttribute('aria-label', 'Chiudi menu di navigazione');
  };
  mobileNavToggle.addEventListener('click', event => {
    event.stopPropagation();
    if (mobileNavMenu.hidden) openMobileNav();
    else closeMobileNav(false);
  });
  if (mobileNavCloseBtn) {
    mobileNavCloseBtn.addEventListener('click', event => {
      event.stopPropagation();
      closeMobileNav(true);
    });
  }
  mobileNavMenu.addEventListener('click', event => {
    if (targetElement(event)?.closest('a,button')) closeMobileNav(false);
  });
  if (mobileNavBackdrop) {
    mobileNavBackdrop.addEventListener('click', event => {
      event.stopPropagation();
      closeMobileNav(false);
    });
    mobileNavBackdrop.addEventListener('touchmove', event => {
      event.preventDefault();
    }, {passive: false});
  }
  document.addEventListener('click', event => {
    if (!mobileNavMenu.hidden && event?.target instanceof Node && !mobileNavMenu.contains(event.target) && !mobileNavToggle.contains(event.target)) {
      closeMobileNav(false);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !mobileNavMenu.hidden) closeMobileNav(true);
  });
  const syncMobileNavLayout = () => {
    if (window.innerWidth > 860) closeMobileNav(false);
    else if (!mobileNavMenu.hidden) positionMobileNav();
  };
  window.addEventListener('resize', syncMobileNavLayout);
  window.addEventListener('orientationchange', () => {
    syncMobileNavLayout();
    window.setTimeout(syncMobileNavLayout, 120);
  });
}

// --- Dropdown gruppi desktop (3 aree) ---
const navDropdowns = [...document.querySelectorAll('.nav-dropdown')];
const closeDesktopDropdowns = (restoreTrigger = false) => {
  for (const dropdown of navDropdowns) {
    const trigger = dropdown.querySelector('[data-nav-trigger]');
    const panel = dropdown.querySelector('.nav-dropdown-panel');
    if (panel && !panel.hidden) {
      panel.hidden = true;
      if (trigger) {
        trigger.setAttribute('aria-expanded', 'false');
        if (restoreTrigger) trigger.focus();
      }
    }
  }
};
for (const dropdown of navDropdowns) {
  const trigger = dropdown.querySelector('[data-nav-trigger]');
  const panel = dropdown.querySelector('.nav-dropdown-panel');
  if (!trigger || !panel) continue;
  trigger.addEventListener('click', event => {
    event.stopPropagation();
    const willOpen = panel.hidden;
    closeDesktopDropdowns(false);
    panel.hidden = !willOpen;
    trigger.setAttribute('aria-expanded', String(willOpen));
  });
  panel.addEventListener('click', event => {
    if (targetElement(event)?.closest('a,button')) closeDesktopDropdowns(false);
  });
}
document.addEventListener('click', event => {
  if (event?.target instanceof Node && !event.target.closest?.('.nav-dropdown')) {
    closeDesktopDropdowns(false);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeDesktopDropdowns(true);
});

// --- Navigazione app a schermate distinte e 3 aree (La mia lega, Campionato reale, Fantasy) ---
const APP_VIEWS = new Set([
  'home', 'come-si-gioca', 'rosa', 'mercato', 'calendario', 'campionato-classifica',
  'classifica', 'formazione', 'lega-calendario', 'classifiche', 'punteggi',
  'catalogo', 'account', 'regole', 'admin'
]);

const VIEW_TO_AREA = {
  rosa: 'lega',
  formazione: 'lega',
  classifica: 'lega',
  'lega-calendario': 'lega',
  classifiche: 'lega',
  calendario: 'campionato',
  'campionato-classifica': 'campionato',
  mercato: 'fantasy',
  punteggi: 'fantasy',
  regole: 'fantasy',
  'come-si-gioca': 'fantasy',
  catalogo: 'fantasy'
};

const HASH_TO_VIEW = {
  '': '',
  '#top': 'home',
  '#view-home': 'home',
  '#view-come-si-gioca': 'come-si-gioca',
  '#come-si-gioca': 'come-si-gioca',
  '#view-rosa': 'rosa',
  '#fantasy-game': 'rosa',
  '#view-mercato': 'mercato',
  '#view-calendario': 'calendario',
  '#partite': 'calendario',
  '#view-campionato-classifica': 'campionato-classifica',
  '#campionato-classifica': 'campionato-classifica',
  '#view-classifica': 'classifica',
  '#classifica': 'classifica',
  '#view-formazione': 'formazione',
  '#view-lega-calendario': 'lega-calendario',
  '#view-classifiche': 'classifiche',
  '#view-punteggi': 'punteggi',
  '#view-catalogo': 'catalogo',
  '#catalogo': 'catalogo',
  '#view-account': 'account',
  '#rosa': 'account',
  '#view-regole': 'regole',
  '#regole': 'regole',
  '#view-admin': 'admin'
};

function resolveInitialView() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('invite')) return 'classifiche';
  } catch {
    // Fallback su hash.
  }
  const mapped = HASH_TO_VIEW[window.location.hash];
  if (mapped && APP_VIEWS.has(mapped)) return mapped;
  return 'home';
}

function resolvePrimaryNavKey(view) {
  if (view === 'lega-calendario' || view === 'calendario') return 'calendario';
  if (view === 'classifica' || view === 'campionato-classifica') return 'classifica';
  return view;
}

function setActiveView(view, {updateHash = true, scrollTop = true} = {}) {
  const next = APP_VIEWS.has(view) ? view : 'home';
  const activeArea = VIEW_TO_AREA[next] || '';
  const primaryKey = resolvePrimaryNavKey(next);
  document.body.dataset.activeView = next;
  document.body.dataset.activeArea = activeArea;

  document.querySelectorAll('[data-app-tab]').forEach(el => {
    const isPrimaryShell = el.classList.contains('app-bottom-tab') || el.closest('.nav-dropdowns') !== null;
    const active = el.dataset.appTab === next || (isPrimaryShell && el.dataset.appTab === primaryKey);
    el.classList.toggle('is-active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });

  document.querySelectorAll('[data-nav-trigger]').forEach(trigger => {
    const activeGroup = trigger.dataset.navTrigger === activeArea;
    trigger.classList.toggle('is-group-active', activeGroup);
  });

  if (updateHash) {
    try {
      const targetHash = `#view-${next}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState({}, '', window.location.pathname + window.location.search + targetHash);
      }
    } catch {
      // Non critico se history API non disponibile.
    }
  }

  closeMobileNav(false);
  closeDesktopDropdowns(false);
  if (scrollTop) window.scrollTo({top: 0, behavior: 'auto'});
  if (activeArea && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      const activeSubtab = document.querySelector(`.area-subnav[data-area-nav="${activeArea}"] .area-subnav-tab.is-active`);
      if (activeSubtab && typeof activeSubtab.scrollIntoView === 'function') {
        activeSubtab.scrollIntoView({behavior: 'smooth', inline: 'center', block: 'nearest'});
      }
    });
  }
  window.dispatchEvent(new CustomEvent('futsal-view-change', {detail: {view: next, area: activeArea}}));
}

const PENDING_INTENT_KEY = 'ficup_pending_intent';
const INTENT_ROUTES = {
  'create-team': {view: 'rosa', label: 'creare la tua squadra'},
  'create-league': {view: 'classifiche', label: 'creare una lega privata'},
  'join-league': {view: 'classifiche', label: 'unirti a una lega privata'},
  lineup: {view: 'formazione', label: 'schierare la formazione'}
};

function savePendingIntent(intent) {
  if (!INTENT_ROUTES[intent]) return;
  try {
    window.sessionStorage.setItem(PENDING_INTENT_KEY, intent);
  } catch {
    // Non critico se sessionStorage non è disponibile.
  }
}

function consumePendingIntent() {
  let intent = '';
  try {
    intent = window.sessionStorage.getItem(PENDING_INTENT_KEY) || '';
    if (intent) window.sessionStorage.removeItem(PENDING_INTENT_KEY);
  } catch {
    return false;
  }
  const route = INTENT_ROUTES[intent];
  if (!route) return false;
  setActiveView(route.view);
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent('futsal-focus-intent', {detail: {intent}}));
  }, 60);
  return true;
}

function handleActionIntent(intent) {
  const route = INTENT_ROUTES[intent];
  if (!route) return;
  const isLoggedIn = Boolean(auth?.currentUser || document.body.dataset.authenticated === 'true');
  if (!isLoggedIn) {
    savePendingIntent(intent);
    if (authIntentBanner) {
      authIntentBanner.textContent = `Dopo l’accesso vai subito a ${route.label}.`;
      authIntentBanner.hidden = false;
    }
    if (authStatus) {
      authStatus.textContent = 'Scegli Accedi oppure Registrati per continuare.';
    }
    setAuthMode(intent === 'create-team' ? 'register' : 'login');
    setActiveView('account');
    return;
  }
  setActiveView(route.view);
  window.setTimeout(() => {
    window.dispatchEvent(new CustomEvent('futsal-focus-intent', {detail: {intent}}));
  }, 60);
}

document.addEventListener('click', event => {
  const target = targetElement(event);
  if (!target) return;
  const authGateBtn = target.closest('[data-auth-gate-mode]');
  if (authGateBtn) {
    event.preventDefault();
    const mode = authGateBtn.dataset.authGateMode === 'register' ? 'register' : 'login';
    if (authIntentBanner) {
      authIntentBanner.hidden = true;
      authIntentBanner.textContent = '';
    }
    setAuthMode(mode);
    setActiveView('account');
    return;
  }
  const intentBtn = target.closest('[data-intent]');
  if (intentBtn) {
    event.preventDefault();
    handleActionIntent(intentBtn.dataset.intent);
    return;
  }
  const scrollTargetBtn = target.closest('[data-scroll-to]');
  if (scrollTargetBtn) {
    event.preventDefault();
    const sectionId = scrollTargetBtn.dataset.scrollTo;
    setActiveView('home', {scrollTop: false});
    window.setTimeout(() => {
      const node = sectionId ? byId(sectionId) : null;
      if (node) node.scrollIntoView({behavior: 'smooth', block: 'start'});
    }, 50);
    return;
  }
  const trigger = target.closest('[data-app-tab]');
  if (trigger) {
    event.preventDefault();
    const preset = trigger.dataset.matchesPreset;
    let targetTab = trigger.dataset.appTab;
    if (targetTab === 'calendario' && (trigger.classList.contains('app-bottom-tab') || trigger.classList.contains('area-subnav-tab'))) {
      if (document.body.dataset.hasSelectedLeague === 'true' || window.__ficupHasLeague === true) {
        targetTab = 'lega-calendario';
      }
    }
    setActiveView(targetTab);
    if (preset) {
      window.dispatchEvent(new CustomEvent('futsal-matches-preset', {detail: {preset}}));
    }
    return;
  }
  const anchor = target.closest('a[href^="#"]');
  if (!anchor) return;
  const href = anchor.getAttribute('href');
  const mapped = HASH_TO_VIEW[href];
  if (mapped) {
    event.preventDefault();
    setActiveView(mapped);
  }
});

window.addEventListener('hashchange', () => {
  const mapped = HASH_TO_VIEW[window.location.hash];
  if (mapped && mapped !== document.body.dataset.activeView) {
    setActiveView(mapped, {updateHash: false, scrollTop: true});
  }
});

window.addEventListener('futsal-request-view', event => {
  if (event?.detail?.view) setActiveView(event.detail.view);
});

setActiveView(resolveInitialView(), {updateHash: false, scrollTop: false});

// --- PWA: registrazione service worker sicura, singolo pulsante header e stato offline ---
const pwaInstallBtn = byId('pwaInstallBtn');
const pwaIosGuide = byId('pwaIosGuide');
const pwaIosGuideTitle = byId('pwaIosGuideTitle');
const pwaInstallGuideIntro = byId('pwaInstallGuideIntro');
const pwaInstallGuideSteps = byId('pwaInstallGuideSteps');
const pwaInstallGuideNote = byId('pwaInstallGuideNote');
const pwaIosGuideClose = byId('pwaIosGuideClose');
const offlineBanner = byId('offlineBanner');
const toastEl = byId('toast');
let pwaToastTimer = null;

const ANDROID_APK_URL = 'https://github.com/FICup26/fanta-futsal-aistudio-sync/releases/download/v1.0.3/app-release.apk';
const ANDROID_APK_FILENAME = 'app-release.apk';
const ANDROID_APK_NOTICE = 'APK scaricato. Apri il file per installare Fanta Futsal';

function getValidatedApkUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    if (!parsed.hostname || parsed.hostname.endsWith('.example') || parsed.hostname === 'example.com') return '';
    if (!parsed.pathname.toLowerCase().endsWith('.apk')) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

function showPwaNotice(message, durationMs = 4000) {
  if (!toastEl || !message) return;
  toastEl.textContent = message;
  toastEl.classList.remove('toast-error');
  toastEl.classList.add('show');
  if (pwaToastTimer) window.clearTimeout(pwaToastTimer);
  pwaToastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
    pwaToastTimer = null;
  }, durationMs);
}

function startAndroidApkDownload() {
  const validUrl = getValidatedApkUrl(ANDROID_APK_URL);
  if (!validUrl) return false;
  if (pwaIosGuide) pwaIosGuide.hidden = true;
  const link = document.createElement('a');
  link.href = validUrl;
  link.setAttribute('download', ANDROID_APK_FILENAME);
  link.rel = 'noopener noreferrer';
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  showPwaNotice(ANDROID_APK_NOTICE, 6000);
  return true;
}

let deferredInstallPrompt = window.__ficupDeferredInstallPrompt || null;
let appInstalledEventSeen = window.__ficupAppInstalled === true;
let lastPromptOutcome = '';
const standaloneMedia = typeof window.matchMedia === 'function'
  ? window.matchMedia('(display-mode: standalone)')
  : null;
const isStandaloneMode = () =>
  appInstalledEventSeen ||
  Boolean(standaloneMedia?.matches) ||
  window.navigator.standalone === true;
const userAgentLower = (window.navigator.userAgent || '').toLowerCase();
const isIOSDevice = /iphone|ipad|ipod/.test(userAgentLower) ||
  (window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1);
const isAndroidDevice = /android/.test(userAgentLower);

function renderInstallGuide() {
  if (!pwaInstallGuideSteps) return;
  let title = 'Installa Fanta Futsal';
  let intro = 'Segui questi passaggi nel tuo browser per installare la versione ufficiale aggiornata:';
  let steps = [
    'Cerca l’icona di installazione nella barra degli indirizzi oppure apri il menu del browser.',
    'Seleziona «Installa Fanta Futsal» o «Aggiungi al Dock / schermata Home».',
    'Avvia l’app dalla nuova icona per aprirla a schermo intero.'
  ];
  let note = 'Se avevi già salvato una vecchia icona o un’app precedente, rimuovila e reinstalla da questo indirizzo.';

  if (isIOSDevice) {
    title = 'Installa Fanta Futsal su iPhone o iPad';
    intro = 'Su Safari iOS l’installazione si completa dal menu Condividi:';
    steps = [
      'Tocca il pulsante Condividi nella barra di Safari.',
      'Scorri l’elenco e scegli «Aggiungi alla schermata Home».',
      'Conferma con «Aggiungi» e apri l’app dalla nuova icona.'
    ];
  } else if (isAndroidDevice) {
    title = 'Installa Fanta Futsal su Android';
    intro = 'Il prompt automatico non è disponibile in questo momento: puoi installare subito la versione ufficiale dal menu del browser.';
    steps = [
      'Tocca il menu del browser (tre puntini ⋮ in alto a destra su Chrome).',
      'Scegli «Installa app» oppure «Aggiungi a schermata Home».',
      'Conferma l’installazione e apri l’app dalla nuova icona.'
    ];
    note = 'Rimuovi eventuali icone o versioni precedenti collegate a vecchi indirizzi per avere sempre l’ultima versione.';
  }

  if (pwaIosGuideTitle) pwaIosGuideTitle.textContent = title;
  if (pwaInstallGuideIntro) pwaInstallGuideIntro.textContent = intro;
  if (pwaInstallGuideNote) pwaInstallGuideNote.textContent = note;

  while (pwaInstallGuideSteps.firstChild) {
    pwaInstallGuideSteps.removeChild(pwaInstallGuideSteps.firstChild);
  }
  for (const text of steps) {
    const item = document.createElement('li');
    item.textContent = text;
    pwaInstallGuideSteps.appendChild(item);
  }
}

function updatePwaInstallControls() {
  const standalone = isStandaloneMode();
  document.documentElement.dataset.standalone = standalone ? 'true' : 'false';

  const statusMessage = 'Scarica l’APK Android ufficiale di Fanta Futsal (versione 1.0.3).';

  if (!pwaInstallBtn) return;
  if (pwaInstallBtn.hasAttribute('hidden')) pwaInstallBtn.removeAttribute('hidden');
  pwaInstallBtn.hidden = false;
  pwaInstallBtn.disabled = false;
  pwaInstallBtn.classList.remove('is-installed');
  if (pwaInstallBtn.getAttribute('title') !== statusMessage) {
    pwaInstallBtn.setAttribute('title', statusMessage);
  }
  const nextAriaLabel = `Installa app. ${statusMessage}`;
  if (pwaInstallBtn.getAttribute('aria-label') !== nextAriaLabel) {
    pwaInstallBtn.setAttribute('aria-label', nextAriaLabel);
  }
  if (pwaInstallBtn.textContent !== 'Installa app') {
    pwaInstallBtn.textContent = 'Installa app';
  }
  if (pwaInstallBtn.hasAttribute('aria-disabled')) {
    pwaInstallBtn.removeAttribute('aria-disabled');
  }
}

function handlePwaInstallClick() {
  startAndroidApkDownload();
}

if (pwaInstallBtn) {
  pwaInstallBtn.addEventListener('click', () => { void handlePwaInstallClick(); });
}
if (pwaIosGuideClose && pwaIosGuide) {
  pwaIosGuideClose.addEventListener('click', () => { pwaIosGuide.hidden = true; });
  pwaIosGuide.addEventListener('click', event => {
    if (event.target === pwaIosGuide) pwaIosGuide.hidden = true;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !pwaIosGuide.hidden) pwaIosGuide.hidden = true;
  });
}

const syncDeferredPrompt = () => {
  if (window.__ficupDeferredInstallPrompt) {
    deferredInstallPrompt = window.__ficupDeferredInstallPrompt;
    lastPromptOutcome = '';
  }
  updatePwaInstallControls();
};

const syncAppInstalled = () => {
  appInstalledEventSeen = true;
  deferredInstallPrompt = null;
  window.__ficupDeferredInstallPrompt = null;
  lastPromptOutcome = 'accepted';
  if (pwaIosGuide) pwaIosGuide.hidden = true;
  updatePwaInstallControls();
};

window.addEventListener('ficup-install-prompt-ready', syncDeferredPrompt);
window.addEventListener('ficup-app-installed', syncAppInstalled);

if (!window.__ficupPwaHeadListenersActive) {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    window.__ficupDeferredInstallPrompt = event;
    deferredInstallPrompt = event;
    lastPromptOutcome = '';
    updatePwaInstallControls();
  });

  window.addEventListener('appinstalled', syncAppInstalled);
}

if (standaloneMedia?.addEventListener) {
  standaloneMedia.addEventListener('change', updatePwaInstallControls);
} else if (standaloneMedia?.addListener) {
  standaloneMedia.addListener(updatePwaInstallControls);
}

if (offlineBanner) {
  const updateOnline = () => { offlineBanner.hidden = navigator.onLine !== false; };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();
}

updatePwaInstallControls();

if (
  !window.__ficupSwRegistrationPromise &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
) {
  window.__ficupSwRegistrationPromise = navigator.serviceWorker
    .register('/sw.js', {scope: '/'})
    .catch(() => null);
}


