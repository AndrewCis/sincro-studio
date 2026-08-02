import type { UiLanguage } from "./i18n.js";

export interface AzureUiCopy {
  generalTab: string;
  azureTab: string;
  azureDescription: string;
  authMethod: string;
  apiKeyMode: string;
  accountMode: string;
  region: string;
  regionHint: string;
  endpoint: string;
  endpointKeyHint: string;
  endpointAccountHint: string;
  speechKey: string;
  speechKeyPlaceholder: string;
  secretStored: string;
  containerSas: string;
  containerSasHint: string;
  tenantId: string;
  clientId: string;
  clientIdHint: string;
  ratePerHour: string;
  saveAndTest: string;
  saveAndConnect: string;
  testingConnection: string;
  connectingAccount: string;
  disconnectAzure: string;
  azureReady: string;
  azureNeedsSetup: string;
  configureAzure: string;
  deviceCodeTitle: string;
  deviceCodeHint: string;
  openMicrosoft: string;
  cloudPrivacyTitle: string;
  cloudPrivacyBody: string;
  audioUploadedTemporarily: string;
  previewTextLabel: string;
  previewExplanation: string;
  restoreExample: string;
}

const en: AzureUiCopy = {
  generalTab: "General", azureTab: "Azure Speech", azureDescription: "Optional cloud transcription. Sincro Studio only enables it after you connect and verify your own Azure resource.",
  authMethod: "Authentication", apiKeyMode: "API key", accountMode: "Microsoft account", region: "Speech region", regionHint: "For example: eastus or westeurope.",
  endpoint: "Speech endpoint", endpointKeyHint: "Optional with an API key; overrides the regional endpoint.", endpointAccountHint: "Required for an account connection. Use the resource custom subdomain.",
  speechKey: "Speech resource key", speechKeyPlaceholder: "Paste a new key", secretStored: "A protected value is already stored. Leave blank to keep it.",
  containerSas: "Temporary Blob container SAS URL", containerSasHint: "Batch Transcription needs a private container with create, write, read, list and delete permissions. The temporary WAV is deleted after the job.",
  tenantId: "Tenant ID", clientId: "Application Client ID", clientIdHint: "Client ID of a Microsoft Entra desktop app registration with device-code flow enabled.",
  ratePerHour: "Estimated USD per audio hour", saveAndTest: "Save and test", saveAndConnect: "Save and sign in", testingConnection: "Testing connection…",
  connectingAccount: "Waiting for Microsoft sign-in…", disconnectAzure: "Disconnect Azure", azureReady: "Connected", azureNeedsSetup: "Connection required", configureAzure: "Configure",
  deviceCodeTitle: "Complete Microsoft sign-in", deviceCodeHint: "The browser has been opened. Enter this code if Microsoft asks for it.", openMicrosoft: "Open Microsoft sign-in",
  cloudPrivacyTitle: "Cloud processing selected", cloudPrivacyBody: "The selected audio is temporarily sent to your Azure resource.", audioUploadedTemporarily: "Temporary upload · estimated Azure cost",
  previewTextLabel: "Editable preview text", previewExplanation: "This is how the editable text above will look in the SRT with the selected character and line limits.", restoreExample: "Restore example"
};

const es: AzureUiCopy = {
  generalTab: "General", azureTab: "Azure Speech", azureDescription: "Transcripción opcional en la nube. Sincro Studio solo la habilita después de conectar y verificar tu propio recurso de Azure.",
  authMethod: "Autenticación", apiKeyMode: "Clave de API", accountMode: "Cuenta Microsoft", region: "Región de Speech", regionHint: "Por ejemplo: eastus o westeurope.",
  endpoint: "Endpoint de Speech", endpointKeyHint: "Opcional con clave de API; reemplaza el endpoint regional.", endpointAccountHint: "Obligatorio para cuenta. Usa el subdominio personalizado del recurso.",
  speechKey: "Clave del recurso Speech", speechKeyPlaceholder: "Pega una clave nueva", secretStored: "Ya hay un valor protegido. Déjalo vacío para conservarlo.",
  containerSas: "URL SAS del contenedor Blob temporal", containerSasHint: "Batch Transcription necesita un contenedor privado con permisos de crear, escribir, leer, listar y borrar. El WAV temporal se elimina al terminar.",
  tenantId: "Tenant ID", clientId: "Client ID de la aplicación", clientIdHint: "Client ID de un registro de aplicación de escritorio en Microsoft Entra con device code habilitado.",
  ratePerHour: "USD estimados por hora de audio", saveAndTest: "Guardar y probar", saveAndConnect: "Guardar e iniciar sesión", testingConnection: "Probando conexión…",
  connectingAccount: "Esperando el inicio de sesión de Microsoft…", disconnectAzure: "Desconectar Azure", azureReady: "Conectado", azureNeedsSetup: "Requiere conexión", configureAzure: "Configurar",
  deviceCodeTitle: "Completa el inicio de sesión", deviceCodeHint: "El navegador se abrió. Introduce este código si Microsoft lo solicita.", openMicrosoft: "Abrir inicio de sesión de Microsoft",
  cloudPrivacyTitle: "Procesamiento en la nube seleccionado", cloudPrivacyBody: "El audio seleccionado se envía temporalmente a tu recurso de Azure.", audioUploadedTemporarily: "Carga temporal · coste Azure estimado",
  previewTextLabel: "Texto editable de la vista previa", previewExplanation: "Así se verá en el SRT el texto editable de arriba con los límites de caracteres y líneas seleccionados.", restoreExample: "Restaurar ejemplo"
};

const de: AzureUiCopy = {
  generalTab: "Allgemein", azureTab: "Azure Speech", azureDescription: "Optionale Cloud-Transkription. Sie wird erst nach Verbindung und Prüfung deiner Azure-Ressource aktiviert.",
  authMethod: "Authentifizierung", apiKeyMode: "API-Schlüssel", accountMode: "Microsoft-Konto", region: "Speech-Region", regionHint: "Zum Beispiel: eastus oder westeurope.",
  endpoint: "Speech-Endpunkt", endpointKeyHint: "Mit API-Schlüssel optional; ersetzt den regionalen Endpunkt.", endpointAccountHint: "Für ein Konto erforderlich. Nutze die benutzerdefinierte Subdomain.",
  speechKey: "Speech-Ressourcenschlüssel", speechKeyPlaceholder: "Neuen Schlüssel einfügen", secretStored: "Ein geschützter Wert ist gespeichert. Leer lassen, um ihn zu behalten.",
  containerSas: "SAS-URL des temporären Blob-Containers", containerSasHint: "Batch Transcription benötigt Erstellen-, Schreiben-, Lesen-, Listen- und Löschrechte. Die WAV-Datei wird danach gelöscht.",
  tenantId: "Mandanten-ID", clientId: "Client-ID der Anwendung", clientIdHint: "Client-ID einer Microsoft-Entra-Desktopanwendung mit Gerätecodefluss.",
  ratePerHour: "Geschätzte USD pro Audiostunde", saveAndTest: "Speichern und testen", saveAndConnect: "Speichern und anmelden", testingConnection: "Verbindung wird geprüft…",
  connectingAccount: "Warte auf Microsoft-Anmeldung…", disconnectAzure: "Azure trennen", azureReady: "Verbunden", azureNeedsSetup: "Verbindung erforderlich", configureAzure: "Konfigurieren",
  deviceCodeTitle: "Microsoft-Anmeldung abschließen", deviceCodeHint: "Der Browser wurde geöffnet. Gib bei Aufforderung diesen Code ein.", openMicrosoft: "Microsoft-Anmeldung öffnen",
  cloudPrivacyTitle: "Cloud-Verarbeitung ausgewählt", cloudPrivacyBody: "Das ausgewählte Audio wird vorübergehend an deine Azure-Ressource gesendet.", audioUploadedTemporarily: "Temporärer Upload · geschätzte Azure-Kosten",
  previewTextLabel: "Bearbeitbarer Vorschautext", previewExplanation: "So erscheint der bearbeitbare Text oben in der SRT mit den gewählten Zeichen- und Zeilenlimits.", restoreExample: "Beispiel wiederherstellen"
};

const fr: AzureUiCopy = {
  generalTab: "Général", azureTab: "Azure Speech", azureDescription: "Transcription cloud facultative, activée seulement après connexion et vérification de votre ressource Azure.",
  authMethod: "Authentification", apiKeyMode: "Clé API", accountMode: "Compte Microsoft", region: "Région Speech", regionHint: "Par exemple : eastus ou westeurope.",
  endpoint: "Endpoint Speech", endpointKeyHint: "Facultatif avec une clé API ; remplace l’endpoint régional.", endpointAccountHint: "Obligatoire avec un compte. Utilisez le sous-domaine personnalisé.",
  speechKey: "Clé de la ressource Speech", speechKeyPlaceholder: "Coller une nouvelle clé", secretStored: "Une valeur protégée est déjà stockée. Laissez vide pour la conserver.",
  containerSas: "URL SAS du conteneur Blob temporaire", containerSasHint: "Batch Transcription nécessite les droits créer, écrire, lire, lister et supprimer. Le WAV temporaire est ensuite supprimé.",
  tenantId: "ID du tenant", clientId: "Client ID de l’application", clientIdHint: "Client ID d’une application de bureau Microsoft Entra avec le flux device code activé.",
  ratePerHour: "USD estimés par heure audio", saveAndTest: "Enregistrer et tester", saveAndConnect: "Enregistrer et se connecter", testingConnection: "Test de la connexion…",
  connectingAccount: "Attente de la connexion Microsoft…", disconnectAzure: "Déconnecter Azure", azureReady: "Connecté", azureNeedsSetup: "Connexion requise", configureAzure: "Configurer",
  deviceCodeTitle: "Terminer la connexion Microsoft", deviceCodeHint: "Le navigateur est ouvert. Saisissez ce code si Microsoft le demande.", openMicrosoft: "Ouvrir la connexion Microsoft",
  cloudPrivacyTitle: "Traitement cloud sélectionné", cloudPrivacyBody: "L’audio sélectionné est envoyé temporairement à votre ressource Azure.", audioUploadedTemporarily: "Envoi temporaire · coût Azure estimé",
  previewTextLabel: "Texte d’aperçu modifiable", previewExplanation: "Voici comment le texte modifiable ci-dessus apparaîtra dans le SRT avec les limites choisies.", restoreExample: "Restaurer l’exemple"
};

const it: AzureUiCopy = {
  generalTab: "Generale", azureTab: "Azure Speech", azureDescription: "Trascrizione cloud facoltativa, attiva solo dopo la connessione e la verifica della tua risorsa Azure.",
  authMethod: "Autenticazione", apiKeyMode: "Chiave API", accountMode: "Account Microsoft", region: "Area Speech", regionHint: "Ad esempio: eastus o westeurope.",
  endpoint: "Endpoint Speech", endpointKeyHint: "Facoltativo con chiave API; sostituisce l’endpoint regionale.", endpointAccountHint: "Obbligatorio con account. Usa il sottodominio personalizzato.",
  speechKey: "Chiave della risorsa Speech", speechKeyPlaceholder: "Incolla una nuova chiave", secretStored: "È già memorizzato un valore protetto. Lascia vuoto per conservarlo.",
  containerSas: "URL SAS del contenitore Blob temporaneo", containerSasHint: "Batch Transcription richiede permessi di creazione, scrittura, lettura, elenco ed eliminazione. Il WAV temporaneo viene poi eliminato.",
  tenantId: "Tenant ID", clientId: "Client ID dell’applicazione", clientIdHint: "Client ID di un’app desktop Microsoft Entra con flusso device code abilitato.",
  ratePerHour: "USD stimati per ora audio", saveAndTest: "Salva e verifica", saveAndConnect: "Salva e accedi", testingConnection: "Verifica connessione…",
  connectingAccount: "In attesa dell’accesso Microsoft…", disconnectAzure: "Disconnetti Azure", azureReady: "Connesso", azureNeedsSetup: "Connessione richiesta", configureAzure: "Configura",
  deviceCodeTitle: "Completa l’accesso Microsoft", deviceCodeHint: "Il browser è stato aperto. Inserisci questo codice se richiesto.", openMicrosoft: "Apri accesso Microsoft",
  cloudPrivacyTitle: "Elaborazione cloud selezionata", cloudPrivacyBody: "L’audio selezionato viene inviato temporaneamente alla tua risorsa Azure.", audioUploadedTemporarily: "Caricamento temporaneo · costo Azure stimato",
  previewTextLabel: "Testo di anteprima modificabile", previewExplanation: "Così apparirà nell’SRT il testo modificabile sopra con i limiti selezionati.", restoreExample: "Ripristina esempio"
};

const pt: AzureUiCopy = {
  generalTab: "Geral", azureTab: "Azure Speech", azureDescription: "Transcrição opcional na nuvem, habilitada somente após conectar e verificar seu recurso Azure.",
  authMethod: "Autenticação", apiKeyMode: "Chave de API", accountMode: "Conta Microsoft", region: "Região do Speech", regionHint: "Por exemplo: eastus ou westeurope.",
  endpoint: "Endpoint do Speech", endpointKeyHint: "Opcional com chave de API; substitui o endpoint regional.", endpointAccountHint: "Obrigatório com conta. Use o subdomínio personalizado.",
  speechKey: "Chave do recurso Speech", speechKeyPlaceholder: "Cole uma nova chave", secretStored: "Já existe um valor protegido. Deixe em branco para mantê-lo.",
  containerSas: "URL SAS do contêiner Blob temporário", containerSasHint: "Batch Transcription requer permissões de criar, gravar, ler, listar e excluir. O WAV temporário é apagado depois.",
  tenantId: "Tenant ID", clientId: "Client ID do aplicativo", clientIdHint: "Client ID de um aplicativo desktop Microsoft Entra com fluxo device code habilitado.",
  ratePerHour: "USD estimados por hora de áudio", saveAndTest: "Salvar e testar", saveAndConnect: "Salvar e entrar", testingConnection: "Testando conexão…",
  connectingAccount: "Aguardando login da Microsoft…", disconnectAzure: "Desconectar Azure", azureReady: "Conectado", azureNeedsSetup: "Conexão necessária", configureAzure: "Configurar",
  deviceCodeTitle: "Conclua o login da Microsoft", deviceCodeHint: "O navegador foi aberto. Digite este código se solicitado.", openMicrosoft: "Abrir login da Microsoft",
  cloudPrivacyTitle: "Processamento na nuvem selecionado", cloudPrivacyBody: "O áudio selecionado é enviado temporariamente ao seu recurso Azure.", audioUploadedTemporarily: "Upload temporário · custo Azure estimado",
  previewTextLabel: "Texto de prévia editável", previewExplanation: "Assim o texto editável acima aparecerá no SRT com os limites selecionados.", restoreExample: "Restaurar exemplo"
};

const ja: AzureUiCopy = {
  generalTab: "一般", azureTab: "Azure Speech", azureDescription: "任意のクラウド文字起こしです。Azureリソースへの接続と検証後にのみ有効になります。",
  authMethod: "認証", apiKeyMode: "APIキー", accountMode: "Microsoftアカウント", region: "Speechリージョン", regionHint: "例：eastus、westeurope。",
  endpoint: "Speechエンドポイント", endpointKeyHint: "APIキーでは任意。リージョンエンドポイントより優先されます。", endpointAccountHint: "アカウント接続では必須。リソースのカスタムサブドメインを使用します。",
  speechKey: "Speechリソースキー", speechKeyPlaceholder: "新しいキーを貼り付け", secretStored: "保護された値が保存済みです。維持するには空欄にします。",
  containerSas: "一時BlobコンテナーのSAS URL", containerSasHint: "作成、書込、読取、一覧、削除の権限が必要です。一時WAVは処理後に削除されます。",
  tenantId: "テナントID", clientId: "アプリケーションのClient ID", clientIdHint: "デバイスコードフローを有効にしたMicrosoft EntraデスクトップアプリのClient ID。",
  ratePerHour: "音声1時間あたりの推定USD", saveAndTest: "保存してテスト", saveAndConnect: "保存してサインイン", testingConnection: "接続をテスト中…",
  connectingAccount: "Microsoftサインイン待機中…", disconnectAzure: "Azureを切断", azureReady: "接続済み", azureNeedsSetup: "接続が必要", configureAzure: "設定",
  deviceCodeTitle: "Microsoftサインインを完了", deviceCodeHint: "ブラウザーを開きました。求められた場合はこのコードを入力してください。", openMicrosoft: "Microsoftサインインを開く",
  cloudPrivacyTitle: "クラウド処理を選択中", cloudPrivacyBody: "選択した音声は一時的にAzureリソースへ送信されます。", audioUploadedTemporarily: "一時アップロード · Azure推定費用",
  previewTextLabel: "編集可能なプレビューテキスト", previewExplanation: "上の編集可能なテキストが、選択した文字数と行数でSRTに表示される例です。", restoreExample: "例を復元"
};

const ko: AzureUiCopy = {
  generalTab: "일반", azureTab: "Azure Speech", azureDescription: "선택적 클라우드 전사입니다. Azure 리소스를 연결하고 검증한 후에만 활성화됩니다.",
  authMethod: "인증", apiKeyMode: "API 키", accountMode: "Microsoft 계정", region: "Speech 지역", regionHint: "예: eastus 또는 westeurope.",
  endpoint: "Speech 엔드포인트", endpointKeyHint: "API 키 사용 시 선택 사항이며 지역 엔드포인트보다 우선합니다.", endpointAccountHint: "계정 연결에는 필수입니다. 리소스의 사용자 지정 하위 도메인을 사용하세요.",
  speechKey: "Speech 리소스 키", speechKeyPlaceholder: "새 키 붙여넣기", secretStored: "보호된 값이 저장되어 있습니다. 유지하려면 비워 두세요.",
  containerSas: "임시 Blob 컨테이너 SAS URL", containerSasHint: "만들기, 쓰기, 읽기, 목록, 삭제 권한이 필요합니다. 임시 WAV는 작업 후 삭제됩니다.",
  tenantId: "테넌트 ID", clientId: "애플리케이션 Client ID", clientIdHint: "디바이스 코드 흐름이 활성화된 Microsoft Entra 데스크톱 앱의 Client ID입니다.",
  ratePerHour: "오디오 시간당 예상 USD", saveAndTest: "저장 및 테스트", saveAndConnect: "저장 및 로그인", testingConnection: "연결 테스트 중…",
  connectingAccount: "Microsoft 로그인 대기 중…", disconnectAzure: "Azure 연결 해제", azureReady: "연결됨", azureNeedsSetup: "연결 필요", configureAzure: "설정",
  deviceCodeTitle: "Microsoft 로그인 완료", deviceCodeHint: "브라우저를 열었습니다. 요청하면 이 코드를 입력하세요.", openMicrosoft: "Microsoft 로그인 열기",
  cloudPrivacyTitle: "클라우드 처리 선택됨", cloudPrivacyBody: "선택한 오디오는 Azure 리소스로 임시 전송됩니다.", audioUploadedTemporarily: "임시 업로드 · 예상 Azure 비용",
  previewTextLabel: "편집 가능한 미리보기 텍스트", previewExplanation: "위의 편집 가능한 텍스트가 선택한 글자 및 줄 제한으로 SRT에 표시되는 모습입니다.", restoreExample: "예시 복원"
};

const zh: AzureUiCopy = {
  generalTab: "常规", azureTab: "Azure Speech", azureDescription: "可选云端转录。只有连接并验证你自己的Azure资源后才会启用。",
  authMethod: "身份验证", apiKeyMode: "API密钥", accountMode: "Microsoft账户", region: "Speech区域", regionHint: "例如：eastus或westeurope。",
  endpoint: "Speech终结点", endpointKeyHint: "使用API密钥时可选；会覆盖区域终结点。", endpointAccountHint: "账户连接必填。请使用资源的自定义子域。",
  speechKey: "Speech资源密钥", speechKeyPlaceholder: "粘贴新密钥", secretStored: "已存储受保护的值。留空即可保留。",
  containerSas: "临时Blob容器SAS URL", containerSasHint: "需要创建、写入、读取、列出和删除权限。临时WAV会在任务后删除。",
  tenantId: "租户ID", clientId: "应用程序Client ID", clientIdHint: "启用了设备代码流的Microsoft Entra桌面应用Client ID。",
  ratePerHour: "每音频小时预计美元", saveAndTest: "保存并测试", saveAndConnect: "保存并登录", testingConnection: "正在测试连接…",
  connectingAccount: "正在等待Microsoft登录…", disconnectAzure: "断开Azure", azureReady: "已连接", azureNeedsSetup: "需要连接", configureAzure: "配置",
  deviceCodeTitle: "完成Microsoft登录", deviceCodeHint: "浏览器已打开。如Microsoft要求，请输入此代码。", openMicrosoft: "打开Microsoft登录",
  cloudPrivacyTitle: "已选择云端处理", cloudPrivacyBody: "所选音频会临时发送到你的Azure资源。", audioUploadedTemporarily: "临时上传 · Azure预计费用",
  previewTextLabel: "可编辑的预览文本", previewExplanation: "上方可编辑文本将按所选字符数和行数限制显示在SRT中。", restoreExample: "恢复示例"
};

export const AZURE_UI_COPY: Record<UiLanguage, AzureUiCopy> = { en, es, de, fr, it, pt, ja, ko, zh };
