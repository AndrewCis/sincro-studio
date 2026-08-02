import type { UiLanguage } from "./i18n.js";

interface AudioChannelUiCopy {
  audioChannel: string;
  mixAllChannels: string;
  channel: string;
}

export const AUDIO_CHANNEL_UI_COPY: Record<UiLanguage, AudioChannelUiCopy> = {
  en: { audioChannel: "Audio channel", mixAllChannels: "Mix all channels", channel: "Channel" },
  es: { audioChannel: "Canal de audio", mixAllChannels: "Mezclar todos los canales", channel: "Canal" },
  de: { audioChannel: "Audiokanal", mixAllChannels: "Alle Kanäle mischen", channel: "Kanal" },
  fr: { audioChannel: "Canal audio", mixAllChannels: "Mélanger tous les canaux", channel: "Canal" },
  it: { audioChannel: "Canale audio", mixAllChannels: "Miscela tutti i canali", channel: "Canale" },
  pt: { audioChannel: "Canal de áudio", mixAllChannels: "Misturar todos os canais", channel: "Canal" },
  ja: { audioChannel: "音声チャンネル", mixAllChannels: "すべてのチャンネルをミックス", channel: "チャンネル" },
  ko: { audioChannel: "오디오 채널", mixAllChannels: "모든 채널 믹스", channel: "채널" },
  zh: { audioChannel: "音频声道", mixAllChannels: "混合所有声道", channel: "声道" }
};
