-- ============================================================
-- iCare HIMS - Messaging (tenant-scoped internal messaging)
-- Adds: message_conversations, message_participants, messages
-- Safe to re-run where possible
-- ============================================================

create table if not exists public.message_conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  type text not null default 'direct' check (type in ('direct', 'group')),
  title text,
  created_by uuid references public.users(id) on delete set null,
  last_message_at timestamptz,
  last_message_preview text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.message_participants (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  conversation_id uuid not null references public.message_conversations(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'owner')),
  last_read_at timestamptz,
  joined_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(tenant_id) on delete cascade,
  conversation_id uuid not null references public.message_conversations(id) on delete cascade,
  sender_id uuid not null references public.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create index if not exists idx_message_conversations_tenant_last_message
  on public.message_conversations (tenant_id, last_message_at desc nulls last, created_at desc);
create index if not exists idx_message_participants_tenant_user
  on public.message_participants (tenant_id, user_id);
create index if not exists idx_message_participants_conversation
  on public.message_participants (conversation_id);
create index if not exists idx_messages_tenant_conversation_created
  on public.messages (tenant_id, conversation_id, created_at asc);
create index if not exists idx_messages_sender
  on public.messages (sender_id);

-- Helper: avoids RLS recursion when policies check membership.
create or replace function public.is_message_participant(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.message_participants mp
    where mp.conversation_id = p_conversation_id
      and mp.user_id = auth.uid()
  );
$$;

-- Keep conversation preview/timestamp in sync when a message is inserted.
create or replace function public.touch_message_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.message_conversations
  set
    last_message_at = new.created_at,
    last_message_preview = left(new.body, 140),
    updated_at = now()
  where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists trg_touch_message_conversation on public.messages;
create trigger trg_touch_message_conversation
after insert on public.messages
for each row execute function public.touch_message_conversation();

-- RLS
alter table public.message_conversations enable row level security;
alter table public.message_participants enable row level security;
alter table public.messages enable row level security;

-- Conversations
drop policy if exists "message_conversations_select_participant" on public.message_conversations;
create policy "message_conversations_select_participant"
  on public.message_conversations for select
  to authenticated
  using (created_by = auth.uid() or public.is_message_participant(id));

drop policy if exists "message_conversations_insert_authenticated" on public.message_conversations;
create policy "message_conversations_insert_authenticated"
  on public.message_conversations for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "message_conversations_update_participant" on public.message_conversations;
create policy "message_conversations_update_participant"
  on public.message_conversations for update
  to authenticated
  using (public.is_message_participant(id))
  with check (public.is_message_participant(id));

-- Participants
drop policy if exists "message_participants_select_member" on public.message_participants;
create policy "message_participants_select_member"
  on public.message_participants for select
  to authenticated
  using (user_id = auth.uid() or public.is_message_participant(conversation_id));

drop policy if exists "message_participants_insert_member" on public.message_participants;
create policy "message_participants_insert_member"
  on public.message_participants for insert
  to authenticated
  with check (
    user_id = auth.uid()
    or public.is_message_participant(conversation_id)
  );

drop policy if exists "message_participants_update_self" on public.message_participants;
create policy "message_participants_update_self"
  on public.message_participants for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Messages
drop policy if exists "messages_select_participant" on public.messages;
create policy "messages_select_participant"
  on public.messages for select
  to authenticated
  using (public.is_message_participant(conversation_id));

drop policy if exists "messages_insert_participant" on public.messages;
create policy "messages_insert_participant"
  on public.messages for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_message_participant(conversation_id)
  );
