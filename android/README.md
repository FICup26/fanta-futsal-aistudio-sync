# Android WebView Wrapper — Fanta Futsal autonomo

Questo progetto Android apre `https://fanta-futsal-autonomo.ai.studio/` a schermo intero senza barra del browser.

## Stato attuale
- **APK NON compilato** in AI Studio: questo ambiente non dispone di JDK, Gradle né Android SDK.
- Nessun file APK finto e nessuna chiave di firma permanente sono stati creati o salvati.
- La sezione **Scarica l’app Android** sul sito resta in stato *"APK non ancora disponibile"* finché non viene impostato un URL HTTPS reale.

## Comportamento WebView e sicurezza
- Carica solo `https://fanta-futsal-autonomo.ai.studio/` dentro la WebView (`usesCleartextTraffic="false"`, `MIXED_CONTENT_NEVER_ALLOW`).
- Ogni altro link (`http`/`https`, `whatsapp`, `mailto`, `tel`) viene aperto nel browser o app esterna del telefono; gli altri siti non possono navigare dentro la WebView.
- Accesso a file locali e `content://` disabilitato (`allowFileAccess = false`, `allowContentAccess = false`).
- Modalità schermo intero immersiva con gestione safe-area (`WindowInsetsCompat`) e schermata offline con pulsante *Riprova*.

## Come compilare l’APK di test in locale
Requisiti: **Android Studio** (con JDK 17 e Android SDK 35) oppure CLI Gradle + Android SDK.

1. Apri la cartella `android/` in **Android Studio** (al primo sync genererà automaticamente `gradlew` e `gradle-wrapper.jar`).
   - Da terminale con Gradle installato puoi anche eseguire `gradle wrapper` dentro `android/`.
2. Per compilare un **APK di test (debug)** con la chiave temporanea locale di Android SDK:
   ```bash
   ./gradlew assembleDebug
   ```
3. Il file viene generato in:
   ```text
   android/app/build/outputs/apk/debug/app-debug.apk
   ```
4. Per distribuire un APK reale sul sito (dopo averlo verificato su dispositivo):
   - Ospita l’APK su uno storage HTTPS pubblico affidabile (es. GitHub Releases o CDN HTTPS).
   - Non salvare mai keystore o password permanenti nel repository (`*.jks`, `*.keystore` e `signing.properties` sono ignorati in `.gitignore`).
   - Imposta la costante `ANDROID_APK_URL` in `app.js` con l’URL HTTPS completo del file `.apk` ospitato. Il pulsante di download comparirà automaticamente solo se l’URL è valido.
