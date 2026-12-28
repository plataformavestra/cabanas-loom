-- Fase 13: resumo público (só leitura) para o widget: ocupação do mês, próximas datas e pedidos pendentes.
-- Rodar no Supabase: SQL Editor > New query > colar tudo > Run.
create or replace function public.resumo_widget()
returns jsonb language sql stable security definer set search_path = public as $$
with h as (
  select (now() at time zone 'America/Sao_Paulo')::date as hoje
),
b as (
  select cabin_id, start_date, end_date,
    source = 'manual' as manual,
    source not in ('manual','reserva','site') and coalesce(note,'') like 'Fechado pelo %' as fechado
  from calendar_blocks
),
noites as (
  select c.id as cab,
    coalesce(bool_or(not b.manual and not b.fechado), false) as ocupada,
    coalesce(bool_or(b.manual or (b.fechado and not (b.end_date <= h.hoje and b.end_date - b.start_date <= 1))), false) as bloqueada
  from cabins c
  cross join h
  cross join lateral generate_series(date_trunc('month', h.hoje), date_trunc('month', h.hoje) + interval '1 month - 1 day', interval '1 day') as d(dia)
  left join b on b.cabin_id = c.id and b.start_date <= d.dia::date and d.dia::date < b.end_date
  group by c.id, d.dia
),
ocup as (
  select cab,
    count(*) filter (where ocupada) as ocupadas,
    count(*) filter (where ocupada or not bloqueada) as disponiveis
  from noites group by cab
),
m as (
  select cabin_id, start_date, end_date,
    max(end_date) over (partition by cabin_id order by start_date, end_date rows between unbounded preceding and 1 preceding) as fim_antes
  from b where not manual and not fechado
),
g as (
  select *, count(*) filter (where fim_antes is null or start_date >= fim_antes)
              over (partition by cabin_id order by start_date, end_date) as n
  from m
),
estadias as (
  select cabin_id, min(start_date) as ini, max(end_date) as fim from g group by cabin_id, n
)
select jsonb_build_object(
  'hoje', to_char(h.hoje, 'DD/MM/YYYY'),
  'pendentes', (select count(*) from booking_requests where status = 'pendente'),
  'cabanas', (select jsonb_agg(jsonb_build_object(
      'nome', c.name,
      'ocupadas', o.ocupadas,
      'disponiveis', o.disponiveis,
      'entrada', (select to_char(min(e.ini), 'DD/MM/YYYY') from estadias e where e.cabin_id = c.id and e.ini >= h.hoje),
      'saida', (select to_char(min(e.fim), 'DD/MM/YYYY') from estadias e where e.cabin_id = c.id and e.fim >= h.hoje)
    ) order by c.id)
    from cabins c join ocup o on o.cab = c.id)
) from h
$$;

revoke all on function public.resumo_widget() from public;
grant execute on function public.resumo_widget() to anon, authenticated;

select public.resumo_widget();
