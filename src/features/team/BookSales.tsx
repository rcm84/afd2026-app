// @ts-nocheck
import {useMemo, useState} from 'react';
import {BrandActivity, Card, Heading} from '../../shared/ui';
import {event, msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';

type Book = {
  id: string;
  title: string;
  price: number;
  qty_initial: number;
  qty_sold: number;
  active: boolean;
};

type Sale = {
  id: string;
  book_id: string;
  qty: number;
  unit_price: number;
  amount: number;
  sold_at: string;
  note: string;
};

const money = (n: number) =>
  new Intl.NumberFormat('es-CU', {maximumFractionDigits: 2}).format(Number(n) || 0);

const dayKey = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Havana',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));

export default function BookSales() {
  const access = useTeamAccess();
  const coordinator = !!access.value?.coordinator;
  const isAdmin = !!(!coordinator && access.value?.booksAdmin);
  const canSell = !!(!coordinator && (access.value?.booksSell || access.value?.booksAdmin));
  const canRead = !!(coordinator || isAdmin || canSell);
  const [tab, setTab] = useState<'vender' | 'admin' | 'resumen'>('vender');
  const visibleTab = coordinator ? 'resumen' : tab;
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('');

  const [sellBookId, setSellBookId] = useState('');
  const [sellQty, setSellQty] = useState('1');
  const [sellNote, setSellNote] = useState('');

  const data = useData(
    access.value ? `books:${access.value.eventId}` : null,
    async () => {
      const ev = await event();
      const {data: books, error: be} = await sb
        .from('book_items')
        .select('id,title,price,qty_initial,qty_sold,active')
        .eq('event_id', ev.id)
        .order('title');
      if (be) throw be;
      const {data: sales, error: se} = await sb
        .from('book_sales')
        .select('id,book_id,qty,unit_price,amount,sold_at,note')
        .eq('event_id', ev.id)
        .order('sold_at', {ascending: false})
        .limit(300);
      if (se) throw se;
      return {ev, books: books as Book[], sales: sales as Sale[]};
    },
    {cache: false},
  );

  const books = data.value?.books ?? [];
  const sales = data.value?.sales ?? [];
  const activeBooks = books.filter((b) => b.active);

  const totals = useMemo(() => {
    let stock = 0;
    let sold = 0;
    let collected = 0;
    let initialValue = 0;
    for (const b of activeBooks) {
      stock += b.qty_initial - b.qty_sold;
      sold += b.qty_sold;
      collected += b.qty_sold * Number(b.price);
      initialValue += b.qty_initial * Number(b.price);
    }
    return {stock, sold, collected, initialValue, remainingValue: initialValue - collected};
  }, [activeBooks]);

  const todayKey = dayKey(new Date().toISOString());
  const todaySales = sales.filter((s) => dayKey(s.sold_at) === todayKey);
  const todayAmount = todaySales.reduce((a, s) => a + Number(s.amount), 0);

  async function addBook(e) {
    e.preventDefault();
    if (!isAdmin || !data.value) return;
    setBusy(true);
    setStatus('');
    try {
      const p = Number(price);
      const q = Number(qty);
      if (!title.trim()) throw Error('Escribe el nombre del libro.');
      if (!Number.isFinite(p) || p < 0) throw Error('Precio inválido.');
      if (!Number.isInteger(q) || q < 0) throw Error('Cantidad inicial inválida.');
      const {error} = await sb.from('book_items').insert({
        event_id: data.value.ev.id,
        title: title.trim(),
        price: p,
        qty_initial: q,
        qty_sold: 0,
        active: true,
      });
      if (error) throw error;
      setTitle('');
      setPrice('');
      setQty('');
      data.refresh();
      setStatus('Libro agregado al inventario.');
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  async function restock(book: Book) {
    if (!isAdmin) return;
    const extra = window.prompt(`¿Cuántas unidades agregar a "${book.title}"?`, '1');
    if (extra == null) return;
    const n = Number(extra);
    if (!Number.isInteger(n) || n < 1) {
      setStatus('Cantidad inválida.');
      return;
    }
    setBusy(true);
    setStatus('');
    try {
      const {error} = await sb
        .from('book_items')
        .update({qty_initial: book.qty_initial + n, updated_at: new Date().toISOString()})
        .eq('id', book.id);
      if (error) throw error;
      data.refresh();
      setStatus(`Se agregaron ${n} a ${book.title}.`);
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(book: Book) {
    if (!isAdmin) return;
    setBusy(true);
    try {
      const {error} = await sb
        .from('book_items')
        .update({active: !book.active, updated_at: new Date().toISOString()})
        .eq('id', book.id);
      if (error) throw error;
      data.refresh();
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  async function sell(e) {
    e.preventDefault();
    if (!data.value || !canSell) return;
    setBusy(true);
    setStatus('');
    try {
      const q = Number(sellQty);
      if (!sellBookId) throw Error('Elige un libro.');
      if (!Number.isInteger(q) || q < 1) throw Error('Cantidad inválida.');
      const {data: res, error} = await sb.rpc('sell_book', {
        p_event: data.value.ev.id,
        p_book: sellBookId,
        p_qty: q,
        p_note: sellNote.trim(),
      });
      if (error) throw error;
      setSellQty('1');
      setSellNote('');
      data.refresh();
      const r = res as {title?: string; qty?: number; amount?: number; remaining?: number};
      setStatus(
        `Venta registrada: ${r.qty} × ${r.title}. Cobrado ${money(Number(r.amount))}. Quedan ${r.remaining}.`,
      );
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  if (access.error) {
    return (
      <main className="page">
        <p role="alert">{access.error}</p>
      </main>
    );
  }

  if (access.value && !canRead) {
    return (
      <main className="page">
        <p role="alert">Tu cuenta de equipo no tiene acceso a venta de libros.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <Heading title="Venta de libros">
        {coordinator
          ? 'Coordinación: consulta de solo lectura.'
          : isAdmin && canSell
            ? 'Admin e inventario + punto de venta.'
            : isAdmin
              ? 'Solo administración de inventario.'
              : 'Punto de venta: descontar stock y recaudar.'}
      </Heading>
      <BrandActivity active={busy||data.loading} label={busy?'Guardando venta o inventario…':data.value?'Actualizando datos de libros…':'Cargando datos de libros…'}/>

      <div className="row mb-4" style={{gap: 8, flexWrap: 'wrap'}}>
        {canSell && (
          <button type="button" className="btn btn-secondary" aria-pressed={tab === 'vender'} onClick={() => setTab('vender')}>
            Vender
          </button>
        )}
        <button type="button" className="btn btn-secondary" aria-pressed={visibleTab === 'resumen'} onClick={() => setTab('resumen')}>
          Resumen
        </button>
        {isAdmin && (
          <button type="button" className="btn btn-secondary" aria-pressed={visibleTab === 'admin'} onClick={() => setTab('admin')}>
            Admin inventario
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={() => data.refresh()} disabled={busy}>
          Actualizar
        </button>
      </div>

      <div className="grid-cards mb-4">
        <Card>
          <p className="eyebrow">Hoy</p>
          <h2>{money(todayAmount)}</h2>
          <p className="muted">{todaySales.length} venta(s)</p>
        </Card>
        <Card>
          <p className="eyebrow">Recaudado total</p>
          <h2>{money(totals.collected)}</h2>
          <p className="muted">{totals.sold} libros vendidos</p>
        </Card>
        <Card>
          <p className="eyebrow">Existencia</p>
          <h2>{totals.stock}</h2>
          <p className="muted">Valor restante {money(totals.remainingValue)}</p>
        </Card>
      </div>

      {status && <p role="status">{status}</p>}
      {data.error && <p role="alert">{data.error}</p>}

      {visibleTab === 'vender' && canSell && (
        <Card>
          <h2>Registrar venta</h2>
          <form className="stack" onSubmit={sell}>
            <label>
              Libro
              <select required value={sellBookId} onChange={(e) => setSellBookId(e.target.value)}>
                <option value="">Selecciona libro</option>
                {activeBooks.map((b) => {
                  const left = b.qty_initial - b.qty_sold;
                  return (
                    <option key={b.id} value={b.id} disabled={left < 1}>
                      {b.title} — {money(Number(b.price))} ({left} disp.)
                    </option>
                  );
                })}
              </select>
            </label>
            <label>
              Cantidad
              <input required type="number" min={1} step={1} value={sellQty} onChange={(e) => setSellQty(e.target.value)} />
            </label>
            <label>
              Nota (opcional)
              <input value={sellNote} onChange={(e) => setSellNote(e.target.value)} maxLength={120} />
            </label>
            <button className="btn btn-primary" disabled={busy || !activeBooks.length}>
              {busy ? 'Guardando…' : 'Descontar y registrar venta'}
            </button>
          </form>

          <h3 style={{marginTop: 24}}>Inventario</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Libro</th>
                  <th>Precio</th>
                  <th>Inicial</th>
                  <th>Vendidos</th>
                  <th>Quedan</th>
                  <th>Importe ventas</th>
                </tr>
              </thead>
              <tbody>
                {activeBooks.map((b) => {
                  const left = b.qty_initial - b.qty_sold;
                  return (
                    <tr key={b.id}>
                      <td>{b.title}</td>
                      <td>{money(Number(b.price))}</td>
                      <td>{b.qty_initial}</td>
                      <td>{b.qty_sold}</td>
                      <td>{left}</td>
                      <td>{money(b.qty_sold * Number(b.price))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!activeBooks.length && <p>No hay libros en inventario. El admin debe agregarlos.</p>}
        </Card>
      )}

      {visibleTab === 'resumen' && (
        <Card>
          <h2>Ventas recientes</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Libro</th>
                  <th>Cant.</th>
                  <th>Importe</th>
                  <th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => {
                  const book = books.find((b) => b.id === s.book_id);
                  return (
                    <tr key={s.id}>
                      <td>{new Date(s.sold_at).toLocaleString('es-CU', {timeZone: 'America/Havana'})}</td>
                      <td>{book?.title ?? s.book_id.slice(0, 8)}</td>
                      <td>{s.qty}</td>
                      <td>{money(Number(s.amount))}</td>
                      <td>{s.note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!sales.length && <p>Aún no hay ventas registradas.</p>}
          <p style={{marginTop: 16}}>
            <strong>Total recaudado:</strong> {money(totals.collected)} · <strong>Hoy:</strong> {money(todayAmount)}
          </p>
        </Card>
      )}

      {visibleTab === 'admin' && isAdmin && (
        <Card>
          <h2>Admin — agregar libro</h2>
          <form className="stack" onSubmit={addBook}>
            <label>
              Nombre del libro
              <input required value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} />
            </label>
            <label>
              Precio
              <input required type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
            </label>
            <label>
              Cantidad inicial
              <input required type="number" min={0} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
            </label>
            <button className="btn btn-primary" disabled={busy}>
              {busy ? 'Guardando…' : 'Agregar al inventario'}
            </button>
          </form>

          <h3 style={{marginTop: 24}}>Catálogo</h3>
          <div className="stack">
            {books.map((b) => {
              const left = b.qty_initial - b.qty_sold;
              return (
                <Card key={b.id}>
                  <h3>
                    {b.title} {!b.active && <span className="chip">Inactivo</span>}
                  </h3>
                  <p>
                    Precio {money(Number(b.price))} · Inicial {b.qty_initial} · Vendidos {b.qty_sold} · Quedan {left}
                  </p>
                  <div className="row">
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => restock(b)}>
                      Agregar unidades
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => toggleActive(b)}>
                      {b.active ? 'Desactivar' : 'Activar'}
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
          {!books.length && <p>Sin libros todavía.</p>}
        </Card>
      )}
    </main>
  );
}
