import type { DesktopErrorCode } from "../../desktop/src/errors.js";
import type { UiLanguage } from "./i18n.js";

/**
 * Lo que el usuario lee cuando algo falla, en su idioma.
 *
 * El proceso principal y los workers hablan español: sus mensajes van al registro del trabajo y al
 * informe de diagnóstico, que es lo que lee quien da soporte, y ahí un idioma fijo es una ventaja.
 * Lo que cruza el puente es un **código**, y la traducción vive aquí, que es el único sitio que sabe
 * en qué idioma habla esta persona.
 *
 * Un texto de error tiene dos trabajos y los dos importan: **decir qué pasó** y **decir qué hacer**.
 * Por eso casi todos llevan una segunda frase; un error que sólo nombra el problema deja al usuario
 * exactamente donde estaba.
 */
export type ErrorUiCopy = Record<DesktopErrorCode, string>;

const en: ErrorUiCopy = {
  engine_missing: "No local engine on this computer. Install it from Settings → Models.",
  gpu_memory_exhausted: "The accelerator ran out of memory while transcribing, even after shrinking the chunk. Close what else is using the GPU and try again.",
  alignment_memory_exhausted: "The accelerator ran out of memory while aligning. The transcription of that block is complete; a smaller chunk would not help.",
  host_memory_exhausted: "This computer ran out of RAM, not the accelerator. Close other applications and try again.",
  translation_oom: "The accelerator ran out of memory while translating. Choose the fast profile or free up the GPU.",
  quantization_unavailable: "The quantized translation model needs an NVIDIA GPU. Choose the fast profile.",
  azure_account_missing: "Connect your Azure account before using this engine.",
  azure_not_configured: "Set up and test the Azure connection before processing.",
  secure_storage_unavailable: "This system offers no secure storage, so credentials cannot be saved here.",
  link_not_https: "Paste an HTTPS link to a video.",
  link_has_credentials: "The link carries a user and password inside. Remove them and paste it again.",
  link_unresolvable: "The link's site could not be resolved. Check the address and your connection.",
  link_private_network: "The link points to a private network address and cannot be downloaded.",
  link_no_media: "The link produced no media file.",
  job_already_running: "A job is already running. Wait for it to finish or cancel it.",
  no_deliverable_selected: "Select at least one deliverable.",
  professional_needs_srt: "Professional formats are written from the SRT: tick that one too.",
  professional_without_srt: "Professional formats are written from the SRT, and this job does not deliver one.",
  source_changed_during_export: "The source media changed while exporting. Nothing was overwritten; run the export again.",
  conform_same_file: "The new version is the same file you are reviewing.",
  conform_no_cues: "There are no subtitles to move.",
  conform_too_long: "The cut is too long to compare."
};

const es: ErrorUiCopy = {
  engine_missing: "No se encontró el motor local en este equipo. Instálalo desde Configuración → Modelos.",
  gpu_memory_exhausted: "El acelerador se quedó sin memoria al transcribir, incluso reduciendo el fragmento. Cierra lo que esté usando la GPU y vuelve a intentarlo.",
  alignment_memory_exhausted: "El acelerador se quedó sin memoria al alinear. La transcripción de ese bloque está completa; reducir el fragmento no ayudaría.",
  host_memory_exhausted: "Se quedó sin RAM este equipo, no el acelerador. Cierra otras aplicaciones y vuelve a intentarlo.",
  translation_oom: "El acelerador se quedó sin memoria al traducir. Elige el perfil rápido o libera la GPU.",
  quantization_unavailable: "El modelo de traducción cuantizado necesita una GPU NVIDIA. Elige el perfil rápido.",
  azure_account_missing: "Conecta tu cuenta de Azure antes de usar este motor.",
  azure_not_configured: "Configura y prueba la conexión con Azure antes de procesar.",
  secure_storage_unavailable: "Este sistema no ofrece almacenamiento seguro, así que aquí no se pueden guardar credenciales.",
  link_not_https: "Pega un enlace HTTPS de un video.",
  link_has_credentials: "El enlace lleva un usuario y una contraseña dentro. Quítalos y vuelve a pegarlo.",
  link_unresolvable: "No se pudo resolver el sitio del enlace. Revisa la dirección y tu conexión.",
  link_private_network: "El enlace apunta a una dirección de red privada y no se puede descargar.",
  link_no_media: "El enlace no produjo un archivo multimedia.",
  job_already_running: "Ya hay un trabajo en curso. Espera a que termine o cancélalo.",
  no_deliverable_selected: "Selecciona al menos un entregable.",
  professional_needs_srt: "Los formatos profesionales se escriben a partir del SRT: márcalo también.",
  professional_without_srt: "Los formatos profesionales se escriben a partir del SRT, y este trabajo no lo entrega.",
  source_changed_during_export: "El medio original cambió durante la exportación. No se sobrescribió nada; vuelve a exportar.",
  conform_same_file: "La versión nueva es el mismo archivo que se está revisando.",
  conform_no_cues: "No hay subtítulos que trasladar.",
  conform_too_long: "El corte es demasiado largo para compararlo."
};

const de: ErrorUiCopy = {
  engine_missing: "Auf diesem Computer ist keine lokale Engine installiert. Installiere sie unter Einstellungen → Modelle.",
  gpu_memory_exhausted: "Dem Beschleuniger ging beim Transkribieren der Speicher aus, selbst mit kleineren Blöcken. Schließe, was sonst die GPU nutzt, und versuche es erneut.",
  alignment_memory_exhausted: "Dem Beschleuniger ging beim Ausrichten der Speicher aus. Die Transkription dieses Blocks ist vollständig; ein kleinerer Block würde nicht helfen.",
  host_memory_exhausted: "Diesem Computer ging der Arbeitsspeicher aus, nicht dem Beschleuniger. Schließe andere Anwendungen und versuche es erneut.",
  translation_oom: "Dem Beschleuniger ging beim Übersetzen der Speicher aus. Wähle das schnelle Profil oder gib die GPU frei.",
  quantization_unavailable: "Das quantisierte Übersetzungsmodell braucht eine NVIDIA-GPU. Wähle das schnelle Profil.",
  azure_account_missing: "Verbinde dein Azure-Konto, bevor du diese Engine nutzt.",
  azure_not_configured: "Richte die Azure-Verbindung ein und teste sie, bevor du verarbeitest.",
  secure_storage_unavailable: "Dieses System bietet keinen sicheren Speicher, daher können hier keine Zugangsdaten abgelegt werden.",
  link_not_https: "Füge einen HTTPS-Link zu einem Video ein.",
  link_has_credentials: "Der Link enthält Benutzername und Passwort. Entferne sie und füge ihn erneut ein.",
  link_unresolvable: "Die Adresse des Links ließ sich nicht auflösen. Prüfe die Adresse und deine Verbindung.",
  link_private_network: "Der Link zeigt auf eine Adresse im privaten Netz und kann nicht geladen werden.",
  link_no_media: "Der Link hat keine Mediendatei geliefert.",
  job_already_running: "Es läuft bereits ein Auftrag. Warte, bis er fertig ist, oder brich ihn ab.",
  no_deliverable_selected: "Wähle mindestens ein Ergebnis aus.",
  professional_needs_srt: "Profiformate werden aus der SRT geschrieben: hake sie ebenfalls an.",
  professional_without_srt: "Profiformate werden aus der SRT geschrieben, und dieser Auftrag liefert keine.",
  source_changed_during_export: "Das Ausgangsmedium hat sich während des Exports geändert. Es wurde nichts überschrieben; exportiere noch einmal.",
  conform_same_file: "Die neue Fassung ist dieselbe Datei, die du gerade prüfst.",
  conform_no_cues: "Es gibt keine Untertitel zum Übertragen.",
  conform_too_long: "Der Schnitt ist zu lang für einen Vergleich."
};

const fr: ErrorUiCopy = {
  engine_missing: "Aucun moteur local sur cet ordinateur. Installe-le depuis Paramètres → Modèles.",
  gpu_memory_exhausted: "L'accélérateur a manqué de mémoire pendant la transcription, même en réduisant le bloc. Ferme ce qui utilise le GPU et réessaie.",
  alignment_memory_exhausted: "L'accélérateur a manqué de mémoire pendant l'alignement. La transcription de ce bloc est complète ; un bloc plus petit n'y changerait rien.",
  host_memory_exhausted: "C'est la mémoire vive de cet ordinateur qui a manqué, pas celle de l'accélérateur. Ferme d'autres applications et réessaie.",
  translation_oom: "L'accélérateur a manqué de mémoire pendant la traduction. Choisis le profil rapide ou libère le GPU.",
  quantization_unavailable: "Le modèle de traduction quantifié exige un GPU NVIDIA. Choisis le profil rapide.",
  azure_account_missing: "Connecte ton compte Azure avant d'utiliser ce moteur.",
  azure_not_configured: "Configure et teste la connexion Azure avant de lancer le traitement.",
  secure_storage_unavailable: "Ce système ne propose pas de stockage sécurisé ; les identifiants ne peuvent pas y être enregistrés.",
  link_not_https: "Colle un lien HTTPS vers une vidéo.",
  link_has_credentials: "Le lien contient un identifiant et un mot de passe. Retire-les et colle-le à nouveau.",
  link_unresolvable: "Le site du lien n'a pas pu être résolu. Vérifie l'adresse et ta connexion.",
  link_private_network: "Le lien pointe vers une adresse d'un réseau privé et ne peut pas être téléchargé.",
  link_no_media: "Le lien n'a produit aucun fichier multimédia.",
  job_already_running: "Un travail est déjà en cours. Attends qu'il se termine ou annule-le.",
  no_deliverable_selected: "Sélectionne au moins un livrable.",
  professional_needs_srt: "Les formats professionnels s'écrivent à partir du SRT : coche-le aussi.",
  professional_without_srt: "Les formats professionnels s'écrivent à partir du SRT, et ce travail n'en livre pas.",
  source_changed_during_export: "Le média source a changé pendant l'export. Rien n'a été écrasé ; relance l'export.",
  conform_same_file: "La nouvelle version est le fichier que tu es en train de réviser.",
  conform_no_cues: "Il n'y a aucun sous-titre à déplacer.",
  conform_too_long: "Le montage est trop long pour être comparé."
};

const it: ErrorUiCopy = {
  engine_missing: "Su questo computer non c'è un motore locale. Installalo da Impostazioni → Modelli.",
  gpu_memory_exhausted: "L'acceleratore ha esaurito la memoria durante la trascrizione, anche riducendo il blocco. Chiudi ciò che sta usando la GPU e riprova.",
  alignment_memory_exhausted: "L'acceleratore ha esaurito la memoria durante l'allineamento. La trascrizione di quel blocco è completa; un blocco più piccolo non aiuterebbe.",
  host_memory_exhausted: "È finita la RAM di questo computer, non quella dell'acceleratore. Chiudi altre applicazioni e riprova.",
  translation_oom: "L'acceleratore ha esaurito la memoria durante la traduzione. Scegli il profilo rapido o libera la GPU.",
  quantization_unavailable: "Il modello di traduzione quantizzato richiede una GPU NVIDIA. Scegli il profilo rapido.",
  azure_account_missing: "Collega il tuo account Azure prima di usare questo motore.",
  azure_not_configured: "Configura e prova la connessione con Azure prima di elaborare.",
  secure_storage_unavailable: "Questo sistema non offre un archivio sicuro, quindi qui non si possono salvare credenziali.",
  link_not_https: "Incolla un link HTTPS a un video.",
  link_has_credentials: "Il link contiene un utente e una password. Rimuovili e incollalo di nuovo.",
  link_unresolvable: "Non è stato possibile risolvere il sito del link. Controlla l'indirizzo e la connessione.",
  link_private_network: "Il link punta a un indirizzo di rete privata e non si può scaricare.",
  link_no_media: "Il link non ha prodotto alcun file multimediale.",
  job_already_running: "C'è già un lavoro in corso. Aspetta che finisca oppure annullalo.",
  no_deliverable_selected: "Seleziona almeno un risultato.",
  professional_needs_srt: "I formati professionali si scrivono a partire dall'SRT: spunta anche quello.",
  professional_without_srt: "I formati professionali si scrivono a partire dall'SRT, e questo lavoro non lo consegna.",
  source_changed_during_export: "Il file di origine è cambiato durante l'esportazione. Non è stato sovrascritto nulla; esporta di nuovo.",
  conform_same_file: "La nuova versione è lo stesso file che stai revisionando.",
  conform_no_cues: "Non ci sono sottotitoli da spostare.",
  conform_too_long: "Il montaggio è troppo lungo per confrontarlo."
};

const pt: ErrorUiCopy = {
  engine_missing: "Não há motor local neste computador. Instala-o em Definições → Modelos.",
  gpu_memory_exhausted: "O acelerador ficou sem memória a transcrever, mesmo reduzindo o bloco. Fecha o que estiver a usar a GPU e tenta de novo.",
  alignment_memory_exhausted: "O acelerador ficou sem memória a alinhar. A transcrição desse bloco está completa; um bloco mais pequeno não ajudaria.",
  host_memory_exhausted: "Foi a RAM deste computador que acabou, não a do acelerador. Fecha outras aplicações e tenta de novo.",
  translation_oom: "O acelerador ficou sem memória a traduzir. Escolhe o perfil rápido ou liberta a GPU.",
  quantization_unavailable: "O modelo de tradução quantizado precisa de uma GPU NVIDIA. Escolhe o perfil rápido.",
  azure_account_missing: "Liga a tua conta Azure antes de usar este motor.",
  azure_not_configured: "Configura e testa a ligação ao Azure antes de processar.",
  secure_storage_unavailable: "Este sistema não oferece armazenamento seguro, por isso não é possível guardar credenciais aqui.",
  link_not_https: "Cola uma ligação HTTPS para um vídeo.",
  link_has_credentials: "A ligação traz um utilizador e uma palavra-passe. Retira-os e cola outra vez.",
  link_unresolvable: "Não foi possível resolver o site da ligação. Verifica o endereço e a tua ligação à rede.",
  link_private_network: "A ligação aponta para um endereço de rede privada e não pode ser descarregada.",
  link_no_media: "A ligação não produziu nenhum ficheiro multimédia.",
  job_already_running: "Já há um trabalho em curso. Espera que termine ou cancela-o.",
  no_deliverable_selected: "Seleciona pelo menos um resultado.",
  professional_needs_srt: "Os formatos profissionais escrevem-se a partir do SRT: marca-o também.",
  professional_without_srt: "Os formatos profissionais escrevem-se a partir do SRT, e este trabalho não o entrega.",
  source_changed_during_export: "O ficheiro de origem mudou durante a exportação. Não se sobrescreveu nada; exporta de novo.",
  conform_same_file: "A versão nova é o mesmo ficheiro que estás a rever.",
  conform_no_cues: "Não há legendas para transferir.",
  conform_too_long: "O corte é demasiado longo para o comparar."
};

const ja: ErrorUiCopy = {
  engine_missing: "このコンピューターにローカルエンジンがありません。設定 → モデル からインストールしてください。",
  gpu_memory_exhausted: "文字起こし中にアクセラレーターのメモリが不足しました。分割を小さくしても足りません。GPU を使っている他のものを閉じて、もう一度お試しください。",
  alignment_memory_exhausted: "整列中にアクセラレーターのメモリが不足しました。そのブロックの文字起こしは完了しています。分割を小さくしても解決しません。",
  host_memory_exhausted: "不足したのはアクセラレーターではなく、このコンピューターのメインメモリです。他のアプリケーションを閉じて、もう一度お試しください。",
  translation_oom: "翻訳中にアクセラレーターのメモリが不足しました。高速プロファイルを選ぶか、GPU を空けてください。",
  quantization_unavailable: "量子化された翻訳モデルには NVIDIA の GPU が必要です。高速プロファイルを選んでください。",
  azure_account_missing: "このエンジンを使う前に Azure アカウントを接続してください。",
  azure_not_configured: "処理の前に Azure の接続を設定して、テストしてください。",
  secure_storage_unavailable: "このシステムには安全な保管領域がないため、ここに資格情報を保存できません。",
  link_not_https: "動画の HTTPS リンクを貼り付けてください。",
  link_has_credentials: "リンクにユーザー名とパスワードが含まれています。取り除いてから貼り直してください。",
  link_unresolvable: "リンクのサイトを解決できませんでした。アドレスと接続を確認してください。",
  link_private_network: "リンクはプライベートネットワークのアドレスを指しているため、ダウンロードできません。",
  link_no_media: "リンクからメディアファイルが得られませんでした。",
  job_already_running: "すでに実行中のジョブがあります。終わるまで待つか、キャンセルしてください。",
  no_deliverable_selected: "成果物を少なくとも 1 つ選んでください。",
  professional_needs_srt: "プロ向け形式は SRT から書き出されます。SRT にもチェックを入れてください。",
  professional_without_srt: "プロ向け形式は SRT から書き出されますが、このジョブは SRT を出力しません。",
  source_changed_during_export: "書き出し中に元の素材が変わりました。上書きは行っていません。もう一度書き出してください。",
  conform_same_file: "新しいバージョンとして、いま確認中のファイルと同じものが選ばれています。",
  conform_no_cues: "移す字幕がありません。",
  conform_too_long: "この編集版は長すぎて比較できません。"
};

const ko: ErrorUiCopy = {
  engine_missing: "이 컴퓨터에 로컬 엔진이 없습니다. 설정 → 모델에서 설치하세요.",
  gpu_memory_exhausted: "전사 중에 가속기 메모리가 부족했습니다. 조각을 줄여도 마찬가지입니다. GPU를 쓰는 다른 프로그램을 닫고 다시 시도하세요.",
  alignment_memory_exhausted: "정렬 중에 가속기 메모리가 부족했습니다. 그 블록의 전사는 이미 끝났고, 조각을 줄여도 해결되지 않습니다.",
  host_memory_exhausted: "가속기가 아니라 이 컴퓨터의 RAM이 부족했습니다. 다른 프로그램을 닫고 다시 시도하세요.",
  translation_oom: "번역 중에 가속기 메모리가 부족했습니다. 빠른 프로필을 고르거나 GPU를 비우세요.",
  quantization_unavailable: "양자화된 번역 모델에는 NVIDIA GPU가 필요합니다. 빠른 프로필을 고르세요.",
  azure_account_missing: "이 엔진을 쓰기 전에 Azure 계정을 연결하세요.",
  azure_not_configured: "처리하기 전에 Azure 연결을 설정하고 테스트하세요.",
  secure_storage_unavailable: "이 시스템에는 보안 저장소가 없어 자격 증명을 여기에 저장할 수 없습니다.",
  link_not_https: "영상의 HTTPS 링크를 붙여 넣으세요.",
  link_has_credentials: "링크에 사용자 이름과 비밀번호가 들어 있습니다. 지우고 다시 붙여 넣으세요.",
  link_unresolvable: "링크의 사이트를 확인하지 못했습니다. 주소와 연결 상태를 살펴보세요.",
  link_private_network: "링크가 사설 네트워크 주소를 가리켜 내려받을 수 없습니다.",
  link_no_media: "링크에서 미디어 파일이 나오지 않았습니다.",
  job_already_running: "이미 실행 중인 작업이 있습니다. 끝날 때까지 기다리거나 취소하세요.",
  no_deliverable_selected: "결과물을 하나 이상 선택하세요.",
  professional_needs_srt: "전문 형식은 SRT에서 만들어집니다. SRT도 함께 선택하세요.",
  professional_without_srt: "전문 형식은 SRT에서 만들어지는데, 이 작업은 SRT를 내보내지 않습니다.",
  source_changed_during_export: "내보내는 동안 원본 소재가 바뀌었습니다. 아무것도 덮어쓰지 않았으니 다시 내보내세요.",
  conform_same_file: "새 버전으로 지금 검토 중인 파일이 선택됐습니다.",
  conform_no_cues: "옮길 자막이 없습니다.",
  conform_too_long: "이 편집본은 너무 길어서 비교할 수 없습니다."
};

const zh: ErrorUiCopy = {
  engine_missing: "这台电脑上没有本地引擎。请在 设置 → 模型 中安装。",
  gpu_memory_exhausted: "转录时加速器显存不足，即便缩小分块也一样。请关闭其他占用 GPU 的程序后重试。",
  alignment_memory_exhausted: "对齐时加速器显存不足。该分块的转录已经完成，缩小分块也无济于事。",
  host_memory_exhausted: "不足的是这台电脑的内存，不是加速器的显存。请关闭其他程序后重试。",
  translation_oom: "翻译时加速器显存不足。请选择快速档，或先腾出 GPU。",
  quantization_unavailable: "量化的翻译模型需要 NVIDIA 显卡。请选择快速档。",
  azure_account_missing: "使用这个引擎之前，请先连接你的 Azure 账户。",
  azure_not_configured: "开始处理之前，请先配置并测试 Azure 连接。",
  secure_storage_unavailable: "这个系统没有安全存储，因此无法在此保存凭据。",
  link_not_https: "请粘贴一个指向视频的 HTTPS 链接。",
  link_has_credentials: "链接里带着用户名和密码。请去掉后重新粘贴。",
  link_unresolvable: "无法解析链接所在的站点。请检查地址和你的网络连接。",
  link_private_network: "链接指向的是内网地址，无法下载。",
  link_no_media: "这个链接没有产出媒体文件。",
  job_already_running: "已经有一个任务在运行。请等它结束，或者先取消。",
  no_deliverable_selected: "请至少选择一项交付内容。",
  professional_needs_srt: "专业格式是从 SRT 生成的：请把 SRT 也勾上。",
  professional_without_srt: "专业格式是从 SRT 生成的，而这个任务不输出 SRT。",
  source_changed_during_export: "导出期间源素材发生了变化。没有覆盖任何文件，请重新导出。",
  conform_same_file: "选作新版本的，正是你当前正在校对的那个文件。",
  conform_no_cues: "没有可搬移的字幕。",
  conform_too_long: "这个剪辑太长，无法比较。"
};

export const ERROR_UI_COPY: Record<UiLanguage, ErrorUiCopy> = { en, es, de, fr, it, pt, ja, ko, zh };
