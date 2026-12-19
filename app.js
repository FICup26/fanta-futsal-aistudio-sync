import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, updateProfile, sendEmailVerification, reload
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import { initializeFirestore } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

let auth = null;
let db = null;
let authRefreshPromise = null;

const byId = id => document.getElementById(id);
const authStatus = byId('authStatus');
const authError = byId('authError');
const loginForm = byId('loginForm');
const registerForm = byId('registerForm');
const logoutButton = byId('logoutButton');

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
    emailVerified: user.emailVerified === true,
    db
  } : {uid: null, email: '', displayName: '', emailVerified: false, db: null}}));
}

function refreshAdminAuthState() {
  const user = auth?.currentUser;
  if (!user || user.email?.toLowerCase() !== 'u7280500384@gmail.com' || user.emailVerified || authRefreshPromise) return authRefreshPromise;
  authRefreshPromise = (async () => {
    try {
      await reload(user);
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

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  showAuthError('');
  const submit = loginForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    await signInWithEmailAndPassword(auth, loginForm.elements.email.value.trim(), loginForm.elements.password.value);
    loginForm.reset();
  } catch (error) {
    showAuthError(firebaseMessage(error));
  } finally {
    submit.disabled = false;
  }
});

registerForm.addEventListener('submit', async event => {
  event.preventDefault();
  showAuthError('');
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
      emailVerified: credential.user.emailVerified === true,
      db
    }}));
    registerForm.reset();
    authStatus.textContent = `Account creato: ${name}`;
  } catch (error) {
    showAuthError(firebaseMessage(error));
  } finally {
    submit.disabled = false;
  }
});

logoutButton.addEventListener('click', async () => {
  try {
    await signOut(auth);
    showAuthError('');
  } catch (error) {
    showAuthError(firebaseMessage(error));
  }
});

const configReady = firebaseConfig.projectId === 'fanta-futsal-autonomo'
  && Object.values(firebaseConfig).every(value => typeof value === 'string' && value.trim() && !value.startsWith('INSERIRE_'));

if (!configReady) {
  authStatus.textContent = 'Configurazione Firebase da completare in firebase-config.js. Catalogo e interfaccia restano consultabili.';
  showAuthError('Firebase non è configurato: inserisci i parametri dell’app Web nel file firebase-config.js per attivare accesso e registrazione.');
  loginForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
  registerForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
  logoutButton.disabled = true;
} else {
  try {
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = initializeFirestore(app, {experimentalForceLongPolling: true});
    onAuthStateChanged(auth, user => {
      showAuthError('');
      // Contratto mantenuto per game.js e catalog.js.
      window.dispatchEvent(new CustomEvent('futsal-auth-state', {detail: user ? {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        emailVerified: user.emailVerified === true,
        db
      } : {uid: null, email: '', displayName: '', emailVerified: false, db: null}}));

      if (user) {
        authStatus.textContent = `Accesso effettuato: ${user.displayName || user.email || user.uid}`;
        loginForm.hidden = true;
        registerForm.hidden = true;
        logoutButton.hidden = false;
        void refreshAdminAuthState();
      } else {
        authStatus.textContent = 'Non autenticato · accedi o crea un account per usare le funzioni personali.';
        loginForm.hidden = false;
        registerForm.hidden = false;
        logoutButton.hidden = true;
      }
    }, error => showAuthError(firebaseMessage(error)));
  } catch (error) {
    authStatus.textContent = 'Impossibile inizializzare Firebase.';
    showAuthError(firebaseMessage(error));
    loginForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
    registerForm.querySelectorAll('input,button').forEach(control => control.disabled = true);
    logoutButton.disabled = true;
  }
}

window.addEventListener('futsal-request-email-verification', async () => {
  const user = auth?.currentUser;
  if (!user || user.email?.toLowerCase() !== 'u7280500384@gmail.com') {
    showAuthError('Accedi con l’account amministratore previsto per questo progetto.');
    return;
  }
  try {
    await sendEmailVerification(user);
    authStatus.textContent = `Link di verifica inviato a ${user.email}. Aprilo e torna a questa scheda: aggiornerò lo stato automaticamente.`;
    showAuthError('');
  } catch (error) {
    showAuthError(firebaseMessage(error));
  }
});

window.addEventListener('focus', refreshAdminAuthState);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshAdminAuthState();
});

const mobileNavToggle = byId('mobileNavToggle');
const mobileNavMenu = byId('mobileNavMenu');
if (mobileNavToggle && mobileNavMenu) {
  const closeMobileNav = (restoreFocus = false) => {
    if (mobileNavMenu.hidden) return;
    mobileNavMenu.hidden = true;
    mobileNavToggle.setAttribute('aria-expanded', 'false');
    mobileNavToggle.setAttribute('aria-label', 'Apri menu di navigazione');
    if (restoreFocus) mobileNavToggle.focus();
  };
  const openMobileNav = () => {
    mobileNavMenu.hidden = false;
    mobileNavToggle.setAttribute('aria-expanded', 'true');
    mobileNavToggle.setAttribute('aria-label', 'Chiudi menu di navigazione');
  };
  mobileNavToggle.addEventListener('click', event => {
    event.stopPropagation();
    if (mobileNavMenu.hidden) openMobileNav();
    else closeMobileNav(false);
  });
  mobileNavMenu.addEventListener('click', event => {
    if (event.target.closest('a')) closeMobileNav(false);
  });
  document.addEventListener('click', event => {
    if (!mobileNavMenu.hidden && !mobileNavMenu.contains(event.target) && !mobileNavToggle.contains(event.target)) {
      closeMobileNav(false);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !mobileNavMenu.hidden) closeMobileNav(true);
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 640) closeMobileNav(false);
  });
}

