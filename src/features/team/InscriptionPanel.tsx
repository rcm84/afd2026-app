// @ts-nocheck
import {useEffect, useMemo, useState} from 'react';
import {BrandActivity, Card, Heading} from '../../shared/ui';
import {msg, sb} from '../../lib/supabase/client';
import {useData} from '../../lib/supabase/data';
import {Link} from 'react-router-dom';
import {useTeamAccess} from './access';
import {activeParticipantRows, countLodgingRequestsIfReady} from './lodgingCounts';
import RegistrationForm from '../registration/RegistrationForm';
import {
  buildPriceSettingsPayload,
  canEditRegistrationPrices,
  isMissingPriceConfigurationColumns,
  isPriceConfigured,
  REGISTRATION_PRICE_CATEGORIES,
} from './registrationPriceConfig';

const money = (n) => new Intl.NumberFormat('es-CU', {maximumFractionDigits: 2}).format(Number(n) || 0);
const hospedajeLabel = {tengo: 'Tengo hospedaje', necesito: 'Necesito hospedaje', pago: 'Quiere pago'};
const maskedIdentity = (value) => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}` : '—';
};

export default function InscriptionPanel() {
  const access = useTeamAccess();
  const coordinator = !!access.value?.coordinator;
  const isAdmin = canEditRegistrationPrices(access.value);
  const isOps = !!access.value?.inscriptionOps;
  const canOperate = isAdmin || isOps;
  const canAccess = coordinator || isAdmin || isOps;
  const [tab, setTab] = useState(isOps ? 'puerta' : 'lista');
  const [q, setQ] = useState('');
  const [filterProvince, setFilterProvince] = useState('');
  const [filterOrigin, setFilterOrigin] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterVip, setFilterVip] = useState('');
  const [filterHospedaje, setFilterHospedaje] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [prices, setPrices] = useState({local: '', general: '', vip: '', raifd: ''});
  const [priceConfiguredOverrides, setPriceConfiguredOverrides] = useState({});

  const data = useData(
    canAccess ? `inscription:${access.value.eventId}:${isOps ? 'ops' : 'admin'}` : null,
    async () => {
      if (!canAccess || !access.value) throw Error('Sin acceso a inscripción.');
      const eventId = access.value.eventId;
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const {data: page, error} = await sb
          .from('participants')
          .select(canOperate
            ? 'id,full_name,cobertura,province,hospedaje,origin_kind,is_vip,confirmation_status,registration_number,created_at,status,carnet_identidad,qr_token'
            : 'id,full_name,cobertura,province,hospedaje,origin_kind,is_vip,confirmation_status,registration_number,created_at,status')
          .eq('event_id', eventId)
          .eq('status', 'active')
          .order('created_at', {ascending: false})
          .order('id', {ascending: true})
          .range(offset, offset + 499);
        if (error) throw error;
        rows.push(...(page || []));
        if (!page || page.length < 500) break;
      }
      if (access.value.coordinator) {
        return {ev: {id: eventId}, rows, settings: null, priceConfigSchemaAvailable: false};
      }
      const settingsFields = 'vip_used,price_local,price_general,price_vip,price_raifd';
      const configuredFields = `${settingsFields},price_local_configured,price_general_configured,price_raifd_configured,price_vip_configured`;
      const {data: settings, error: settingsError} = await sb
        .from('inscription_settings')
        .select(configuredFields)
        .eq('event_id', eventId)
        .maybeSingle();
      if (settingsError) {
        if (!isMissingPriceConfigurationColumns(settingsError)) throw settingsError;
        const {data: legacySettings, error: legacySettingsError} = await sb
          .from('inscription_settings')
          .select(settingsFields)
          .eq('event_id', eventId)
          .maybeSingle();
        if (legacySettingsError) throw legacySettingsError;
        return {ev: {id: eventId}, rows, settings: legacySettings, priceConfigSchemaAvailable: false};
      }
      return {ev: {id: eventId}, rows, settings, priceConfigSchemaAvailable: true};
    },
    {cache: false},
  );

  const rows = useMemo(() => activeParticipantRows(data.value?.rows || []), [data.value?.rows]);
  const settings = data.value?.settings;
  const priceConfigSchemaAvailable = data.value?.priceConfigSchemaAvailable;
  useEffect(() => {
    setPriceConfiguredOverrides({});
  }, [settings]);
  const isCategoryConfigured = (categoryKey) => Object.prototype.hasOwnProperty.call(priceConfiguredOverrides, categoryKey)
    ? priceConfiguredOverrides[categoryKey] === true
    : isPriceConfigured(settings, categoryKey);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterProvince && r.province !== filterProvince) return false;
      if (filterOrigin && r.origin_kind !== filterOrigin) return false;
      if (filterStatus && r.confirmation_status !== filterStatus) return false;
      if (filterVip === 'yes' && !r.is_vip) return false;
      if (filterVip === 'no' && r.is_vip) return false;
      if (filterHospedaje && r.hospedaje !== filterHospedaje) return false;
      if (!needle) return true;
      return (
        String(r.full_name || '').toLowerCase().includes(needle) ||
        (canOperate && String(r.carnet_identidad || '').includes(needle)) ||
        (canOperate && String(r.qr_token || '').toLowerCase().includes(needle)) ||
        String(r.registration_number || '').includes(needle)
      );
    });
  }, [rows, q, filterProvince, filterOrigin, filterStatus, filterVip, filterHospedaje, canOperate]);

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

  const vipUsed = Math.max(0, Number(settings?.vip_used ?? stats.vip) || 0);
  const vipRemaining = Math.max(0, 100 - vipUsed);
  const canAssignVip = Boolean(settings) && vipRemaining > 0;

  const lodgingCounts = useMemo(() => countLodgingRequestsIfReady(rows, {
    identityAvailable: canOperate,
    loaded: !!data.value,
    hasError: !!data.error,
  }), [rows, canOperate, data.value, data.error]);

  const provinces = useMemo(() => [...new Set(rows.map((r) => r.province).filter(Boolean))].sort(), [rows]);

  async function confirmOne(p, makeVip = false) {
    if (!canOperate || !data.value) return;
    setBusy(true);
    setBusyLabel('Confirmando inscripción…');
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
      const errorMessage = String(e?.message ?? '');
      setStatus(errorMessage.includes('VIP_QUOTA_EXHAUSTED')
        ? 'Se agotaron las 100 plazas VIP. Puedes confirmar a esta persona sin VIP.'
        : msg(e));
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  }

  async function savePrices(e) {
    e.preventDefault();
    if (!isAdmin || !data.value) return;
    if (!priceConfigSchemaAvailable) {
      setStatus('No se puede guardar: el backend no expone los flags de configuración explícita; los precios quedan en solo lectura.');
      return;
    }
    setBusy(true);
    setBusyLabel('Guardando precios…');
    setStatus('');
    try {
      const payload = buildPriceSettingsPayload({
        eventId: data.value.ev.id,
        prices,
        configuredOverrides: priceConfiguredOverrides,
        settings,
        updatedAt: new Date().toISOString(),
      });
      const {error} = await sb.from('inscription_settings').upsert(payload);
      if (error) throw error;
      setStatus('Precios y configuración explícita actualizados (CUP).');
      data.refresh();
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
      setBusyLabel('');
    }
  }

  if (!access.value) {
    return (
      <main className="page">
        <p role={access.error ? 'alert' : 'status'}>
          {access.error || 'Verificando permisos de inscripción…'}
        </p>
      </main>
    );
  }

  if (!canAccess) {
    return (
      <main className="page">
        <p role="alert">Sin acceso a inscripción.</p>
      </main>
    );
  }

  return (
    <main className="page">
      <Heading title="Comisión inscripción">
        {coordinator
          ? 'Coordinación: vista de solo lectura.'
          : isAdmin && isOps
          ? 'Admin + operaciones'
          : isAdmin
            ? 'Admin: control completo de Inscripción'
            : 'Operaciones: confirmar puerta, VIP y altas'}
      </Heading>
      <BrandActivity active={busy||data.loading} label={busy?busyLabel:(data.value?'Actualizando inscripción…':'Cargando inscripción…')}/>

      <div className="row mb-4" style={{gap: 8, flexWrap: 'wrap'}}>
        {(coordinator || isAdmin || isOps) && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('lista')}>
            Listado / filtros
          </button>
        )}
        {canOperate && (
          <button type="button" className="btn btn-secondary" onClick={() => setTab('puerta')}>
            Confirmar puerta
          </button>
        )}
        {canOperate && (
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
        {canAccess && !coordinator && <Link className="btn btn-secondary" to="/equipo/inscripcion-qr">Revisión QR (bloqueada)</Link>}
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
            {settings ? `${vipUsed}/100` : `${stats.vip}/100`}
          </h2>
          <p className="muted">Asignaciones VIP (máximo fijo: 100)</p>
        </Card>
        <Card>
          <p className="eyebrow">Origen</p>
          <h2>
            L {stats.local} · R {stats.raifd} · G {stats.general}
          </h2>
        </Card>
      </div>

      <Card>
        <div className="stack">
          <h2>Hospedaje: personas activas únicas</h2>
          {lodgingCounts ? <>
            <p className="muted">{lodgingCounts.totalUnique} personas con C.I. válida; se cuentan preinscritos y confirmados sin duplicar por C.I.</p>
            <div className="row" style={{gap: 16, flexWrap: 'wrap'}}>
              {Object.entries(lodgingCounts.byPreference).map(([preference, count]) => (
                <p key={preference}>
                  <strong>{hospedajeLabel[preference]}:</strong> {count.preinscrito} preinscritos + {count.confirmado} confirmados = {count.total}
                </p>
              ))}
            </div>
            {lodgingCounts.needsReview > 0 && (
              <p role="status">{lodgingCounts.needsReview} persona(s) con preferencia ausente o contradictoria requieren revisión manual; no se asignaron a un grupo.</p>
            )}
            {lodgingCounts.needsIdentityReview > 0 && (
              <p role="status">{lodgingCounts.needsIdentityReview} registro(s) sin C.I. válida se excluyeron del conteo para evitar duplicados y requieren revisión manual.</p>
            )}
          </> : !canOperate ? (
            <p role="status">Conteo no disponible para este perfil: la consulta omite C.I. deliberadamente y sin ella no se puede deduplicar. No se muestra cero ni se descarga C.I.; queda pendiente una agregación autorizada del backend que devuelva solo totales.</p>
          ) : data.error ? (
            <p role="status">No se pudo calcular el conteo de hospedaje; las cifras anteriores no se muestran.</p>
          ) : (
            <p role="status">Cargando conteo de hospedaje…</p>
          )}
        </div>
      </Card>

      {status && <p role="status">{status}</p>}
      {data.error && <p role="alert">{data.error}</p>}

      {tab === 'lista' && (
        <Card>
          <div className="stack">
            <label>
              Buscar
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={canOperate ? 'Nombre, C.I., QR o número' : 'Nombre o número'} />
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
              <select value={filterHospedaje} onChange={(e) => setFilterHospedaje(e.target.value)}>
                <option value="">Todo hospedaje</option>
                <option value="necesito">Necesita hospedaje</option>
                <option value="tengo">Ya tiene hospedaje</option>
                <option value="pago">Quiere hospedaje pago</option>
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

      {tab === 'puerta' && canOperate && (
        <Card>
          <h2>Confirmar preinscripción</h2>
          <p className="muted">Busca por nombre, C.I. o token QR y confirma. El máximo de 100 aplica solo a las asignaciones VIP; no limita el total ni las confirmaciones sin VIP.</p>
          {settings && vipRemaining === 0 && <p role="status">Se agotaron las 100 plazas VIP. Puedes seguir confirmando personas sin asignarles VIP.</p>}
          {!settings && <p role="status">La asignación VIP está deshabilitada hasta que exista configuración de inscripción. La confirmación sin VIP requiere su tarifa configurada.</p>}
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
                  #{p.registration_number} · {p.province} · {p.cobertura} · C.I. {maskedIdentity(p.carnet_identidad)}
                </p>
                {p.confirmation_status !== 'confirmado' && (
                  <div className="row">
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => confirmOne(p, false)}>
                      Confirmar
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy || !canAssignVip} onClick={() => confirmOne(p, true)}>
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

      {tab === 'alta' && canOperate && (
        <div className="stack">
          <p className="muted">El formulario público no muestra Servicios ni Venta de alimento. Esas opciones de Local solo aparecen en Inscripción y se guardan con la persona registrada desde aquí.</p>
          <p className="muted">Cada envío crea una persona y su propio QR. No hay límite global de personas; una C.I. repetida se rechaza sin devolver el pase anterior.</p>
          <RegistrationForm mode="team" />
        </div>
      )}

      {tab === 'precios' && isAdmin && (
        <Card>
          <h2>Precios CUP</h2>
          <p className="muted">
            Actual: Local {money(settings?.price_local)} · General {money(settings?.price_general)} · VIP{' '}
            {money(settings?.price_vip)} · RAIFD {money(settings?.price_raifd)}
          </p>
          <p className="muted">Al marcar VIP, el precio VIP sustituye al precio de la categoría; no se suma.</p>
          {priceConfigSchemaAvailable === false && (
            <p role="alert">No se pudieron leer los flags de configuración por categoría. Los importes se muestran en solo lectura hasta que el backend vuelva a exponerlos.</p>
          )}
          <p className="muted">Cada tarifa debe marcarse por separado como configurada. Un importe de 0 CUP es válido solo si su casilla está marcada.</p>
          <form className="stack" onSubmit={savePrices}>
            {REGISTRATION_PRICE_CATEGORIES.map(({key, label, amountField}) => (
              <div className="stack" key={key}>
                <label>
                  {label} (CUP)
                  <input
                    aria-label={`Precio ${label} en CUP`}
                    type="number"
                    min={0}
                    step="0.01"
                    value={prices[key]}
                    onChange={(e) => setPrices({...prices, [key]: e.target.value})}
                    placeholder={String(settings?.[amountField] ?? 0)}
                    disabled={busy || !priceConfigSchemaAvailable}
                  />
                </label>
                <label className="row" style={{gap: 8, alignItems: 'center'}}>
                  <input
                    aria-label={`Precio ${label} configurado explícitamente`}
                    type="checkbox"
                    checked={isCategoryConfigured(key)}
                    onChange={(e) => setPriceConfiguredOverrides({...priceConfiguredOverrides, [key]: e.target.checked})}
                    disabled={busy || !priceConfigSchemaAvailable}
                  />
                  Configurado explícitamente (incluye 0 CUP)
                </label>
              </div>
            ))}
            <button className="btn btn-primary" disabled={busy || !priceConfigSchemaAvailable}>
              Guardar precios
            </button>
          </form>
        </Card>
      )}
    </main>
  );
}
