-- Preços do site, 01/01/2027 a 30/06/2027 (Airbnb -5%; Loom 2 = Airbnb da Loom 1 menos R$ 15, depois -5%)
-- 1) apaga os períodos antigos que estão inteiros dentro de jan-jun/2027
delete from price_rules
 where cabin_id in ('loom1','loom2')
   and start_date >= '2027-01-01' and end_date <= '2027-06-30';

-- 2) cadastra os novos (price = domingo a quinta; weekend_price = sexta, sábado e feriado)
insert into price_rules (cabin_id, name, start_date, end_date, price, weekend_price, min_nights) values
 ('loom1','Ano-Novo','2027-01-01','2027-01-02',523,523,3),
 ('loom1','Ano-Novo (domingo)','2027-01-03','2027-01-03',472,472,null),
 ('loom1','Férias de janeiro','2027-01-04','2027-01-09',377,377,null),
 ('loom1','Verão','2027-01-10','2027-02-04',301,377,null),
 ('loom1','Carnaval','2027-02-05','2027-02-10',472,472,null),
 ('loom1','Verão / outono','2027-02-11','2027-04-15',301,377,null),
 ('loom1','Páscoa (véspera)','2027-03-25','2027-03-25',301,301,null),
 ('loom1','Outono','2027-04-16','2027-05-31',358,434,null),
 ('loom1','Tiradentes','2027-04-20','2027-04-21',358,358,null),
 ('loom1','Corpus Christi','2027-05-26','2027-05-27',358,358,null),
 ('loom1','Inverno junho','2027-06-01','2027-06-30',434,520,null),
 ('loom1','Dia dos Namorados','2027-06-11','2027-06-12',567,567,null),
 ('loom2','Ano-Novo','2027-01-01','2027-01-02',508,508,3),
 ('loom2','Ano-Novo (domingo)','2027-01-03','2027-01-03',458,458,null),
 ('loom2','Férias de janeiro','2027-01-04','2027-01-09',363,363,null),
 ('loom2','Verão','2027-01-10','2027-02-04',287,363,null),
 ('loom2','Carnaval','2027-02-05','2027-02-10',458,458,null),
 ('loom2','Verão / outono','2027-02-11','2027-04-15',287,363,null),
 ('loom2','Páscoa (véspera)','2027-03-25','2027-03-25',287,287,null),
 ('loom2','Outono','2027-04-16','2027-05-31',344,420,null),
 ('loom2','Tiradentes','2027-04-20','2027-04-21',344,344,null),
 ('loom2','Corpus Christi','2027-05-26','2027-05-27',344,344,null),
 ('loom2','Inverno junho','2027-06-01','2027-06-30',420,505,null),
 ('loom2','Dia dos Namorados','2027-06-11','2027-06-12',553,553,null);

-- 3) conferência: deve mostrar 12 linhas para cada cabana
select cabin_id, count(*) as periodos from price_rules
 where start_date >= '2027-01-01' and end_date <= '2027-06-30'
 group by cabin_id order by cabin_id;
