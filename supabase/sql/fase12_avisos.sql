-- Cabanas Loom · Fase 12: aviso de toda reserva (site, Airbnb, Booking, Vrbo e Antonio) no iPhone e no Discord.
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run. Pode rodar mais de uma vez.

-- 1) Tudo que entra ou sai do calendário fica anotado aqui
create table if not exists calendario_eventos (
  id bigint generated always as identity primary key,
  op text not null check (op in ('entrou','saiu')),
  cabin_id text not null,
  source text not null,
  start_date date not null,
  end_date date not null,
  note text,
  criado_em timestamptz not null default now(),
  processado_em timestamptz
);
create index if not exists calendario_eventos_pend on calendario_eventos (id) where processado_em is null;

-- 2) Fila de avisos: cada um sai uma vez no Discord e uma vez nos celulares
create table if not exists avisos (
  id bigint generated always as identity primary key,
  chave text not null unique,
  titulo text not null,
  corpo text not null default '',
  url text not null default '/painel/',
  criado_em timestamptz not null default now(),
  discord_at timestamptz,
  push_at timestamptz
);

-- 3) Celulares que ativaram os avisos
create table if not exists push_aparelhos (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  nome text,
  criado_em timestamptz not null default now(),
  ultimo_envio timestamptz,
  ultimo_erro text
);

alter table calendario_eventos enable row level security;
alter table avisos enable row level security;
alter table push_aparelhos enable row level security;
revoke all on calendario_eventos, avisos, push_aparelhos from anon, authenticated;
grant select, insert on avisos to authenticated;
grant select, insert, update, delete on push_aparelhos to authenticated;
grant all on calendario_eventos, avisos, push_aparelhos to service_role;

drop policy if exists "admin le avisos" on avisos;
create policy "admin le avisos" on avisos for select to authenticated using (is_admin());
drop policy if exists "admin cria avisos" on avisos;
create policy "admin cria avisos" on avisos for insert to authenticated with check (is_admin());
drop policy if exists "admin gerencia aparelhos" on push_aparelhos;
create policy "admin gerencia aparelhos" on push_aparelhos for all to authenticated using (is_admin()) with check (is_admin());

-- 4) Gatilho no calendário. Se a anotação falhar, a reserva entra do mesmo jeito.
create or replace function anotar_calendario() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    if tg_op = 'UPDATE' and old.cabin_id = new.cabin_id and old.source = new.source
       and old.start_date = new.start_date and old.end_date = new.end_date then
      return null;
    end if;
    if tg_op in ('DELETE','UPDATE') then
      insert into public.calendario_eventos (op, cabin_id, source, start_date, end_date, note)
      values ('saiu', old.cabin_id::text, old.source, old.start_date, old.end_date, old.note);
    end if;
    if tg_op in ('INSERT','UPDATE') then
      insert into public.calendario_eventos (op, cabin_id, source, start_date, end_date, note)
      values ('entrou', new.cabin_id::text, new.source, new.start_date, new.end_date, new.note);
    end if;
  exception when others then
    raise warning 'anotar_calendario: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function anotar_calendario() from public, anon, authenticated;

drop trigger if exists calendario_anota on calendar_blocks;
create trigger calendario_anota after insert or update or delete on calendar_blocks
  for each row execute function anotar_calendario();

select 'Pronto: avisos de reserva ligados no banco.' as resultado;
