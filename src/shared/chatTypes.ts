export interface ChatMessageDTO {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface ChatHistoryResponseDTO {
  matchId: string;
  moderationConfigured: boolean;
  messages: ChatMessageDTO[];
}

export interface PostChatResponseDTO {
  message: ChatMessageDTO;
}

export interface WsChatMessage {
  type: 'chat';
  matchId: string;
  message: ChatMessageDTO;
}
