// Resumo só de leitura para o widget: ocupação do mês, próximas datas e pedidos pendentes.
// Sem nomes, contatos ou valores (ver supabase/sql/fase13_resumo_widget.sql).
const SB_URL = 'https://voveeogibxytqladwiqr.supabase.co';
const SB_KEY = 'sb_publishable_NmufNWN4WlGBLfXi9eJ0UA_7IKtpy5X'; // chave pública, a mesma do site

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ erro: 'método não permitido' });
  try {
    const r = await fetch(SB_URL + '/rest/v1/rpc/resumo_widget', {
      method: 'POST',
      headers: { apikey: SB_KEY, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!r.ok) throw new Error('status ' + r.status);
    const dados = await r.json();
    res.setHeader('Cache-Control', 's-maxage=300');
    res.setHeader('X-Robots-Tag', 'noindex');
    return res.status(200).json(dados);
  } catch (e) {
    return res.status(502).json({ erro: 'resumo indisponível' });
  }
};
