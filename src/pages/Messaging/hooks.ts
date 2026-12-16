import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase, toCamel, getCurrentTenantId } from "@/src/lib/supabase";
import { adminSupabase } from "@/src/lib/adminSupabase";
import { useAuth } from "@/src/context/AuthContext";
import type {
  ConversationListItem,
  MessageConversation,
  MessageParticipant,
  MessageRow,
  MessagingUser,
} from "./types";

const CONVERSATIONS_KEY = ["message-conversations"];
const USERS_KEY = ["message-users"];

function conversationKey(userId?: string) {
  return [...CONVERSATIONS_KEY, userId || "anon"];
}

function messagesKey(conversationId?: string) {
  return ["messages", conversationId || "none"];
}

type StaffMessagingRow = {
  authUserId?: string;
  name?: string;
  email?: string;
  position?: string;
};

async function fetchMessagingUserRows(tenantId: string): Promise<MessagingUser[]> {
  const columns = "id, full_name, email, role, status, tenant_id";

  // Prefer the service-role proxy so RLS cannot hide tenant users, then fall back
  // to the direct client with its automatic tenant filter.
  const adminQuery = adminSupabase
    .from("users")
    .select(columns)
    .or("status.eq.active,status.is.null")
    .eq("tenant_id", tenantId)
    .order("full_name", { ascending: true });
  const adminRes = await adminQuery;

  if (!adminRes.error) {
    return (toCamel(adminRes.data) || []) as MessagingUser[];
  }

  const directQuery = supabase
    .from("users")
    .select(columns)
    .or("status.eq.active,status.is.null")
    .eq("tenant_id", tenantId)
    .order("full_name", { ascending: true });
  const directRes = await directQuery;

  if (directRes.error) {
    const message = typeof directRes.error === "string"
      ? directRes.error
      : directRes.error?.message || "Failed to load users";
    throw new Error(message);
  }

  return (toCamel(directRes.data) || []) as MessagingUser[];
}

async function fetchLoginEnabledStaffRows(tenantId: string): Promise<StaffMessagingRow[]> {
  const columns = "auth_user_id, name, email, position";

  const adminQuery = adminSupabase
    .from("staff")
    .select(columns)
    .eq("tenant_id", tenantId)
    .eq("can_login", true);
  const adminRes = await adminQuery;

  const normalize = (data: any) =>
    ((toCamel(data) || []) as StaffMessagingRow[]).filter((row) => !!row.authUserId);

  if (!adminRes.error) {
    return normalize(adminRes.data);
  }

  const directQuery = supabase
    .from("staff")
    .select(columns)
    .eq("tenant_id", tenantId)
    .eq("can_login", true);
  const directRes = await directQuery;

  if (directRes.error) {
    const message = typeof directRes.error === "string"
      ? directRes.error
      : directRes.error?.message || "Failed to load login-enabled staff";
    throw new Error(message);
  }

  return normalize(directRes.data);
}

export function useMessagingUsers(options?: { enabled?: boolean }) {
  const { user } = useAuth();
  const tenantId = getCurrentTenantId() || (user as any)?.tenantId || null;
  const enabled = (options?.enabled ?? true) && !!user && !!tenantId;

  return useQuery({
    queryKey: [...USERS_KEY, tenantId, user?.id],
    enabled,
    queryFn: async () => {
      const [userResult, staffResult] = await Promise.allSettled([
        fetchMessagingUserRows(tenantId as string),
        fetchLoginEnabledStaffRows(tenantId as string),
      ]);

      const userRows = userResult.status === "fulfilled" ? userResult.value : [];
      const staffRows = staffResult.status === "fulfilled" ? staffResult.value : [];

      if (userResult.status === "rejected") {
        console.warn("Could not load tenant users for messaging:", userResult.reason);
      }
      if (staffResult.status === "rejected") {
        console.warn("Could not load login-enabled staff for messaging:", staffResult.reason);
      }

      if (userRows.length === 0 && staffRows.length === 0) {
        const error = userResult.status === "rejected"
          ? userResult.reason
          : staffResult.status === "rejected"
            ? staffResult.reason
            : null;
        if (error) throw error;
      }

      const merged = new Map<string, MessagingUser>();

      for (const row of userRows) {
        if (row?.id) merged.set(row.id, { ...row });
      }

      // Staff records win for display names/roles because they are kept current
      // by the Staff module. The auth user ID remains the messaging identity.
      for (const staff of staffRows) {
        const id = staff.authUserId;
        if (!id) continue;
        const existing = merged.get(id);
        merged.set(id, {
          id,
          fullName: staff.name || existing?.fullName || "Unnamed user",
          email: staff.email || existing?.email || "",
          role: staff.position || existing?.role || "Staff",
          status: existing?.status || "active",
          tenantId: existing?.tenantId || (tenantId as string),
        });
      }

      return [...merged.values()]
        .filter((item) => item.id !== user?.id)
        .sort((a, b) => (a.fullName || "").localeCompare(b.fullName || ""));
    },
    staleTime: 60_000,
  });
}

export function useConversations() {
  const { user } = useAuth();

  return useQuery({
    queryKey: conversationKey(user?.id),
    enabled: !!user,
    refetchInterval: 15_000,
    queryFn: async () => {
      const { data: myParticipantRows, error: myPartErr } = await supabase
        .from("message_participants")
        .select("conversation_id, last_read_at")
        .eq("user_id", user!.id);

      if (myPartErr) throw myPartErr;
      const myParts = (toCamel(myParticipantRows) || []) as Array<{
        conversationId: string;
        lastReadAt?: string | null;
      }>;

      if (myParts.length === 0) return [] as ConversationListItem[];

      const conversationIds = [...new Set(myParts.map((p) => p.conversationId))];
      const lastReadByConversation = new Map(myParts.map((p) => [p.conversationId, p.lastReadAt || null]));

      const { data: convRows, error: convErr } = await supabase
        .from("message_conversations")
        .select("*")
        .in("id", conversationIds)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });

      if (convErr) throw convErr;
      const conversations = (toCamel(convRows) || []) as MessageConversation[];

      const { data: allParticipantRows, error: allPartErr } = await supabase
        .from("message_participants")
        .select("id, tenant_id, conversation_id, user_id, role, last_read_at, joined_at, created_at")
        .in("conversation_id", conversationIds);

      if (allPartErr) throw allPartErr;
      const allParticipants = (toCamel(allParticipantRows) || []) as MessageParticipant[];

      const otherUserIds = [...new Set(allParticipants.map((p) => p.userId).filter((id) => id !== user!.id))];
      let usersById = new Map<string, MessagingUser>();
      if (otherUserIds.length > 0) {
        const tenantId = getCurrentTenantId() || (user as any)?.tenantId || null;
        let usersQuery = adminSupabase
          .from("users")
          .select("id, full_name, email, role, status, tenant_id")
          .in("id", otherUserIds);
        if (tenantId) usersQuery = usersQuery.eq("tenant_id", tenantId);
        let { data: userRows, error: usersErr } = await usersQuery;
        if (usersErr) {
          let fallback = supabase
            .from("users")
            .select("id, full_name, email, role, status, tenant_id")
            .in("id", otherUserIds);
          if (tenantId) fallback = fallback.eq("tenant_id", tenantId);
          const direct = await fallback;
          userRows = direct.data;
          usersErr = direct.error;
        }
        if (usersErr) throw new Error(typeof usersErr === "string" ? usersErr : ((usersErr as any).message || "Failed to load users"));
        usersById = new Map(((toCamel(userRows) || []) as MessagingUser[]).map((u) => [u.id, u]));
      }

      const items = await Promise.all(
        conversations.map(async (conversation) => {
          const participants = allParticipants.filter((p) => p.conversationId === conversation.id);
          const otherParticipant = participants.find((p) => p.userId !== user!.id);
          const otherUser = otherParticipant ? usersById.get(otherParticipant.userId) || null : null;
          const lastReadAt = lastReadByConversation.get(conversation.id);

          let unreadQuery = supabase
            .from("messages")
            .select("id", { count: "exact", head: true })
            .eq("conversation_id", conversation.id)
            .neq("sender_id", user!.id);
          if (lastReadAt) unreadQuery = unreadQuery.gt("created_at", lastReadAt);
          const { count } = await unreadQuery;

          return {
            conversation,
            otherUser,
            participants,
            unreadCount: count || 0,
          } satisfies ConversationListItem;
        })
      );

      // keep order by last message desc (already), but ensure items without lastMessageAt go after
      return items.sort((a, b) => {
        const at = a.conversation.lastMessageAt || a.conversation.createdAt;
        const bt = b.conversation.lastMessageAt || b.conversation.createdAt;
        return new Date(bt).getTime() - new Date(at).getTime();
      });
    },
  });
}

export function useMessages(conversationId?: string) {
  return useQuery({
    queryKey: messagesKey(conversationId),
    enabled: !!conversationId,
    refetchInterval: 5_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages")
        .select("id, tenant_id, conversation_id, sender_id, body, created_at, edited_at, deleted_at")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true });

      if (error) throw error;
      return (toCamel(data) || []) as MessageRow[];
    },
  });
}

export function useMarkConversationRead() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (conversationId: string) => {
      if (!user) throw new Error("Not authenticated");
      const { error } = await supabase
        .from("message_participants")
        .update({ last_read_at: new Date().toISOString() })
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: conversationKey(user?.id) });
    },
  });
}

async function findExistingDirectConversation(userId: string, otherUserId: string) {
  const { data: myRows, error: myErr } = await supabase
    .from("message_participants")
    .select("conversation_id")
    .eq("user_id", userId);
  if (myErr) throw myErr;
  const myConversationIds = ((toCamel(myRows) || []) as Array<{ conversationId: string }>).map((r) => r.conversationId);
  if (myConversationIds.length === 0) return null;

  const { data: otherRows, error: otherErr } = await supabase
    .from("message_participants")
    .select("conversation_id")
    .eq("user_id", otherUserId)
    .in("conversation_id", myConversationIds);
  if (otherErr) throw otherErr;
  const sharedIds = ((toCamel(otherRows) || []) as Array<{ conversationId: string }>).map((r) => r.conversationId);
  if (sharedIds.length === 0) return null;

  const { data: convRows, error: convErr } = await supabase
    .from("message_conversations")
    .select("id, type")
    .in("id", sharedIds)
    .eq("type", "direct")
    .limit(1);
  if (convErr) throw convErr;
  const row = (convRows || [])[0];
  return row?.id || null;
}

export function useStartDirectConversation() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (otherUserId: string) => {
      if (!user) throw new Error("Not authenticated");
      if (!otherUserId) throw new Error("Select a user");
      if (otherUserId === user.id) throw new Error("You cannot message yourself");

      const existingId = await findExistingDirectConversation(user.id, otherUserId);
      if (existingId) return existingId;

      const { data: conv, error: convErr } = await adminSupabase
        .from("message_conversations")
        .insert({
          type: "direct",
          created_by: user.id,
          last_message_at: new Date().toISOString(),
        })
        .select("id")
        .single();

      if (convErr) throw new Error(convErr);
      const conversationId = (conv as any).id as string;

      const { error: selfPartErr } = await adminSupabase.from("message_participants").insert({
        conversation_id: conversationId,
        user_id: user.id,
        role: "owner",
        last_read_at: new Date().toISOString(),
      });
      if (selfPartErr) throw new Error(selfPartErr);

      const { error: otherPartErr } = await adminSupabase.from("message_participants").insert({
        conversation_id: conversationId,
        user_id: otherUserId,
        role: "member",
      });
      if (otherPartErr) throw new Error(otherPartErr);

      return conversationId;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: conversationKey(user?.id) });
    },
  });
}

async function notifyRecipients(args: {
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
}) {
  const { conversationId, senderId, senderName, body } = args;
  const { data: participantRows, error } = await supabase
    .from("message_participants")
    .select("user_id")
    .eq("conversation_id", conversationId);
  if (error || !participantRows) return;

  const recipients = ((toCamel(participantRows) || []) as Array<{ userId: string }>)
    .map((p) => p.userId)
    .filter((id) => id !== senderId);

  const preview = body.length > 120 ? `${body.slice(0, 117)}...` : body;
  await Promise.all(
    recipients.map(async (userId) => {
      await adminSupabase.from("notifications").insert({
        user_id: userId,
        title: `New message from ${senderName}`,
        message: preview,
        type: "Info",
        link: `/messages/${conversationId}`,
      });
    })
  );
}

export function useSendMessage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ conversationId, body }: { conversationId: string; body: string }) => {
      if (!user) throw new Error("Not authenticated");
      const trimmed = body.trim();
      if (!trimmed) throw new Error("Message cannot be empty");

      const { data, error } = await supabase
        .from("messages")
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          body: trimmed,
        })
        .select("id, tenant_id, conversation_id, sender_id, body, created_at")
        .single();

      if (error) throw error;

      // Ensure sender's read marker advances.
      await supabase
        .from("message_participants")
        .update({ last_read_at: new Date().toISOString() })
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id);

      // Best-effort notification fan-out (do not fail the send).
      try {
        await notifyRecipients({
          conversationId,
          senderId: user.id,
          senderName: user.fullName || "A user",
          body: trimmed,
        });
      } catch (notifyErr) {
        console.warn("Message sent but notification fan-out failed:", notifyErr);
      }

      return (toCamel(data) as MessageRow) || null;
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: messagesKey(variables.conversationId) });
      queryClient.invalidateQueries({ queryKey: conversationKey(user?.id) });
    },
  });
}

export function useTotalUnreadMessages() {
  const { data } = useConversations();
  return (data || []).reduce((sum, item) => sum + (item.unreadCount || 0), 0);
}
