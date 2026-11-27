// @ts-nocheck
import {useMemo, useState} from 'react';
import {Card, Heading} from '../../shared/ui';
import {event, msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';

const money = (n) => new Intl.NumberFormat('es-CU', {maximumFractionDigits: 2}).format(Number(n) || 0);

export default function FinancePanel() {
  const access = useTeamAccess();
  const isAdmin = !!(access.value?.financeAdmin || access.value?.coordinator);
  const canView = !!(access.value?.financeAdmin || access.value?.financeOps || access.value?.coordinator);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const data = useData(
    access.value ? `finance:${access.value.eventId}` : null,
    async () => {
      const ev = await event();
      const {data: parts, error: pe} = await sb
        .from('participants')
        .select('amount_due,confirmation_status,is_vip,price_category')
        .eq('event_id', ev.id)
        .eq('confirmation_status', 'confirmado');
      if (pe) throw pe;
      const {data: bookSales, error: be} = await sb.from('book_sales').select('amount').eq('event_id', ev.id);
      if (be) throw be;
      const {data: impartidores, error: ie} = await sb
        .from('impartidores')
        .select('id,full_name,amount,note,created_at')
        .eq('event_id', ev.id)
        .order('created_at', {ascending: false});
      if (ie) throw ie;
      return {ev, parts: parts || [], bookSales: bookSales || [], impartidores: impartidores || []};
    },
    {cache: false},
  );

  const totals = useMemo(() => {
    const inscription = (data.value?.parts || []).reduce((a, p) => a + Number(p.amount_due || 0), 0);
    const books = (data.value?.bookSales || []).reduce((a, s) => a + Number(s.amount || 0), 0);
    const speakers = (data.value?.impartidores || []).reduce((a, i) => a + Number(i.amount || 0), 0);
    return {inscription, books, speakers, grand: inscription + books + speakers, confirmed: data.value?.parts?.length || 0};
  }, [data.value]);

  async function addSpeaker(e) {
    e.preventDefault();
    if (!isAdmin || !data.value) return;
    setBusy(true);
    setStatus('');
    try {
      const n = Number(amount);
      if (!name.trim()) throw Error('Nombre requerido');
      if (!Number.isFinite(n) || n < 0) throw Error('Importe inválido');
      const {error} = await sb.from('impartidores').insert({
        event_id: data.value.ev.id,
        full_name: name.trim(),
        amount: n,
        note: note.trim(),
      });
      if (error) throw error;
      setName('');
      setAmount('');
      setNote('');
      setStatus('Impartidor agregado.');
      data.refresh();
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  if (!canView) {
    return (
      <main className="page">
        <p role="alert">Sin acceso a finanzas.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <Heading title="Comisión finanzas">
        Totales automáticos de inscripción confirmada y venta de libros, más impartidores manuales.
      </Heading>

      <div className="grid-cards mb-4">
        <Card>
          <p className="eyebrow">Inscripción ({totals.confirmed} conf.)</p>
          <h2>{money(totals.inscription)}</h2>
        </Card>
        <Card>
          <p className="eyebrow">Venta de libros</p>
          <h2>{money(totals.books)}</h2>
        </Card>
        <Card>
          <p className="eyebrow">Impartidores</p>
          <h2>{money(totals.speakers)}</h2>
        </Card>
        <Card>
          <p className="eyebrow">TOTAL 3 días</p>
          <h2>{money(totals.grand)}</h2>
        </Card>
      </div>

      {status && <p role="status">{status}</p>}
      {data.error && <p role="alert">{data.error}</p>}

      {isAdmin && (
        <Card>
          <h2>Agregar impartidor</h2>
          <form className="stack" onSubmit={addSpeaker}>
            <label>
              Nombre
              <input required value={name} onChange={(e) => setName(e.target.value)} maxLength={150} />
            </label>
            <label>
              Importe CUP
              <input required type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label>
              Nota
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
            </label>
            <button className="btn btn-primary" disabled={busy}>
              Guardar
            </button>
          </form>
        </Card>
      )}

      <Card>
        <h2>Impartidores registrados</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Importe</th>
                <th>Nota</th>
              </tr>
            </thead>
            <tbody>
              {(data.value?.impartidores || []).map((i) => (
                <tr key={i.id}>
                  <td>{i.full_name}</td>
                  <td>{money(i.amount)}</td>
                  <td>{i.note || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!data.value?.impartidores?.length && <p>Sin impartidores aún.</p>}
        <button type="button" className="btn btn-secondary" style={{marginTop: 12}} onClick={() => data.refresh()}>
          Actualizar totales
        </button>
      </Card>
    </main>
  );
}
