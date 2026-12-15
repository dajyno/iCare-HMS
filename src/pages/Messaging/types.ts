export type ConversationType = "direct" | "group";

export interface MessageConversation {
  id: string;
  tenantId: string;
  type: ConversationType;
  title?: string | null;
  createdBy?: string | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageParticipant {
  id: string;
  tenantId: string;
  conversationId: string;
  userId: string;
  role: "member" | "owner";
  lastReadAt?: string | null;
  joinedAt: string;
  createdAt: string;
}

export interface MessageRow {
  id: string;
  tenantId: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
}

export interface MessagingUser {
  id: string;
  fullName: string;
  email: string;
  role?: string;
  status?: string;
  tenantId?: string | null;
}

export interface ConversationListItem {
  conversation: MessageConversation;
  otherUser?: MessagingUser | null;
  participants: MessageParticipant[];
  unreadCount: number;
}
