import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { MessageSquare, Plus, Search, Send, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/src/context/AuthContext";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useConversations,
  useMarkConversationRead,
  useMessages,
  useMessagingUsers,
  useSendMessage,
  useStartDirectConversation,
} from "./hooks";
import type { ConversationListItem } from "./types";

function initials(name?: string | null) {
  if (!name) return "?";
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "?";
}

function formatTime(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatMessageTime(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function conversationTitle(item?: ConversationListItem | null) {
  if (!item) return "Conversation";
  return item.otherUser?.fullName || item.conversation.title || "Conversation";
}

function conversationSubtitle(item?: ConversationListItem | null) {
  if (!item) return "";
  if (item.otherUser?.role) return item.otherUser.role;
  return item.conversation.type === "group" ? "Group" : "Direct message";
}

export default function MessagingPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { hospital_slug, conversationId: routeConversationId } = useParams<{
    hospital_slug: string;
    conversationId?: string;
  }>();

  const [selectedId, setSelectedId] = useState<string | undefined>(routeConversationId);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [recipientQuery, setRecipientQuery] = useState("");
  const [selectedRecipientId, setSelectedRecipientId] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const { data: conversations = [], isLoading: conversationsLoading } = useConversations();
  const { data: users = [], isLoading: usersLoading, error: usersError } = useMessagingUsers({ enabled: showNew });
  const { data: messages = [], isLoading: messagesLoading } = useMessages(selectedId);
  const markRead = useMarkConversationRead();
  const sendMessage = useSendMessage();
  const startConversation = useStartDirectConversation();

  useEffect(() => {
    setSelectedId(routeConversationId);
  }, [routeConversationId]);

  useEffect(() => {
    if (!selectedId && conversations.length > 0) {
      // Don't auto-navigate on mobile-first load; just select in state for desktop split view.
      setSelectedId((prev) => prev || conversations[0].conversation.id);
    }
  }, [conversations, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    const hasUnread = (conversations.find((c) => c.conversation.id === selectedId)?.unreadCount || 0) > 0;
    if (!hasUnread && messages.length === 0) return;
    // Mark as read when opening a conversation, or when new messages arrive while it's open.
    markRead.mutate(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, messages.length]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [selectedId, messages.length]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((item) => {
      const name = conversationTitle(item).toLowerCase();
      const preview = (item.conversation.lastMessagePreview || "").toLowerCase();
      return name.includes(q) || preview.includes(q);
    });
  }, [conversations, search]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.conversation.id === selectedId) || null,
    [conversations, selectedId]
  );

  const suggestedRecipients = useMemo(() => {
    const recentPartnerIds = new Set<string>();
    for (const item of conversations) {
      if (item.otherUser?.id) recentPartnerIds.add(item.otherUser.id);
    }
    const recent = users.filter((u) => recentPartnerIds.has(u.id));
    const others = users.filter((u) => !recentPartnerIds.has(u.id));
    // Show every available recipient; the list itself is scrollable.
    return [...recent, ...others];
  }, [users, conversations]);

  const filteredRecipients = useMemo(() => {
    const q = recipientQuery.trim().toLowerCase();
    if (!q) return suggestedRecipients;
    return users.filter((u) =>
      [u.fullName, u.email, u.role].some((v) => (v || "").toLowerCase().includes(q))
    );
  }, [users, suggestedRecipients, recipientQuery]);

  const openConversation = (id: string) => {
    setSelectedId(id);
    navigate(`/${hospital_slug}/messages/${id}`);
  };

  const handleStartConversation = async () => {
    if (!selectedRecipientId) {
      toast.error("Select a user to message");
      return;
    }
    try {
      const id = await startConversation.mutateAsync(selectedRecipientId);
      setShowNew(false);
      setSelectedRecipientId("");
      setRecipientQuery("");
      openConversation(id);
    } catch (err: any) {
      toast.error(err?.message || "Failed to start conversation");
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedId) return;
    const body = draft.trim();
    if (!body) return;
    try {
      await sendMessage.mutateAsync({ conversationId: selectedId, body });
      setDraft("");
    } catch (err: any) {
      toast.error(err?.message || "Failed to send message");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Messages</h1>
          <p className="text-sm text-slate-500">Message users in your hospital tenant.</p>
        </div>
        <Button onClick={() => setShowNew((v) => !v)} className="gap-2">
          <Plus className="w-4 h-4" />
          New message
        </Button>
      </div>

      {showNew && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">Start a new conversation</h2>
            <span className="text-xs text-slate-500">
              {users.length} login-enabled {users.length === 1 ? "user" : "users"} available
            </span>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              value={recipientQuery}
              onChange={(e) => setRecipientQuery(e.target.value)}
              placeholder="Search users by name, email, or role..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-400"
            />
          </div>
          <p className="text-xs text-slate-500">
            {recipientQuery.trim() ? "Search results" : "Choose from all available login-enabled users"}
          </p>
          <div className="max-h-56 overflow-y-auto border border-slate-100 rounded-lg divide-y divide-slate-100">
            {usersLoading ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : usersError ? (
              <div className="p-4 text-sm text-red-600">
                Failed to load users: {(usersError as any)?.message || "Unknown error"}
              </div>
            ) : filteredRecipients.length === 0 ? (
              <div className="p-4 text-sm text-slate-500">
                {recipientQuery.trim()
                  ? "No available users match your search."
                  : "No login-enabled users are available. Enable Login Access from the Staff list to add someone."}
              </div>
            ) : (
              filteredRecipients.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setSelectedRecipientId(u.id)}
                  className={`w-full flex items-center gap-3 p-3 text-left hover:bg-slate-50 ${selectedRecipientId === u.id ? "bg-blue-50" : ""}`}
                >
                  <Avatar className="h-9 w-9 border border-slate-200">
                    <AvatarFallback className="bg-slate-100 text-slate-700 text-xs font-semibold">
                      {initials(u.fullName)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900 truncate">{u.fullName}</p>
                    <p className="text-xs text-slate-500 truncate">{u.role || "User"}{u.email ? ` · ${u.email}` : ""}</p>
                  </div>
                  {selectedRecipientId === u.id && <span className="text-xs font-medium text-blue-600">Selected</span>}
                </button>
              ))
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => { setShowNew(false); setSelectedRecipientId(""); }}>Cancel</Button>
            <Button onClick={handleStartConversation} disabled={startConversation.isPending || !selectedRecipientId}>
              {startConversation.isPending ? "Starting..." : "Start conversation"}
            </Button>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden min-h-[68vh] grid grid-cols-1 md:grid-cols-[340px_1fr]">
        <div className={`border-r border-slate-200 flex flex-col min-h-[68vh] ${selectedId ? "hidden md:flex" : "flex"}`}>
          <div className="p-3 border-b border-slate-100">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search conversations..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-400"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {conversationsLoading ? (
              <div className="p-4 space-y-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <Skeleton className="w-10 h-10 rounded-full" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-3 w-32" />
                      <Skeleton className="h-3 w-44" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-slate-500">
                <MessageSquare className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                <p className="text-sm font-medium text-slate-700">No conversations yet</p>
                <p className="text-xs mt-1">Start a new message to a tenant user.</p>
              </div>
            ) : (
              filteredConversations.map((item) => {
                const active = item.conversation.id === selectedId;
                return (
                  <button
                    key={item.conversation.id}
                    onClick={() => openConversation(item.conversation.id)}
                    className={`w-full px-4 py-3 text-left border-b border-slate-50 hover:bg-slate-50 transition-colors flex items-start gap-3 ${active ? "bg-blue-50/60" : ""}`}
                  >
                    <Avatar className="h-10 w-10 border border-slate-200 shrink-0">
                      <AvatarFallback className="bg-slate-100 text-slate-700 text-xs font-semibold">
                        {initials(conversationTitle(item))}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className={`text-sm truncate ${item.unreadCount > 0 ? "font-semibold text-slate-900" : "font-medium text-slate-800"}`}>
                          {conversationTitle(item)}
                        </p>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {formatTime(item.conversation.lastMessageAt || item.conversation.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-slate-500 truncate">
                          {item.conversation.lastMessagePreview || conversationSubtitle(item)}
                        </p>
                        {item.unreadCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                            {item.unreadCount > 99 ? "99+" : item.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className={`flex flex-col min-h-[68vh] ${selectedId ? "flex" : "hidden md:flex"}`}>
          {!selectedId ? (
            <div className="flex-1 flex items-center justify-center text-center p-8 text-slate-500">
              <div>
                <MessageSquare className="w-12 h-12 mx-auto mb-3 text-slate-300" />
                <p className="text-sm font-medium text-slate-700">Select a conversation</p>
                <p className="text-xs mt-1">Choose a conversation or start a new message.</p>
              </div>
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-3">
                <button
                  className="md:hidden p-1 -ml-1 text-slate-500 hover:text-slate-700"
                  onClick={() => { setSelectedId(undefined); navigate(`/${hospital_slug}/messages`); }}
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar className="h-9 w-9 border border-slate-200">
                  <AvatarFallback className="bg-slate-100 text-slate-700 text-xs font-semibold">
                    {initials(conversationTitle(selectedConversation))}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {conversationTitle(selectedConversation)}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {conversationSubtitle(selectedConversation) || "Direct message"}
                  </p>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40">
                {messagesLoading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div key={i} className={`flex ${i % 2 === 0 ? "justify-start" : "justify-end"}`}>
                        <Skeleton className="h-10 w-56 rounded-2xl" />
                      </div>
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-sm text-slate-500">
                    No messages yet. Say hello.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const mine = msg.senderId === user?.id;
                    return (
                      <div key={msg.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[80%] md:max-w-[70%] rounded-2xl px-3 py-2 shadow-sm ${mine ? "bg-blue-600 text-white rounded-br-md" : "bg-white border border-slate-200 text-slate-800 rounded-bl-md"}`}>
                          <p className="text-sm whitespace-pre-wrap break-words">{msg.body}</p>
                          <p className={`text-[10px] mt-1 ${mine ? "text-blue-100" : "text-slate-400"}`}>
                            {formatMessageTime(msg.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              <form onSubmit={handleSend} className="p-3 border-t border-slate-100 bg-white flex items-end gap-2">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder="Type a message..."
                  rows={1}
                  className="flex-1 resize-none min-h-[42px] max-h-36 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-400"
                />
                <Button type="submit" disabled={sendMessage.isPending || !draft.trim()} className="gap-2">
                  <Send className="w-4 h-4" />
                  {sendMessage.isPending ? "Sending" : "Send"}
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
