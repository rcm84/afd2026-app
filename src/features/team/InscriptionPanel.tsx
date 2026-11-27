// @ts-nocheck
import {useMemo, useState} from 'react';
import {Card, Heading} from '../../shared/ui';
import {event, msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {useTeamAccess} from './access';

const money = (n) => new Intl.NumberFormat('es-CU', {maximumFractionDigits: 2}).format(Number(n) || 0);
const hospedajeLabel = {tengo: 'Tengo hospedaje', necesito: 'Necesito hospedaje', pago: 'Quiere pago'};

export default function InscriptionPanel() {
  const access = useTeamAccess();
  const isAdmin = !!(access.value?.inscriptionAdmin || access.value?.coordinator);
  const isOps = !!(access.value?.inscriptionOps || access.value?.coordinator);
  const [tab, setTab] = useState(isOps ? 'puerta' : 'lista');
  const [q, setQ] = useState('');
  const [filterProvince, setFilterProvince] = useState('');
  const [filterOrigin, setFilterOrigin] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterVip, setFilterVip] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [prices, setPrices] = useState({local: '', general: '', vip: '', raifd: ''});

  // manual multi-register
  const [form, setForm] = useState({
    name: '', cobertura: '', carnet: '', province: '', municipio: '', localidad: '',
    hospedaje: 'necesito', iglesia_local: '', raifd_ref: '', type: 'miembro',
  });

  const data = useData(
    access.value ? `inscription:${access.value.eventId}` : null,
    async () => {
      const ev = await event();
      const {data: rows, error} = await sb
        .from('participants')
        .select(
          'id,full_name,cobertura,carnet_identidad,province,municipio,localidad,hospedaje,iglesia_local,raifd_ref,origin_kind,is_vip,confirmation_status,price_category,amount_due,registration_number,qr_token,requested_type,created_at',
        )
        .eq('event_id', ev.id)
        .order('created_at', {ascending: false})
        .limit(1000);
      if (error) throw error;
      const {data: settings} = await sb.from('inscription_settings').select('*').eq('event_id', ev.id).maybeSingle();
      const {data: types} = await sb.from('participant_types').select('code,label').eq('event_id', ev.id);
      return {ev, rows: rows || [], settings, types: types || []};
    },
    {cache: false},
  );

  const rows = data.value?.rows || [];
  const settings = data.value?.settings;

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterProvince && r.province !== filterProvince) return false;
      if (filterOrigin && r.origin_kind !== filterOrigin) return false;
      if (filterStatus && r.confirmation_status !== filterStatus) return false;
      if (filterVip === 'yes' && !r.is_vip) return false;
      if (filterVip === 'no' && r.is_vip) return false;
      if (!needle) return true;
      return (
        String(r.full_name || '').toLowerCase().includes(needle) ||
        String(r.carnet_identidad || '').includes(needle) ||
        String(r.qr_token || '').toLowerCase().includes(needle) ||
        String(r.registration_number || '').includes(needle)
      );
    });
  }, [rows, q, filterProvince, filterOrigin, filterStatus, filterVip]);

  const stats = useMemo(() => {
    const byProvince = {};
    const byCobertura = {};
    let vip = 0, local = 0, raifd = 0, general = 0, confirmados = 0;
    for (const r of rows) {
      byProvince[r.province] = (byProvince[r.province] || 0) + 1;
      byCobertura[r.cobertura] = (byCobertura[r.cobertura] || 0) + 1;
      if (r.is_vip) vip++;
      if (r.origin_kind === 'iglesia_local') local++;
      else if (r.origin_kind === 'raifd') raifd++;
      else general++;
      if (r.confirmation_status === 'confirmado') confirmados++;
    }
    return {byProvince, byCobertura, vip, local, raifd, general, confirmados, total: rows.length};
  }, [rows]);

  const provinces = useMemo(() => [...new Set(rows.map((r) => r.province).filter(Boolean))].sort(), [rows]);

  async function confirmOne(p, makeVip = false) {
    if (!isOps || !data.value) return;
    setBusy(true);
    setStatus('');
    try {
      const {error} = await sb.rpc('confirm_participant', {
        p_event: data.value.ev.id,
        p_participant: p.id,
        p_make_vip: makeVip,
      });
      if (error) throw error;
      setStatus(`Confirmado: ${p.full_name}${makeVip ? ' (VIP)' : ''}`);
      data.refresh();
    } catch (e) {
      setStatus(msg(e));
    } finally {
      setBusy(false);
    }
  }

  async function savePrices(e) {
    e.preventDefault();
    if (!isAdmin || !data.value) return;
    setBusy(true);
    setStatus('');
    try {
      const payload = {
        event_id: data.value.ev.id,
        price_local: Number(prices.local || settings?.price_local || 0),
        price_general: Number(prices.general || settings?.price_general || 0),
        price_vip: Number(prices.vip || settings?.price_vip || 0),
        price_raifd: Number(prices.raifd || settings?.price_raifd || 0),
        updated_at: new Date().toISOString(),
      };
      const {error} = await sb.from('inscription_settings').upsert(payload);
      if (error) throw error;
      setStatus('Precios actualizados (CUP).');
      data.refresh();
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  async function registerMany(e) {
    e.preventDefault();
    if (!isOps || !data.value) return;
    setBusy(true);
    setStatus('');
    try {
      const carnet = form.carnet.replace(/\D/g, '');
      if (carnet.length !== 11) throw Error('C.I. debe tener 11 dígitos');
      // Staff registers on behalf: insert row directly then confirm path via RPC needs auth user -
      // Use insert as staff + optional confirm
      const origin = form.raifd_ref.trim() ? 'raifd' : form.iglesia_local.trim() ? 'iglesia_local' : 'general';
      const {data: ins, error} = await sb
        .from('participants')
        .insert({
          event_id: data.value.ev.id,
          full_name: form.name.trim(),
          church: form.iglesia_local.trim(),
          province: form.province.trim(),
          municipio: form.municipio.trim(),
          localidad: form.localidad.trim(),
          cobertura: form.cobertura.trim(),
          carnet_identidad: carnet,
          requested_type: form.type,
          approved_type: form.type,
          consent_version: data.value.ev.privacy_version,
          hospedaje: form.hospedaje,
          iglesia_local: form.iglesia_local.trim(),
          raifd_ref: form.raifd_ref.trim(),
          origin_kind: origin,
          confirmation_status: 'preinscrito',
          price_category: origin === 'raifd' ? 'raifd' : origin === 'iglesia_local' ? 'local' : 'general',
        })
        .select('id,full_name')
        .single();
      if (error) throw error;
      setStatus(`Preinscrito: ${ins.full_name}. Puedes confirmarlo en Puerta.`);
      setForm({...form, name: '', carnet: '', cobertura: ''});
      data.refresh();
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  if (access.value && !isAdmin && !isOps) {
    return (
      <main className="page">
        <p role="alert">Sin acceso a inscripción.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <Heading title="Comisión inscripción">
        {isAdmin && isOps
          ? 'Admin + operaciones'
          : isAdmin
            ? 'Admin: datos, filtros y precios'
            : 'Operaciones: confirmar puerta, VIP y altas'}
      </Heading>

      <div className="row mb-4" style={{gap: 8, flexWrap: 'wrap'}}>
        {(isAdmin || isOps) && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('lista')}>
            Listado / filtros
          </button>
        )}
        {isOps && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('puerta')}>
            Confirmar puerta
          </button>
        )}
        {isOps && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('alta')}>
            Inscribir personas
          </button>
        )}
        {isAdmin && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('precios')}>
            Precios CUP
          </button>
        )}
        <button type="button" className="btn btn-secondary" onClick={() => data.refresh()} disabled={busy}>
          Actualizar
        </button>
      </div>

      <div className="grid-cards mb-4">
        <Card>
          <p className="eyebrow">Total</p>
          <h2>{stats.total}</h2>
          <p className="muted">{stats.confirmados} confirmados</p>
        </Card>
        <Card>
          <p className="eyebrow">VIP</p>
          <h2>
            {settings ? `${settings.vip_used}/${settings.vip_quota}` : stats.vip}
          </h2>
          <p className="muted">Cupo usado</p>
        </Card>
        <Card>
          <p className="eyebrow">Origen</p>
          <h2>
            L {stats.local} · R {stats.raifd} · G {stats.general}
          </h2>
        </Card>
      </div>

      {status && <p role="status">{status}</p>}
      {data.error && <p role="alert">{data.error}</p>}

      {tab === 'lista' && (
        <Card>
          <div className="stack">
            <label>
              Buscar
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, C.I., QR o número" />
            </label>
            <div className="row" style={{gap: 8, flexWrap: 'wrap'}}>
              <select value={filterProvince} onChange={(e) => setFilterProvince(e.target.value)}>
                <option value="">Todas las provincias</option>
                {provinces.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select value={filterOrigin} onChange={(e) => setFilterOrigin(e.target.value)}>
                <option value="">Todo origen</option>
                <option value="iglesia_local">Iglesia local</option>
                <option value="raifd">RAIFD</option>
                <option value="general">General</option>
              </select>
              <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                <option value="">Todo estado</option>
                <option value="preinscrito">Preinscrito</option>
                <option value="confirmado">Confirmado</option>
              </select>
              <select value={filterVip} onChange={(e) => setFilterVip(e.target.value)}>
                <option value="">VIP todos</option>
                <option value="yes">Solo VIP</option>
                <option value="no">No VIP</option>
              </select>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Nombre</th>
                    <th>Provincia</th>
                    <th>Cobertura</th>
                    <th>Origen</th>
                    <th>Hospedaje</th>
                    <th>Estado</th>
                    <th>VIP</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => (
                    <tr key={r.id}>
                      <td>{r.registration_number}</td>
                      <td>{r.full_name}</td>
                      <td>{r.province}</td>
                      <td>{r.cobertura}</td>
                      <td>{r.origin_kind}</td>
                      <td>{hospedajeLabel[r.hospedaje] || r.hospedaje}</td>
                      <td>{r.confirmation_status}</td>
                      <td>{r.is_vip ? 'Sí' : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">
              Por provincia:{' '}
              {Object.entries(stats.byProvince)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' · ') || '—'}
            </p>
          </div>
        </Card>
      )}

      {tab === 'puerta' && isOps && (
        <Card>
          <h2>Confirmar preinscripción</h2>
          <p className="muted">Busca por nombre, C.I. o token QR y acepta. Opcionalmente marca VIP (cupo 100).</p>
          <label>
            Buscar
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, C.I. o QR" />
          </label>
          <div className="stack" style={{marginTop: 16}}>
            {filtered.slice(0, 30).map((p) => (
              <Card key={p.id}>
                <h3>
                  {p.full_name}{' '}
                  <span className="chip">{p.confirmation_status}</span>
                  {p.is_vip && <span className="chip">VIP</span>}
                </h3>
                <p className="muted">
                  #{p.registration_number} · {p.province} · {p.cobertura} · C.I. {p.carnet_identidad}
                </p>
                <p className="muted">QR: {String(p.qr_token || '').slice(0, 8)}…</p>
                {p.confirmation_status !== 'confirmado' && (
                  <div className="row">
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => confirmOne(p, false)}>
                      Confirmar
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => confirmOne(p, true)}>
                      Confirmar + VIP
                    </button>
                  </div>
                )}
              </Card>
            ))}
            {!filtered.length && <p>Sin resultados.</p>}
          </div>
        </Card>
      )}

      {tab === 'alta' && isOps && (
        <Card>
          <h2>Inscribir persona (equipo)</h2>
          <form className="stack" onSubmit={registerMany}>
            <label>
              Nombre
              <input required value={form.name} onChange={(e) => setForm({...form, name: e.target.value})} />
            </label>
            <label>
              Cobertura
              <input required value={form.cobertura} onChange={(e) => setForm({...form, cobertura: e.target.value})} />
            </label>
            <label>
              C.I.
              <input required value={form.carnet} onChange={(e) => setForm({...form, carnet: e.target.value})} maxLength={11} />
            </label>
            <label>
              Provincia
              <input required value={form.province} onChange={(e) => setForm({...form, province: e.target.value})} />
            </label>
            <label>
              Municipio
              <input required value={form.municipio} onChange={(e) => setForm({...form, municipio: e.target.value})} />
            </label>
            <label>
              Localidad
              <input required value={form.localidad} onChange={(e) => setForm({...form, localidad: e.target.value})} />
            </label>
            <label>
              Hospedaje
              <select value={form.hospedaje} onChange={(e) => setForm({...form, hospedaje: e.target.value})}>
                <option value="tengo">Tengo hospedaje</option>
                <option value="necesito">Necesito hospedaje</option>
                <option value="pago">Quiero pago</option>
              </select>
            </label>
            <label>
              Iglesia local
              <input value={form.iglesia_local} onChange={(e) => setForm({...form, iglesia_local: e.target.value})} />
            </label>
            <label>
              RAIFD
              <input value={form.raifd_ref} onChange={(e) => setForm({...form, raifd_ref: e.target.value})} />
            </label>
            <button className="btn btn-primary" disabled={busy}>
              Guardar preinscripción
            </button>
          </form>
        </Card>
      )}

      {tab === 'precios' && isAdmin && (
        <Card>
          <h2>Precios CUP</h2>
          <p className="muted">
            Actual: Local {money(settings?.price_local)} · General {money(settings?.price_general)} · VIP{' '}
            {money(settings?.price_vip)} · RAIFD {money(settings?.price_raifd)}
          </p>
          <form className="stack" onSubmit={savePrices}>
            <label>
              Local
              <input type="number" min={0} step="0.01" value={prices.local} onChange={(e) => setPrices({...prices, local: e.target.value})} placeholder={String(settings?.price_local ?? 0)} />
            </label>
            <label>
              General
              <input type="number" min={0} step="0.01" value={prices.general} onChange={(e) => setPrices({...prices, general: e.target.value})} placeholder={String(settings?.price_general ?? 0)} />
            </label>
            <label>
              VIP
              <input type="number" min={0} step="0.01" value={prices.vip} onChange={(e) => setPrices({...prices, vip: e.target.value})} placeholder={String(settings?.price_vip ?? 0)} />
            </label>
            <label>
              RAIFD
              <input type="number" min={0} step="0.01" value={prices.raifd} onChange={(e) => setPrices({...prices, raifd: e.target.value})} placeholder={String(settings?.price_raifd ?? 0)} />
            </label>
            <button className="btn btn-primary" disabled={busy}>
              Guardar precios
            </button>
          </form>
        </Card>
      )}
    </main>
  );
}
