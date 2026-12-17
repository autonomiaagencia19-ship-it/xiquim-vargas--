# Mapeamento Técnico (Parte 5 de 6) — Apps Android Nativos, Build & Testes

Documento de mapeamento técnico gerado em modo somente leitura a partir da inspeção integral dos códigos-fonte em `mobile/*-native/`, `scripts/`, `.github/workflows/`, `tests/` e `cypress/`, bem como da verificação de paridade SHA-256 contra `public/`.

---

## 1. Os 4 Projetos Android Nativos

Todos os 4 projetos compartilham a mesma base arquitetural Android nativa em Kotlin (sem dependências externas de bibliotecas, utilizando apenas SDK Android nativo e `android.webkit.WebView`), com Gradle Wrapper `9.6.0` (`gradle-wrapper.properties`), Android Gradle Plugin `9.4.1`, plugin Kotlin Android `2.4.21` e compilação `JavaVersion.VERSION_17` (`JvmTarget.JVM_17`). Todos configuram `buildFeatures { buildConfig true }`, `compileSdk 35`, assinatura `release` apontando para `${user.home}/.android/debug.keystore` (`alias: androiddebugkey`) e `minifyEnabled false`.

### 1.1 Tabela Comparativa Completa

| Atributo | `mobile/tower-native` | `mobile/seller-native` | `mobile/pdv-native` | `mobile/driver-native` |
| :--- | :--- | :--- | :--- | :--- |
| **Nome / `android:label`** | `Torre de Controle` | `Vendedor` | `Caixa` | `Motorista` |
| **`rootProject.name` (`settings.gradle`)** | `xiquim-tower` | `xiquim-seller` | `xiquim-pdv` | `xiquim-driver` |
| **`applicationId` / `namespace`** | `br.com.xiquimvargas.tower` | `br.com.xiquimvargas.seller` | `br.com.xiquimvargas.pdv` | `br.com.xiquimvargas.driver` |
| **`versionCode`** | `7` | `8` | `7` | `7` |
| **`versionName`** | `1.8.5` | `1.8.6` | `1.8.5` | `1.8.5` |
| **`minSdk` / `targetSdk` / `compileSdk`** | `26` / `35` / `35` | `26` / `35` / `35` | `26` / `35` / `35` | `26` / `35` / `35` |
| **`BuildConfig.API_BASE_URL` (default)** | `https://xiquim-vargas-erp.onrender.com` *(ou `-PapiBaseUrl=...`)* | `https://xiquim-vargas-erp.onrender.com` *(ou `-PapiBaseUrl=...`)* | `https://xiquim-vargas-erp.onrender.com` *(ou `-PapiBaseUrl=...`)* | `https://xiquim-vargas-erp.onrender.com` *(ou `-PapiBaseUrl=...`)* |
| **Página inicial (`targetPath`)** | `/admin.html` (`<baseUrl>/admin.html`) | `/vendedor.html` (`<baseUrl>/vendedor.html`) | `/pdv.html` (`<baseUrl>/pdv.html`) | `/motorista.html` (`<baseUrl>/motorista.html`) |
| **Role da Bridge (`AndroidApp.getRole()`)** | `"admin"` | `"seller"` | `"cashier"` | `"driver"` |
| **Permissões (`AndroidManifest.xml`)** | `INTERNET`<br>`ACCESS_NETWORK_STATE` | `INTERNET`<br>`ACCESS_NETWORK_STATE`<br>`CAMERA`<br>`ACCESS_FINE_LOCATION`<br>`ACCESS_COARSE_LOCATION` | `INTERNET`<br>`ACCESS_NETWORK_STATE`<br>`CAMERA` | `INTERNET`<br>`ACCESS_NETWORK_STATE`<br>`CAMERA`<br>`ACCESS_FINE_LOCATION`<br>`ACCESS_COARSE_LOCATION` |
| **Subtítulo nativo (`configScreen`)** | *"Painel executivo, catálogo, estoque inteligente e governança (100% Offline e Online)."* | *"Acesse sua carteira de clientes, CRM, catálogo e realize pedidos com operação 100% offline."* | *"Emissão ágil de cupons, bipagem de código de barras e vendas em contingência 100% offline."* | *"Acompanhamento da fila de entregas, rotas viárias e registro de comprovantes fotográficos."* |
| **Recursos exclusivos no `MainActivity.kt`** | Padrão base (787 linhas) | GPS nativo em primeiro plano (`LocationManager` + `warmUpLocation()` + `getLastLocation()`) e `setGeolocationEnabled(true)` (973 linhas) | Nome do job de impressão `"Cupom_Fiscal_Xiquim_Vargas"` (787 linhas) | Padrão base (787 linhas) |

### 1.2 Configurações Comuns nos Manifests, Temas e Segurança de Rede

Em todos os 4 `AndroidManifest.xml`:
- **Atributos `<application>`:** `usesCleartextTraffic="true"`, `networkSecurityConfig="@xml/network_security_config"`, `allowBackup="true"`, `fullBackupContent="@xml/backup_rules"`, `dataExtractionRules="@xml/data_extraction_rules"`, `theme="@style/AppTheme"`.
- **Atributos `<activity android:name=".MainActivity">`:** `exported="true"`, `configChanges="orientation|screenSize|keyboardHidden"`, `intent-filter` `MAIN` + `LAUNCHER`.
- **Bloco `<queries>` (Android 11+ Package Visibility):**
  - Pacotes: `com.whatsapp`, `com.whatsapp.w4b`.
  - Intents `ACTION_VIEW`: esquemas `https`, `tel`, `mailto`, `geo` e MIME `application/pdf`.
- **`network_security_config.xml`:** `<base-config cleartextTrafficPermitted="true" />` (permite HTTP local para servidores de desenvolvimento/LAN além de HTTPS).
- **`backup_rules.xml` e `data_extraction_rules.xml`:** incluem domínios `database` (`.`), `sharedpref` (`.`) e `file` (`proofs`) com `clientSideEncryption` no backup legado.
- **`themes.xml` e `colors.xml`:** `AppTheme` herda `android:style/Theme.Material.NoActionBar` com `colorAccent` `#FD5E02` (laranja), `navigationBarColor` `#070C18` e `statusBarColor` `#021D60` (azul marinho).
- **Arquivos de referência:**
  - [tower-native/app/build.gradle](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/tower-native/app/build.gradle) | [AndroidManifest.xml](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/tower-native/app/src/main/AndroidManifest.xml)
  - [seller-native/app/build.gradle](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/seller-native/app/build.gradle) | [AndroidManifest.xml](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/seller-native/app/src/main/AndroidManifest.xml)
  - [pdv-native/app/build.gradle](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/pdv-native/app/build.gradle) | [AndroidManifest.xml](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/pdv-native/app/src/main/AndroidManifest.xml)
  - [driver-native/app/build.gradle](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/driver-native/app/build.gradle) | [AndroidManifest.xml](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/driver-native/app/src/main/AndroidManifest.xml)

---

## 2. WebView, Interceptação de Assets & Bridges (`MainActivity.kt`, `Api.kt` e demais `.kt`)

Cada aplicativo possui exatamente 2 arquivos Kotlin: `Api.kt` e `MainActivity.kt` (não há outros arquivos `.kt` nos projetos).

### 2.1 Gerenciamento de URL Base (`Api.kt`)

`Api` é um singleton idêntico (exceto pelo `package`) nos 4 aplicativos:
- Armazena a URL em `SharedPreferences("xv_config", Context.MODE_PRIVATE)` na chave `"api_base_url"`.
- **`init(context)`:** lê a URL salva; se não estiver em branco e **não** contiver `"10.0.2.2"`, `"localhost"`, `"127.0.0.1"` ou `"xiquimvargas.com.br"`, usa o valor salvo. Caso contrário (ou na primeira execução), grava e adota o default `"https://xiquim-vargas-erp.onrender.com"`.
- **`isConfigured()`:** retorna sempre `true`.
- **`getBaseUrl()`:** retorna `base ?: "https://xiquim-vargas-erp.onrender.com"`.
- **`sanitizeUrl(raw)`:** remove espaços, barras finais e eventuais sufixos de página colados pelo usuário (`/admin/admin.html`, `/admin.html`, `/admin`, `/vendedor/vendedor.html`, `/vendedor.html`, `/vendedor`, `/motorista/motorista.html`, `/motorista.html`, `/motorista`, `/pdv/pdv.html`, `/pdv.html`, `/pdv`, `/caixa`, `/loja/loja.html`, `/loja.html`, `/loja`).
- **`setBaseUrl(context, url)` / `clearConfig(context)`:** persiste ou limpa a chave e restaura o fallback padrão.
- **Observação:** Apesar de `app/build.gradle` definir `BuildConfig.API_BASE_URL`, `Api.kt` utiliza a constante literal `"https://xiquim-vargas-erp.onrender.com"` e não referencia `BuildConfig.API_BASE_URL` diretamente.

### 2.2 Fluxo de Inicialização e Tela de Configuração (`MainActivity.kt`)

1. `onCreate()` executa `Api.init(this)` (no `seller-native`, também solicita em runtime `ACCESS_FINE_LOCATION` e `ACCESS_COARSE_LOCATION` com `requestCode = 2002` se ainda não concedida).
2. Registra o monitor de conectividade (`registerNetworkMonitor()`).
3. Valida `Api.getBaseUrl()` via `isValidUrl(url)` (aceita `https://`, `http://10.0.2.2`, `http://localhost`, `http://127.0.0.1`, `http://192.168.`, `http://10.`, `http://172.`).
4. Se válida, chama `launchWebView(url)` carregando `baseUrl + targetPath`. Caso contrário, abre `configScreen()`.
5. Em `configScreen()`, o usuário pode digitar outra URL do servidor; o botão **"Conectar e Acessar"** dispara `testServerReachability()` em thread separada (`HttpURLConnection` `GET`, timeout de conexão/leitura de `4000ms`, `User-Agent: XiquimVargasMobileApp/1.8.4`, aceitando códigos HTTP `200..499`) ou permite forçar entrada com **"Avançar Mesmo Assim"**.
6. `showOfflineScreen()` exibe tela nativa de erro com botões **"🔄 Tentar Reconectar"** e **"⚙ Digitar Nova URL do Servidor"** caso até o fallback local falhe.

### 2.3 WebView, Interceptação de Assets (`shouldInterceptRequest` / `interceptAsset`) e Fallback Offline

- **Configurações do `WebView` (`launchWebView`):**
  - `javaScriptEnabled = true`, `domStorageEnabled = true`, `databaseEnabled = true`
  - `allowFileAccess = true`, `allowContentAccess = true`, `allowFileAccessFromFileURLs = true`, `allowUniversalAccessFromFileURLs = true`
  - `mediaPlaybackRequiresUserGesture = false`, `javaScriptCanOpenWindowsAutomatically = true`, `setSupportMultipleWindows(true)`
  - `cacheMode = WebSettings.LOAD_DEFAULT`
  - No `seller-native`, adicionalmente `setGeolocationEnabled(true)` (linha 650 de [seller-native/MainActivity.kt](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/seller-native/app/src/main/java/br/com/xiquimvargas/seller/MainActivity.kt#L650)).
  - `CookieManager`: `setAcceptCookie(true)`, `setAcceptThirdPartyCookies(this, true)` e `CookieManager.getInstance().flush()` no `onPause()`.
- **Interceptação via `WebViewClient` e `ServiceWorkerController`:**
  - Em Android N+ (`Build.VERSION_CODES.N`), `ServiceWorkerController.getInstance().setServiceWorkerClient(...)` também delega `shouldInterceptRequest` para `interceptAsset(request.url)`, garantindo que requisições disparadas pelo Service Worker (`sw.js`) sigam a mesma regra.
  - **`interceptAsset(uri: Uri)`:**
    1. Extrai `rawPath = uri.path ?: ""`. Se `rawPath == "/"` ou vazio, substitui por `targetPath` (ex.: `/vendedor.html`).
    2. **O que vai à rede (bypass):** se `cleanPath.startsWith("/api/")` ou `cleanPath.startsWith("/media/")`, retorna `null` imediatamente — o `WebViewClient` repassa a chamada a `super.shouldInterceptRequest(...)`, indo para a rede (backend).
    3. **O que vem de `assets/www/`:** para qualquer outro caminho, monta `relativePath = "www" + cleanPath` e tenta `assets.open(relativePath)`.
    4. Se o arquivo existir no APK (`admin.html`, `vendedor.html`, `pdv.html`, `motorista.html`, `loja.html`, `app.js`, `role.js`, `styles.css`, `sw.js`, `assets/brand/*`, `assets/institucional/*`), devolve `WebResourceResponse` com MIME detectado por `getMimeType()` (`text/html`, `application/javascript`, `text/css`, `image/png`, `image/jpeg`, `image/svg+xml`, `application/json`, `image/x-icon`, `font/woff2`, `font/woff`, `font/ttf`, fallback `application/octet-stream`), charset `UTF-8`, status `200 OK` e headers `Access-Control-Allow-Origin: *` e `Cache-Control: no-cache`.
    5. Se `assets.open(...)` lançar exceção (asset não empacotado localmente, por exemplo, outros arquivos estáticos ou URLs externas), retorna `null` e cai na rede via `super.shouldInterceptRequest(...)`.
- **Fallback em erro de carregamento principal:**
  - `onReceivedError` e `onReceivedHttpError` (quando `request?.isForMainFrame == true` e `statusCode >= 400` em erros HTTP) carregam diretamente `"file:///android_asset/www$targetPath"` dentro da própria WebView; se lançar exceção, exibem `showOfflineScreen(...)`.
- **Diálogos JS e Botão Voltar:**
  - `onJsAlert` e `onJsConfirm` no `WebChromeClient` exibem `android.app.AlertDialog.Builder` nativos.
  - `onKeyDown(KEYCODE_BACK)` executa `currentWebView?.goBack()` se houver histórico; caso contrário, chama `moveTaskToBack(true)`.

### 2.4 Pontes `@JavascriptInterface` (`AndroidAppBridge` -> `window.AndroidApp`)

Registrada via `addJavascriptInterface(AndroidAppBridge(), "AndroidApp")` nos 4 apps:

| Método `@JavascriptInterface` | Disponível em | Comportamento |
| :--- | :--- | :--- |
| `openPdf(rawUrl: String, filename: String)` | Todos os 4 apps | Executa na UI thread um `Intent(Intent.ACTION_VIEW)` com `setDataAndType(Uri.parse(rawUrl), "application/pdf")` via `Intent.createChooser(..., "Visualizar ou Imprimir PDF")` (fallback para `ACTION_VIEW` genérico sem MIME e `Toast` caso falhe). |
| `printWebPage()` | Todos os 4 apps | Obtém `Context.PRINT_SERVICE` (`android.print.PrintManager`) e imprime `currentWebView?.createPrintDocumentAdapter(...)` com nome `"Cupom_Fiscal_Xiquim_Vargas"` no `pdv-native` e `"Documento_Xiquim_Vargas"` nos demais. |
| `getBaseUrl(): String` | Todos os 4 apps | Retorna `Api.getBaseUrl()`. |
| `getRole(): String` | Todos os 4 apps | Retorna `"admin"` (`tower`), `"seller"` (`seller`), `"cashier"` (`pdv`) ou `"driver"` (`driver`). |
| `getAppVersion(): String` | Todos os 4 apps | Retorna `BuildConfig.VERSION_NAME`. |
| `openConfig()` | Todos os 4 apps | Executa `configScreen()` na UI thread para reconfigurar a URL do servidor. |
| `warmUpLocation()` | Apenas `seller-native` | Dispara `startForegroundLocationUpdates()` para aquecer o receptor de GPS/Rede antecipadamente (chamado ao abrir "Novo pedido" em `role.js`). |
| `getLastLocation(): String` | Apenas `seller-native` | Retorna JSON `{"lat":...,"lng":...,"accuracy":...,"ageMs":...,"provider":"..."}` com a melhor coordenada recente (<= 45s, precisão <= 150m), ou `""` caso indisponível/sem permissão. |

### 2.5 GPS / Localização (`seller-native` vs. WebView Geolocation)

- **`seller-native` ([MainActivity.kt](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/mobile/seller-native/app/src/main/java/br/com/xiquimvargas/seller/MainActivity.kt#L120-L224)):**
  - Solicita `ACCESS_FINE_LOCATION` e `ACCESS_COARSE_LOCATION` no `onCreate` (`requestCode = 2002`).
  - `startForegroundLocationUpdates()` registra um `LocationListener` no `LocationManager` para `GPS_PROVIDER` e `NETWORK_PROVIDER` (quando habilitados), com intervalo mínimo de `5000L` ms e distância mínima de `10f` metros. Só inicia quando o app está em primeiro plano (`onResume`), após permissão concedida (`onRequestPermissionsResult`), via `AndroidApp.warmUpLocation()`, ou como fallback quando `getLastLocation()` não encontra ponto válido; é removido no `onPause()` e `onDestroy()` (`stopForegroundLocationUpdates()`).
  - `onLocationChanged` armazena em `latestFreshLocation` apenas leituras com `hasAccuracy() && accuracy > 0f && accuracy <= 150f`, coordenadas finitas e diferentes de `(0.0, 0.0)`.
  - `getLastLocation()` combina `latestFreshLocation` com `lm.getLastKnownLocation(provider)` para cada provedor ativo, calcula `locationAgeMs` usando `elapsedRealtimeNanos` (ou `System.currentTimeMillis() - loc.time`), descarta amostras fora de `0..45_000L` ms ou com precisão `> 150f`, ordena por idade e seleciona o melhor ponto (se a diferença de idade for `<= 10_000L` ms, prioriza menor `accuracy`; caso contrário, prioriza a leitura mais recente).
  - `settings.setGeolocationEnabled(true)` habilita também `navigator.geolocation` dentro da WebView.
- **`onGeolocationPermissionsShowPrompt`:** implementado nos 4 `WebChromeClient` aprovando automaticamente (`callback?.invoke(origin, true, false)`).
- **`driver-native`:** declara `ACCESS_FINE_LOCATION` e `ACCESS_COARSE_LOCATION` no `AndroidManifest.xml`, porém não solicita permissão em runtime, não habilita `setGeolocationEnabled(true)` nem implementa `LocationManager` ou `getLastLocation()` em `MainActivity.kt`.

### 2.6 Câmera, Upload de Arquivos, Impressão, Downloads e Links Externos

- **Câmera / Seletor de Arquivos (`onShowFileChooser` + `onActivityResult`):**
  - Todos os 4 apps implementam `WebChromeClient.onShowFileChooser` (`FILE_CHOOSER_REQ = 1001`), criando `fileChooserParams?.createIntent()` (ou `ACTION_GET_CONTENT` com `type = "*/*"` e `CATEGORY_OPENABLE`) dentro de `Intent.createChooser(..., "Selecione o arquivo ou foto")`.
  - No `onActivityResult`, trata tanto seleção múltipla (`data.clipData`) quanto arquivo único (`data.data`).
  - A permissão `CAMERA` consta nos manifests de `seller-native`, `pdv-native` e `driver-native` (não em `tower-native`).
- **Downloads (`setDownloadListener`), Popups (`onCreateWindow`) e Links Externos (`handleExternalUrl`):**
  - `setDownloadListener` repassa toda URL de download para `handleExternalUrl(Uri.parse(url))`.
  - `onCreateWindow` cria um `WebView` temporário apenas para interceptar `shouldOverrideUrlLoading` de popups/`target="_blank"`, encaminhando para `handleExternalUrl` ou `Intent(Intent.ACTION_VIEW, popupUri)`.
  - `handleExternalUrl(uri)` trata:
    1. Esquemas `tel`, `mailto`, `sms`, `geo`, `whatsapp` -> `Intent(Intent.ACTION_VIEW, uri)`.
    2. `wa.me` ou `whatsapp.com` -> tenta abrir diretamente no pacote `"com.whatsapp"`, com fallback para `ACTION_VIEW` genérico.
    3. `maps.google`, `google.com/maps` ou `waze.com` -> `ACTION_VIEW` externo (abre app de mapas/navegação).
    4. PDFs (`path` terminando em `.pdf`, contendo `/pdf`, query `format=pdf` ou `export=pdf`) -> `Intent(Intent.ACTION_VIEW)` com `setDataAndType(uri, "application/pdf")` + `createChooser("Visualizar ou Imprimir PDF")`, com fallback para navegador.
- **Impressão nativa:** `AndroidApp.printWebPage()` integra diretamente com o serviço de impressão do Android (`PrintManager`).

### 2.7 Detecção de Conectividade (`registerNetworkMonitor` / `checkAndDispatchNetwork`)

Presente nos 4 `MainActivity.kt`:
- Registra `ConnectivityManager.NetworkCallback` (via `registerDefaultNetworkCallback` no Android N+ ou `NetworkRequest.Builder().addCapability(NET_CAPABILITY_INTERNET)` em API < 24) escutando `onAvailable`, `onLost` e `onCapabilitiesChanged`.
- `isOnline()` verifica se a rede ativa possui `NetworkCapabilities.NET_CAPABILITY_INTERNET`.
- `checkAndDispatchNetwork()` deduplica transições comparando com `lastKnownOnline` e executa na UI thread:
  - **Online:** define `cacheMode = WebSettings.LOAD_DEFAULT` e injeta `window.dispatchEvent(new Event('online')); if(typeof syncOfflineQueue==='function') syncOfflineQueue();`.
  - **Offline:** define `cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK` e injeta `window.dispatchEvent(new Event('offline'));`.

---

## 3. Pipeline de Sincronização, Build & Paridade

### 3.1 `scripts/sync-mobile-assets.ps1`

Script PowerShell ([sync-mobile-assets.ps1](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/scripts/sync-mobile-assets.ps1)) que espelha os ativos web de `public/` para os 4 projetos Android:
- **Destinos:** `mobile\seller-native\app\src\main\assets\www`, `mobile\driver-native\app\src\main\assets\www`, `mobile\pdv-native\app\src\main\assets\www`, `mobile\tower-native\app\src\main\assets\www`.
- **Comportamento:** apaga integralmente cada pasta `assets\www` existente (`Remove-Item -Recurse -Force`), recria o diretório e copia:
  - Arquivos raiz: `styles.css`, `role.js`, `app.js`, `sw.js`, `vendedor.html`, `motorista.html`, `pdv.html`, `admin.html`, `loja.html`.
  - Diretório recursivo `public\assets` (contendo `assets\brand\*` e `assets\institucional\*`).

### 3.2 `scripts/build-all-apks.ps1` e `scripts/update-dist-apks.ps1`

1. **`scripts/build-all-apks.ps1`** ([build-all-apks.ps1](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/scripts/build-all-apks.ps1)):
   - Executa `scripts\sync-mobile-assets.ps1` antes da compilação.
   - Itera sobre `mobile\tower-native`, `mobile\seller-native`, `mobile\pdv-native` e `mobile\driver-native`, remove locks órfãos em `C:\Users\edini\.gradle\caches\journal-1\*.lock` e executa `gradlew.bat assembleDebug --no-daemon`. Interrompe com erro se qualquer build falhar (`$LASTEXITCODE -ne 0`).
   - Ao final, chama `scripts\update-dist-apks.ps1`.
2. **`scripts/update-dist-apks.ps1`** ([update-dist-apks.ps1](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/scripts/update-dist-apks.ps1)):
   - Copia `app\build\outputs\apk\debug\app-debug.apk` de cada projeto (`TorreControle`, `Motorista`, `PDV`, `Vendedor`) para `dist-apks\`, `mobile\apks\`, `apks versao final\` e raiz do repositório.
   - Faz backup do APK `-1.8.5.apk` anterior como `-1.8.4.apk` (em `dist-apks\` e na raiz) e grava `-1.8.5.apk` + nome sem versão. Para `PDV`, também espelha cópias adicionais com o prefixo `XiquimVargas-Caixa*.apk`.
   - *Observação de versionamento:* o script ainda rotula os arquivos com sufixo `1.8.5`, enquanto `mobile/seller-native/app/build.gradle` já está em `versionCode 8` / `versionName '1.8.6'`.

### 3.3 `.github/workflows/android.yml`

Workflow de CI ([android.yml](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/.github/workflows/android.yml)):
- **Gatilhos:** `workflow_dispatch` (manual) e `push` com filtro `paths: ['mobile/**']`.
- **Ambiente (`ubuntu-latest`):** `actions/checkout@v4`, `actions/setup-java@v4` (Temurin JDK `17`), `android-actions/setup-android@v3`, `gradle/actions/setup-gradle@v4`.
- **Passos de Build:** executa sequencialmente `gradle --no-daemon --max-workers=1 -p mobile/<app> assembleDebug` para `seller-native`, `driver-native`, `pdv-native` e `tower-native`.
- **Coleta e Upload:** copia os 4 `app-debug.apk` para `dist-apks/` nomeados com versão `1.8.3` (`XiquimVargas-Vendedor-1.8.3.apk`, `XiquimVargas-Motorista-1.8.3.apk`, `XiquimVargas-PDV-1.8.3.apk`, `XiquimVargas-TorreControle-1.8.3.apk`) e publica o artifact `xiquim-vargas-1.8.3-debug-apks` (`actions/upload-artifact@v4`).
- **Lacunas identificadas no workflow:**
  1. Não executa sincronização a partir de `public/` durante o CI (depende de os arquivos em `mobile/*/app/src/main/assets/www/` terem sido previamente commitados via `sync-mobile-assets.ps1` e só dispara em alterações sob `mobile/**`).
  2. Os nomes dos artefatos no CI ainda estão fixados em `1.8.3`, desatualizados em relação ao `build.gradle` (`1.8.5` / `1.8.6`).

### 3.4 Verificação Real de Paridade (SHA-256: `public/` vs. `mobile/*/app/src/main/assets/www/`)

Verificação executada via `Get-FileHash -Algorithm SHA256` em todos os 20 arquivos presentes em `public/` contra os respectivos diretórios `assets/www/` dos 4 aplicativos após o commit `v1.8.37` (Vitrine Aberta & Modo Visitante) e ajuste da altura do `.store-cover-hero`. **Resultado: paridade parcial (11/20 MATCH e 9/20 DIFF em cada um dos 4 apps; 0 ausentes).** Os ativos web raiz em `public/` (`role.js`, `styles.css` e `vendedor.html` na `v1.8.37`) foram alterados sem execução posterior de `scripts/sync-mobile-assets.ps1` (os espelhos em `mobile/*/app/src/main/assets/www/` ainda contêm versões anteriores, apesar de `role.js` em `assets/www/` possuir modificação local em `git status`).

| Arquivo Relativo | Tamanho (bytes) | SHA-256 (`public/`) | `tower` | `seller` | `pdv` | `driver` |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| `admin.html` | 985 | `E895E66694AEF0BBD80D046677FE31737FCD195E30815FC1194C0700C33D26F6` | DIFF | DIFF | DIFF | DIFF |
| `app.js` | 662902 | `9CDC28722771C01F2CDC5BA8F17908DABA986F6F2170A4B39954B3B6C20CBF07` | DIFF | DIFF | DIFF | DIFF |
| `loja.html` | 974 | `10B820792D8D247CA26C27135D8787A9B0ABD9399D5E8FE7A8CCB72C57B10233` | DIFF | DIFF | DIFF | DIFF |
| `motorista.html` | 969 | `40539D776A0639EADA31DFF5EC250CC87587D3B0A2CA22DA567280616F76A033` | DIFF | DIFF | DIFF | DIFF |
| `pdv.html` | 975 | `B63136326CC4D1868A69DFCBB80C52335AD8F2FA967415335C86B225BA941072` | DIFF | DIFF | DIFF | DIFF |
| `role.js` | 330981 | `4BA9110E18E8F0D33F5505C2A3E85FB3CD30670CF2F8C8D767144E88F5BCE481` | DIFF | DIFF | DIFF | DIFF |
| `styles.css` | 192263 | `EFC3464797CD6CA691298BAFB7F44F7DA52858256B7F9888593F6EDEBFEC7AE9` | DIFF | DIFF | DIFF | DIFF |
| `sw.js` | 2024 | `E04D365AAB20D948FC7FB2674691C67F23BD5FD8AE6302F09A56EB03F2063B2D` | DIFF | DIFF | DIFF | DIFF |
| `vendedor.html` | 1076 | `2E712BB40C671F319E43366B43A3F7966C13F3A62991584D4B2F62EAF6E27AF5` | DIFF | DIFF | DIFF | DIFF |
| `assets\brand\logo-admin.jpg` | 169301 | `5C6937F6E51875F6673E0A319130BD878532DB0E2D7427F6AB6F9A78E0CC5502` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-online.jpg` | 169301 | `5C6937F6E51875F6673E0A319130BD878532DB0E2D7427F6AB6F9A78E0CC5502` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-pdv.jpg` | 169301 | `5C6937F6E51875F6673E0A319130BD878532DB0E2D7427F6AB6F9A78E0CC5502` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-xiquim-vargas-dark.png` | 1726380 | `9DE1A9B79BC06662B55C30B15AB92EAB154CE58FFED562518A957ABF432F46F0` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-xiquim-vargas-original.jpg` | 169301 | `5C6937F6E51875F6673E0A319130BD878532DB0E2D7427F6AB6F9A78E0CC5502` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-xiquim-vargas-transparent.png` | 1726380 | `9DE1A9B79BC06662B55C30B15AB92EAB154CE58FFED562518A957ABF432F46F0` | MATCH | MATCH | MATCH | MATCH |
| `assets\brand\logo-xiquim-vargas.png` | 1726380 | `9DE1A9B79BC06662B55C30B15AB92EAB154CE58FFED562518A957ABF432F46F0` | MATCH | MATCH | MATCH | MATCH |
| `assets\institucional\01_Logo_Xiquim_Vargas_HD.png` | 1726380 | `9DE1A9B79BC06662B55C30B15AB92EAB154CE58FFED562518A957ABF432F46F0` | MATCH | MATCH | MATCH | MATCH |
| `assets\institucional\02_Horarios_de_Atendimento_HD.png` | 4625694 | `8C23132AA4DCA5ECE662D4B4DD8C703907071C01FED0AC1A619197D715E35FB4` | MATCH | MATCH | MATCH | MATCH |
| `assets\institucional\03_Nossa_Localizacao_Fachada_HD.png` | 7245412 | `FE107540DB5D77E7DB7397C583C4501DEC5E6EFF30036439753226628D7A2429` | MATCH | MATCH | MATCH | MATCH |
| `assets\institucional\04_Rotas_de_Entrega_Dias_HD.png` | 6744007 | `3DFC97FBC82ACB09131149FECFDE867DFB293A15D57AE4F8514FF832990F1EEB` | MATCH | MATCH | MATCH | MATCH |

### 3.5 Auditoria de Timestamps dos `.apk` em Disco vs. `public/`

Verificação executada em disco comparando o `LastWriteTime` de todos os **14** arquivos `.apk` existentes no repositório (`mobile/apks/`, `mobile/*/app/build/outputs/apk/debug/` e raiz; o diretório `dist-apks/` não existe neste workspace) com o `LastWriteTime` dos arquivos-fonte principais de `public/` após o commit `v1.8.37` e atualização do CSS da capa:
- `public/app.js`: `662902` bytes (`2026-12-06 22:57:36`)
- `public/role.js`: `330981` bytes (`2026-12-12 00:55:43`)
- `public/admin.html`: `985` bytes (`2026-12-12 01:40:03`)
- `public/loja.html`: `974` bytes (`2026-12-12 01:40:04`)
- `public/motorista.html`: `969` bytes (`2026-12-12 01:40:04`)
- `public/pdv.html`: `975` bytes (`2026-12-12 01:40:05`)
- `public/sw.js`: `2024` bytes (`2026-12-12 01:40:05`)
- `public/vendedor.html`: `1076` bytes (`2026-12-12 01:50:08`)
- `public/styles.css`: `192263` bytes (`2026-12-12 09:56:20` — referência mais recente em `public/`)

**Nota factual:** Os 4 APKs não foram recompilados nem tiveram `sync-mobile-assets.ps1` executado nos Blocos 0–6 nem na `v1.8.37`; todos os 14 binários `.apk` em disco permanecem com timestamp de `2026-12-04 16:13:xx`, estando portanto anteriores às alterações de `public/` (`2026-12-12 09:56:20`).

| Caminho do Arquivo `.apk` | Tamanho (bytes) | `LastWriteTime` | Status vs. `public/` (`2026-12-12 09:56:20`) |
| :--- | :---: | :---: | :--- |
| `mobile\apks\XiquimVargas-Caixa.apk` | 29547110 | `2026-12-04 16:13:39` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\apks\XiquimVargas-Motorista.apk` | 29547142 | `2026-12-04 16:13:58` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\apks\XiquimVargas-PDV.apk` | 29547110 | `2026-12-04 16:13:39` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\apks\XiquimVargas-TorreControle.apk` | 29547086 | `2026-12-04 16:13:03` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\apks\XiquimVargas-Vendedor.apk` | 29519387 | `2026-12-04 16:13:21` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\driver-native\app\build\outputs\apk\debug\app-debug.apk` | 29547142 | `2026-12-04 16:13:58` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\pdv-native\app\build\outputs\apk\debug\app-debug.apk` | 29547110 | `2026-12-04 16:13:39` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\seller-native\app\build\outputs\apk\debug\app-debug.apk` | 29519387 | `2026-12-04 16:13:21` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `mobile\tower-native\app\build\outputs\apk\debug\app-debug.apk` | 29547086 | `2026-12-04 16:13:03` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `XiquimVargas-Caixa.apk` | 29547110 | `2026-12-04 16:13:39` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `XiquimVargas-Motorista.apk` | 29547142 | `2026-12-04 16:13:58` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `XiquimVargas-PDV.apk` | 29547110 | `2026-12-04 16:13:39` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `XiquimVargas-TorreControle.apk` | 29547086 | `2026-12-04 16:13:03` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |
| `XiquimVargas-Vendedor.apk` | 29519387 | `2026-12-04 16:13:21` | `DESATUALIZADO (pré-Blocos 0–6 e pré-v1.8.37)` |

---

## 4. Suítes de Testes Automatizados

### 4.1 Configuração Global (`package.json`, `jest.config.js`, `cypress.config.js`)

- **Jest ([jest.config.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/jest.config.js)):** `testEnvironment: "<rootDir>/tests/isolated-environment.js"`, `coverageDirectory: "./coverage"`, `testMatch: ["**/tests/**/*.test.js"]`, `testTimeout: 20000`, `maxWorkers: 1` (execução serial com ESM via `npm run test:api`: `node --experimental-vm-modules ./node_modules/jest/bin/jest.js --coverage`).
- **Cypress ([cypress.config.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress.config.js)):** `baseUrl: "http://localhost:3000"`, `supportFile: false`, `video: false`, `screenshotOnRunFailure: false` (executado via `npm run test:ui`: semeia com `node scripts/seed-for-cypress.mjs`, sobe `server.js` e aguarda `http-get://localhost:3000/admin.html` antes de `cypress run`).

### 4.2 Inventário Completo de `tests/` (36 arquivos: 34 suítes Jest + 2 arquivos auxiliares)

#### Arquivos de Infraestrutura e Regressão Nativa (Node.js)

| Arquivo | Linhas | Objetivo e Fluxos Cobertos |
| :--- | :---: | :--- |
| [tests/isolated-environment.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/isolated-environment.js) | 19 | Custom `NodeEnvironment` do Jest: isola cada suíte criando um `STORAGE_DIR` exclusivo em `os.tmpdir()/xiquim-vargas-jest/<suite>-<uuid>`, definindo `NODE_ENV='test'` e `JWT_SECRET` de teste. |
| [tests/native-regression.mjs](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/native-regression.mjs) | 114 | Script standalone de regressão e segurança via `node:http` contra `server.js`: valida `GET /health` (200 + `uptime_seconds`), rejeição de backdoor em `POST /api/auth/login` (401), retorno limpo `404` em `GET /media/store-assets/<inexistente>` (`Mídia não encontrada`) e ausência de vazamento de stack trace em `POST /api/logistics/loading-list/orders-pdf` com payload vazio. |

#### Suítes Jest (`*.test.js` — 34 arquivos)

| Arquivo | Linhas | Casos (`test`/`it`) | Suíte (`describe`) | Objetivo e Fluxos Cobertos |
| :--- | :---: | :---: | :--- | :--- |
| [tests/accent_insensitive_search.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/accent_insensitive_search.test.js) | 106 | 2 | `Busca de Catálogo Sem Acentuação (Backend)` | Valida busca sem acento e case-insensitive em `GET /api/products?q=`, `GET /api/stock?q=`, `GET /api/seller/stock?q=` e `GET /api/dashboard/product-sales?q=` (nome, marca, descrição, categoria e SKU). |
| [tests/apply_bairros_schedule.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/apply_bairros_schedule.test.js) | 205 | 4 | `scripts/apply-bairros-schedule.mjs` | Testa o script de migração de bairros e cronograma semanal: modo `--dry-run` sem mutações, `--apply` normalizando 12 clientes preservando `vendedor_id`/`tabela_preco_*_id` e `delivery.city_bairros` (97 bairros) + `motorista_id`/`motorista_nome` nos 6 dias, idempotência na 2ª execução e `ROLLBACK` automático em caso de divergência na auto-validação. |
| [tests/auth.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/auth.test.js) | 54 | 3 | `Auth API` | Testa falha de login com senha incorreta (`401`), login bem-sucedido em `POST /api/auth/login` (`200` + JWT) e acesso a rota protegida `GET /api/users` com token Bearer válido. |
| [tests/catalog.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/catalog.test.js) | 55 | 2 | `Store/Catalog API` | Testa listagem geral (`GET /api/products`) e filtragem por query (`GET /api/products?q=Produto Teste`) autenticada. |
| [tests/catalog_pdf_export.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/catalog_pdf_export.test.js) | 345 | 3 | `Catalog PDF Export Engine` | Testa geração de PDF do catálogo em `GET /api/admin/export/catalog.pdf` e `GET /api/catalog/export.pdf`: sobrescrita do arquivo único `catalogo.pdf` removendo `catalogo-<timestamp>.pdf` legados; renderização (decodificando stream Win-1252) da seção `PROMOÇÃO` no topo sem duplicar em `DEMAIS PRODUTOS`; omissão de estoque/contagem e do rótulo `"esgotado"`; agrupamento por palavra-chave/prefixo; atualização dinâmica ao trocar/editar/inativar `mass_price_table_all`. |
| [tests/clients.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/clients.test.js) | 261 | 9 | `Clients API` | Testa listagem e criação de clientes (Admin e Seller), isolamento estrito de carteira entre vendedores (ocultando `CLIENTE-BALCAO`, clientes sem vendedor e de outros vendedores inclusive com `403` em `/profile`), filtro admin por `?vendedor_id=`, proteção contra exclusão de `CLIENTE-BALCAO`, bloqueio de exclusão por outro vendedor (`403`), exclusão pelo próprio vendedor, soft-delete lógico (`ativo=0`, sufixo `-EXCLUIDO-`) quando há pedidos concluídos e bloqueio (`400`) quando há pedidos pendentes. |
| [tests/crm.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/crm.test.js) | 109 | 4 | `CRM & Relacionamento API` | Testa `GET /api/crm/dashboard` (KPIs `summary` e classificação RFM `VIP`, `ATIVO`, `EM_RISCO`, `INATIVO`, `NOVO`), registro e listagem de interações (`POST`/`GET /api/clients/:id/interactions`) e escopo isolado da carteira quando consultado por usuário `seller`. |
| [tests/dashboard.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/dashboard.test.js) | 65 | 3 | `Dashboard API` | Testa `GET /api/dashboard` (admin: `pedidosHoje`, `faturamento`), `GET /api/seller/dashboard/monthly` (vendedor: `mes`, `pedidos`) e `GET /api/me`. |
| [tests/delivery_forecast.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/delivery_forecast.test.js) | 546 | 15 declarações (17 casos via `it.each` x3) | `src/timezone.js` e `src/delivery-forecast.js` | Valida funções puras de fuso de Brasília (`getBrasiliaParts`, `getBrasiliaIsoDate`, `getWeekdayFromIso`, `addDaysIso`), atendimento diário com corte às `11:00` (`10:00` sábado), rota fixa com corte às `14:00` do dia operacional anterior, match estrito de bairros, feriados manuais, helpers Zero-DDL em `pedidos.observacoes` e 97 bairros fallback. |
| [tests/direct_delivery_complete.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/direct_delivery_complete.test.js) | 174 | 4 | `Conclusão Direta na Lista de Carregamento (Sem Motorista)` | Testa `POST /api/logistics/loading-list` com 3 pedidos em `SEPARACAO`, validação de array vazio em `POST /api/logistics/orders/complete-direct` (`400`), conclusão direta em lote de 2 pedidos (passando a `CONCLUIDO`, baixando `quantidade_reservada` e registrando `SAIDA_VENDA`), mantendo o 3º pedido elegível para despacho normal em rota com motorista (`ROTA` -> `CONCLUIDO`). |
| [tests/fresh_install.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/fresh_install.test.js) | 52 | 1 | `Fresh install without bootstrap database` | Valida criação do banco `xiquim-vargas.db` do zero com schema atual (`quantidade_minima` presente, `limite_credito` ausente), fluxo de setup inicial (`/api/setup/status`, leitura de `setup-token.txt`, `POST /api/setup/initialize`), ausência de impersonation (`/api/admin/impersonate` -> `404`), bloqueio SSE anônimo (`204`/`401`) e emissão/consumo de ticket SSE (`/api/events/ticket` -> `/api/events?ticket=...`). |
| [tests/logistics.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/logistics.test.js) | 77 | 3 | `Logistics API` | Testa listagem de rotas (`GET /api/logistics/routes`), validação `400` ao gerar rota sem `pedido_ids` e gravação/leitura do cronograma semanal em `POST`/`GET /api/logistics/delivery-routes-config`. |
| [tests/logistics_extended.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/logistics_extended.test.js) | 187 | 5 | `Logistics Extended API` | Testa criação/listagem de `route-config`, vinculação vendedor-rota (`route-assignments`), `grouped-orders`, e fluxo completo de parada não concluída (`POST /api/logistics/orders/:id/fail`): retorno do pedido a `SEPARACAO`, desvinculação da rota, fechamento da rota (`CONCLUIDA`), registro em `pedido_retornos` + `GET /api/logistics/returned-orders`, preservação de reserva verificada via `GET /api/admin/reconcile` e reaparecimento em `grouped-orders`. |
| [tests/logistics_lifecycle_exhaustive.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/logistics_lifecycle_exhaustive.test.js) | 418 | 23 | `Exhaustive Logistics & Delivery Lifecycle Test Suite` | Ciclo completo de 23 operações (`OP 1` a `OP 23`): criação de pedidos `BALCAO`/`VENDEDOR`/`WEB`, transição para `SEPARACAO`, `grouped-orders`, `loading-list`, criação de rota, bloqueio `409` para pedido já em rota, upload de comprovante (`/proof`), entrega concluída (`/complete`), retorno (`/fail`) e `returned-orders`, conclusão da Rota 1 (`completed-routes`), re-roteirização na Rota 2 com outro motorista e gestão do cronograma semanal de 6 dias + 7º dia customizado e remoção. |
| [tests/mass_price_table_auto_assign.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/mass_price_table_auto_assign.test.js) | 252 | 5 | `Auto-Assign Mass Price Table (target ALL) for New Clients` | Valida gravação de `mass_price_table_all` ao aplicar tabela com `target: 'ALL'`, herança automática para novos clientes cadastrados pelo vendedor (`POST /api/clients`) e autocadastro web (`POST /api/store/register`), precedência de `tabela_preco_individual_id` VIP sobre massa, e limpeza automática da regra global ao inativar tabela (`ativo: 0`), limpar clientes (`DELETE /clients`) ou excluir tabela (`DELETE /:id`). |
| [tests/order_pdf_phone.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/order_pdf_phone.test.js) | 206 | 3 | `Order PDF Customer Phone Field` | Verifica presença do campo `Telefone:` nos PDFs A4 (`GET /api/orders/:id/pdf`), romaneio em lote (`POST /api/logistics/loading-list/orders-pdf`), cupom térmico (`BALCAO` -> `TELEFONE:`) e fallback `"Telefone: Não informado"` quando o cliente não possui telefone. |
| [tests/orders.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/orders.test.js) | 63 | 2 | `Orders API` | Testa listagem `GET /api/orders` e comportamento de `POST /api/orders` com lista de itens vazia. |
| [tests/orders_extended.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/orders_extended.test.js) | 174 | 12 | `Orders Extended API` | Testa rejeição atômica (`409`) de linhas duplicadas cuja soma excede o estoque sem reservar parcialmente; consolidação de linhas duplicadas somando quantidades para atingir faixa de preço mínimo da tabela; `BALCAO RETIRADA` nascendo `CONCLUIDO` com baixa direta; `BALCAO ENTREGA` nascendo `SEPARACAO` no grupo `BALCAO`; edição, mudança de status, detalhe, cancelamento, listagem de cancelados, conclusão sem foto e upload de comprovante PNG de 6 MiB com caminho relativo `proofs/...`. |
| [tests/pre_golive_hardening.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/pre_golive_hardening.test.js) | 407 | 6 | `Bloco 0: Pre-Go-Live Hardening` | Valida preservação de `pagamento_status` WEB no boot, isolamento estrito de SSE `orders_changed` por `_clientSub` para `web_client`, rate limit em `POST /api/store/register` (`429`), checagem de `ativo = 1` via `requireRole` em `/api/me`, `/api/products`, `/api/categories`, `/api/promotions` e `/storage/*`, restrição de `/api/price-tables/:id/details` para `admin` (`403` para demais), e arquivo temporário único em `loading-list/orders-pdf`. |
| [tests/price_table_dynamic_flows.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/price_table_dynamic_flows.test.js) | 277 | 3 | `Fluxos Dinâmicos: Novo Produto na Tabela e Edição de Preço / Qtd Mínima` | Testa em tempo real (com listeners SSE reais para vendedor e cliente web) a inclusão de novo produto na tabela global (`replace_all: true`) disparando `products_changed`/`prices_changed` e refletindo em `/api/products` e `POST /api/orders`; edição de preço e `quantidade_minima` recalculando pedidos abaixo/acima do mínimo; e herança automática da tabela `ALL` no catálogo demonstrativo de vendedor sem clientes. |
| [tests/price_tables.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/price_tables.test.js) | 150 | 8 | `Price Tables API` | CRUD de tabelas de preço (`/api/price-tables`), listagem de itens, dashboard de detalhes (`/details`), desvinculação individual de cliente, aplicação por grupo (`target: 'VENDEDOR'`), remoção de grupo (`/groups/vendedor`) e exclusão completa da tabela e itens. |
| [tests/realtime.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/realtime.test.js) | 108 | 6 | `Real-Time Synchronization (SSE & Broadcast)` | Testa geração de ticket SSE (`POST /api/events/ticket`) para todos os 5 perfis (`admin`, `driver`, `cashier`, `seller`, `web_client`), rejeição `401` sem autenticação e execução de `broadcastEvent()` para eventos de cada papel. |
| [tests/routing.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/routing.test.js) | 127 | 6 | `Logistics Routing Service` | Testa `optimizeEuclidean` (vizinho mais próximo), `optimizeWithOSRM` (ordenação por `waypoint_index` e fallback euclidiano em erro de rede com `fetch` mockado), `optimizeWithGoogleMaps` (`waypoint_order` e fallback em `REQUEST_DENIED`) e `calculateRouteSequence` (colocando pedidos sem coordenadas no final da rota). |
| [tests/seller_offline_bundle.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/seller_offline_bundle.test.js) | 389 | 3 | `GET /api/seller/offline-bundle` | Valida permissões (`401` anônimo, `403` para `driver`/`cashier`/`web_client`, `200` para `seller`/`admin`) e o payload completo do bundle offline: produtos ativos com `quantidade_disponivel` e promoções, categorias/subcategorias, somente tabelas ativas, `mass_price_table_id`, `client_price_tables` com precedência individual > massa e isolado à carteira do vendedor (ou todos no admin), e `pending_order_details` contendo apenas pedidos `PENDENTE` do próprio vendedor. |
| [tests/seller_offline_engine.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/seller_offline_engine.test.js) | 748 | 7 | `Motor Offline do Vendedor (public/role.js)` | Executa `public/role.js` em sandbox `vm` com `IndexedDB` e DOM simulados para validar: (1) pré-carga `refreshSellerOfflineBundle` + fallback local de produtos e cálculo de preço VIP/massa; (2) criação offline de pedido visível em `sellerOrders()` com `OFF-...`, meta completa e sem `Ver PDF`; (3) edição in-place sem `PUT` órfão, trava `_editingOfflineQueueId` durante `syncOfflineQueue()` e renovação condicional de `Idempotency-Key` em `ERROR`/`attempts > 0`; (4) preservação da fila em `401`/`403`; (5) marcação `ERROR` em `409`/`400` sem travar demais itens + `retryOfflineOrderSync`; (6) cancelamento local de `OFF-...` e consolidação in-place de `PUT` + cancelamento offline de pedido sincronizado; (7) lock `_isSyncingQueue` + `_resyncQueued` contra disparo duplo concorrente. |
| [tests/seller_order_geolocation.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/seller_order_geolocation.test.js) | 121 | 3 declarações (13 casos via `it.each` x11) | `Seller Order Geolocation (Backend Fail-Open + Static Frontend Guards)` | Valida persistência exata de `origem_lat`/`origem_lng` válidas em `POST /api/orders`, política Fail-Open (`201` com `NULL/NULL` no banco) para 11 casos de coordenadas inválidas (vazias, `(0,0)`, fora de faixa, booleanos, parciais, `NaN`), e guardas estáticos em `public/role.js` (ausência de `_currentSellerGeo`, `maximumAge: 0` em `getSellerOrderLocation` e chamada a `warmUpLocation` em `sellerNewOrder`). |
| [tests/seller_personal_routes.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/seller_personal_routes.test.js) | 210 | 5 | `Inversão de Rotas de Vendedor (Programação Pessoal + Monitoramento e Histórico)` | Testa `PUT`/`GET /api/seller/personal-route`, arquivamento automático de rotas anteriores com `ended_at` em `GET /api/admin/seller-routes/:id/history`, `PATCH /api/seller/personal-route/toggle` sem duplicar histórico, listagem consolidada em `GET /api/admin/seller-routes` e emissão SSE de `seller_routes_changed` apenas para Admin/Vendedor (sem disparar `routes_changed` para Motorista). |
| [tests/stock.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/stock.test.js) | 69 | 3 | `Stock API` | Testa listagem (`GET /api/stock`), ajuste manual de entrada (`POST /api/stock/:id`) e consulta de histórico (`GET /api/stock/:id/movements`). |
| [tests/store_public_catalog.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/store_public_catalog.test.js) | 480 | 5 | `Public Sanitized Store Catalog (GET /api/store/catalog)` | Valida acesso anônimo ao catálogo público (itens, categorias e subcategorias ativas ordenadas), allowlist estrita de 24 campos sanitizados omitindo `preco_custo` e saldos de estoque, normalização de `esgotado` (`0`/`1`), promoção vigente + busca sem acento `?q=`, precedência `target: 'WEB'` sobre `'ALL'` + limpeza automática em `ativo=0`/remoção do grupo `'web'`/`DELETE`, e fallback legado via `usuario_clientes` + sobrescrita por `ALL` posterior. |
| [tests/suppliers_inbound.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/suppliers_inbound.test.js) | 257 | 10 | `Suppliers and Inbound Receiving API` | Testa obrigatoriedade de `nome` no cadastro de fornecedores, criação e busca (`GET /api/suppliers`), associação N:N produto-fornecedor (`POST`/`GET /api/suppliers/:id/products` e `GET /api/products/:id/suppliers`), pedido de compra `PC-YYYY-NNNNNN` (`POST /api/purchases`), KPIs em `GET /api/inbound/summary`, recebimento na doca (`POST /api/purchases/:id/receive`) gerando `ENTRADA_COMPRA`, preservação da entrada manual cega (`POST /api/stock/:id`) e leitura por código de barras (`GET /api/inbound/barcode`) com erros `404` apropriados. |
| [tests/thermal_pdf_bematech.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/thermal_pdf_bematech.test.js) | 195 | 2 | `Bematech MP-4200 HS 80mm Continuous Thermal PDF` | Testa diretamente `makeOrderPdf()` (`src/pdf.js`) para cupom térmico contínuo de 80mm: estrutura PDF válida (`%PDF-`..`%%EOF`, `/Count 1`, fontes `Courier`/`Courier-Bold` 8.5pt, `MediaBox` largura `226.77pt` e altura dinâmica conforme itens) e quebra de linha estrita em até 40 colunas sem truncamento de cliente, telefone, endereço, itens, parcelas e observações. |
| [tests/users.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/users.test.js) | 18 | 1 | `Users API` | Verifica bloqueio `401` em `GET /api/users` sem autenticação. |
| [tests/users_crud.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/users_crud.test.js) | 86 | 4 | `Users CRUD API` | Testa criação (`POST /api/users`), listagem (`GET /api/users`), edição com desativação (`PUT /api/users/:id`) e exclusão (`DELETE /api/users/:id`) com verificação direta no SQLite. |
| [tests/web_expedition_and_forecast.test.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/tests/web_expedition_and_forecast.test.js) | 838 | 10 | `Bloco 2: Backend APIs, Previsão Pública, Configurações, Zero-DDL e Expedição Web + Alertas` | Testa `GET /api/delivery/forecast`, `GET /api/store-config` (com `delivery_rules`, `pickup`, `holidays_upcoming`), `POST`/`GET /api/logistics/delivery-routes-config`, `POST /api/orders` WEB (`ENTREGA` vs `RETIRADA`, `PICKUP_DISABLED`, `forecast_changed`, *fail-open*), `PUT /api/orders/:id` preservando previsão, `GET /api/logistics/web-expedition`, `GET /api/logistics/web-review-alerts`, `POST /api/logistics/orders/batch-approve-separation`, `POST /api/logistics/orders/:id/reschedule-forecast`, bloqueio de `RETIRADA` em `/api/logistics/routes` e limite `MAX_PDF_BATCH_SIZE = 50`. |

**Subtotal Jest (`tests/*.test.js`):** **185** blocos declarados (`183` chamadas `test`/`it` + `2` `it.each` com 11 e 3 cenários), totalizando **197 casos de teste executados** em 34 arquivos.

### 4.3 Inventário Completo de `cypress/e2e/` (7 arquivos E2E)

| Arquivo | Linhas | Casos (`it`) | Suíte (`describe`) | Objetivo e Fluxos Cobertos |
| :--- | :---: | :---: | :--- | :--- |
| [cypress/e2e/delivery_routes_cronograma.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/delivery_routes_cronograma.cy.js) | 68 | 1 | `Central de Rotas & Cronograma Semanal de Entregas (E2E)` | Login em `/admin.html`, navegação em Logística, acesso aos dashboards **Pedidos em rota** e **Pedidos que retornaram**, abertura da Central Única pelo botão navy **Ver / Configurar Cronograma Semanal**, inicialização da semana padrão (6 dias), seleção de bairro/motorista, salvamento do cronograma e alternância entre abas `1. Criar Rota & Expedição`, `2. Cronograma Semanal & Motoristas` e `3. Histórico de Rotas`. |
| [cypress/e2e/exhaustive_all_roles_audit.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/exhaustive_all_roles_audit.cy.js) | 641 | 5 | `Auditoria Funcional Exaustiva de Todos os 5 Roles (E2E)` | Auditoria E2E completa com interceptador global de `fetch` rejeitando qualquer HTTP `>= 500`: **(1) Admin (`admin.html`):** navega pelas 15 abas laterais, cria usuários `seller`/`cashier`/`driver`, CRUD categoria/subcategoria/produto + Custos & Lucro + Esgotado + PDF catálogo, movimentação/histórico/PDF de estoque, fornecedor + vínculo produto, cliente + edição + interação CRM + perfil, tabela de preço com qtd mínima + aplicação `ALL` + Detalhes, loja e IA; **(2) Vendedor (`vendedor.html`):** carteira + Saúde CRM, novo cliente, consulta de estoque, catálogo, Minhas Rotas, pedido aplicando faixa de qtd mínima e geração de PDF; **(3) Caixa/PDV (`pdv.html`):** bipagem por código de barras, busca por nome, aplicação de qtd mínima no carrinho, pagamento Dinheiro com troco, emissão `RETIRADA` (cupom PDF) e 2 pedidos `ENTREGA`; **(4) Admin Logística + Motorista (`motorista.html`):** lista de carregamento, Romaneio PDF + Pedidos PDF, geração de rota, login do motorista, envio de comprovante base64, conclusão da 1ª parada, ocorrência `Não concluída` na 2ª parada e consulta a `Rotas concluídas`; **(5) Cliente Web (`loja.html`):** no Modo Visitante, clica no botão `Cadastre-se` do cabeçalho (L568), realiza autocadastro B2B, vitrine, filtros e categorias/subcategorias, carrinho com 5 un, checkout online com modal de previsão de entrega, status/detalhe/PDF de pedidos, Sobre Nós e atualização de Perfil. |
| [cypress/e2e/login.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/login.cy.js) | 15 | 1 | `Login Flow` | Smoke test de carregamento de `/admin.html`, preenchimento de credenciais e redirecionamento para `#home`. |
| [cypress/e2e/price_tables.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/price_tables.cy.js) | 107 | 4 | `Price Tables & Modalities E2E` | Valida criação/configuração de tabela de preço com quantidade mínima e aplicação `ALL` no `admin.html`, seguida pela verificação de incremento de quantidade e cálculo de total/subtotal em `loja.html` (visitando `/loja.html` e clicando `Fazer Login` na L40 — nota factual: em `v1.8.37` o cabeçalho visitante exibe `Entrar` e `Cadastre-se`), `pdv.html` e `vendedor.html`. |
| [cypress/e2e/users.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/users.cy.js) | 50 | 2 | `Users Management` | Testa criação, edição e exclusão de usuários internos na aba `Usuários` em `admin.html`. |
| [cypress/e2e/web_store_expedition_and_cutoff.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/web_store_expedition_and_cutoff.cy.js) | 843 | 6 | `Loja Online, Previsão com Horário de Corte, Retirada, Feriados e Expedição Web (E2E)` | Valida E2E na Loja Online (via helper `storeLoginUi()` L112–124 que limpa `xv_token`/`xv_user` e aciona `Fazer Login` — com a mesma nota de entrada visitante de `v1.8.37`) e na Torre de Controle: previsão real com corte `11:00`/`14:00` e feriados na retirada, seletor Entrega vs Retirada, `PICKUP_DISABLED`, 4ª sub-aba `web_expedicao` (seleção, reagendamento, aprovação em lote, chunking > 50), calendário de feriados no cronograma, monitor proativo e guarda pré-expedição. |
| [cypress/e2e/web_store_visitor_flow.cy.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/cypress/e2e/web_store_visitor_flow.cy.js) | 0 | 0 | *(arquivo vazio em disco — 0 bytes)* | Arquivo criado no commit `0ee5323` (`v1.8.37`), atualmente com `0` bytes e `0` casos `it` implementados em disco. |

**Subtotal Cypress (`cypress/e2e/*.cy.js`):** **19** casos `it` declarados em 7 arquivos (6 suítes com testes + `web_store_visitor_flow.cy.js` com 0 bytes / 0 casos em disco).

**Total Consolidado de Casos de Teste (`tests/*.test.js` + `cypress/e2e/*.cy.js`):** **204** blocos declarados (`183` `test`/`it` Jest + `2` `it.each` Jest + `19` `it` Cypress), equivalentes a **216 casos de teste executados** (`197` Jest + `19` Cypress) em 41 arquivos de suíte (além de `tests/isolated-environment.js` e `tests/native-regression.mjs`, totalizando **43** arquivos em `tests/` + `cypress/e2e/`).
