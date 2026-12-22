insert into calendar_blocks (cabin_id, start_date, end_date, source)
select v.c, v.a::date, v.b::date, 'airbnb'
from (values ('loom1','2026-12-06','2026-12-08'),
             ('loom1','2026-12-11','2026-12-13'),
             ('loom1','2026-12-14','2026-12-16')) v(c, a, b)
where not exists (
  select 1 from calendar_blocks b
  where b.cabin_id = v.c and b.start_date < v.b::date and b.end_date > v.a::date
    and coalesce(b.note, '') not like 'Fechado pelo %');

insert into app_settings (key, value)
values ('nomes_hospedes', '{"loom1|2026-12-06|2026-12-08":"Estêvão","loom1|2026-12-11|2026-12-13":"Thays","loom1|2026-12-14|2026-12-16":"Igor"}')
on conflict (key) do update
set value = (excluded.value::jsonb || coalesce(nullif(app_settings.value, ''), '{}')::jsonb)::text, updated_at = now();

select cabin_id as cabana, to_char(start_date, 'DD/MM/YYYY') as entrada, to_char(end_date, 'DD/MM/YYYY') as saida, source as origem
from calendar_blocks
where cabin_id = 'loom1' and start_date between '2026-12-01' and '2026-12-31' and coalesce(note, '') not like 'Fechado pelo %'
order by start_date;
