-- Fase 11: link do host (calendário só para ver, sem login)
-- Cria uma função que devolve SOMENTE: cabanas, datas, origem e primeiro nome do hóspede.
insert into app_settings (key, value)
values ('host_token', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

create or replace function public.calendario_host(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_nomes jsonb := '{}'::jsonb;
begin
  if p_token is null or length(p_token) < 40
     or not exists (select 1 from app_settings where key = 'host_token' and value = p_token) then
    return null;
  end if;
  begin
    select coalesce(nullif(value, ''), '{}')::jsonb into v_nomes from app_settings where key = 'nomes_hospedes';
  exception when others then v_nomes := '{}'::jsonb;
  end;
  v_nomes := coalesce(v_nomes, '{}'::jsonb);
  return jsonb_build_object(
    'cabanas', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.name) order by c.id), '[]'::jsonb) from cabins c),
    'datas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'cab', x.cabin_id, 'ini', x.start_date, 'fim', x.end_date, 'src', x.source, 'fechado', x.fechado,
        'nome', case when x.fechado then '' else split_part(btrim(coalesce(x.nome, '')), ' ', 1) end
      ) order by x.start_date), '[]'::jsonb)
      from (
        select b.cabin_id, b.start_date, b.end_date, b.source,
          (b.source = 'manual' or (b.source not in ('site', 'reserva') and coalesce(b.note, '') like 'Fechado pelo %')) as fechado,
          coalesce(
            case when b.source = 'reserva' then nullif(btrim(b.note), '') end,
            case when b.source = 'site' then (
              select r.guest_name from booking_requests r
               where r.block_id::text = b.id::text
                  or (r.cabin_id = b.cabin_id and r.start_date = b.start_date and r.end_date = b.end_date and r.status = 'confirmada')
               order by (r.block_id::text = b.id::text) desc nulls last limit 1) end,
            nullif(v_nomes ->> (b.cabin_id || '|' || b.start_date || '|' || b.end_date), ''),
            (select nullif(btrim(e ->> 'nome'), '')
               from closings cl,
                    jsonb_array_elements(case when jsonb_typeof(cl.data -> 'res' -> b.cabin_id::text) = 'array'
                                              then cl.data -> 'res' -> b.cabin_id::text else '[]'::jsonb end) e
              where e ->> 'ini' = b.start_date::text and e ->> 'fim' = b.end_date::text
                and nullif(btrim(e ->> 'nome'), '') is not null
              order by cl.created_at desc limit 1)
          ) as nome
        from calendar_blocks b
        where b.end_date >= current_date - 400
      ) x)
  );
end $$;
revoke all on function public.calendario_host(text) from public;
grant execute on function public.calendario_host(text) to anon, authenticated;

-- O link para mandar ao host:
select 'https://cabanasloom.com.br/host/#' || value as link_do_host from app_settings where key = 'host_token';
