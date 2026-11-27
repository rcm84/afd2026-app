// @ts-nocheck
import {useEffect, useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {Card, Heading} from '../../shared/ui';
import {event, msg, sb} from '../../lib/supabase/client';
import {owner} from '../../lib/db/offline';
import {useData} from '../../lib/supabase/data';

type GeoProvince = {n: string; m: {n: string; l: string[]}[]};

export default function RegistrationPage() {
  const go = useNavigate();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [provinceName, setProvinceName] = useState('');
  const [municipioName, setMunicipioName] = useState('');
  const [localidadName, setLocalidadName] = useState('');
  const [hospedaje, setHospedaje] = useState('');
  const [iglesiaLocal, setIglesiaLocal] = useState('');
  const [raifdRef, setRaifdRef] = useState('');
  const [geo, setGeo] = useState<GeoProvince[]>([]);
  const [geoError, setGeoError] = useState('');

  useEffect(() => {
    let active = true;
    const base = import.meta.env.BASE_URL || '/';
    Promise.all([
      fetch(`${base}cuba-geo-1.json`).then((r) => {
        if (!r.ok) throw new Error('No se pudieron cargar provincias (1)');
        return r.json();
      }),
      fetch(`${base}cuba-geo-2.json`).then((r) => {
        if (!r.ok) throw new Error('No se pudieron cargar provincias (2)');
        return r.json();
      }),
    ])
      .then(([a, b]) => {
        if (active) setGeo([...(a as GeoProvince[]), ...(b as GeoProvince[])]);
      })
      .catch((e) => {
        if (active) setGeoError(msg(e));
      });
    return () => {
      active = false;
    };
  }, []);

  const cfg = useData('registration', async () => {
    const ev = await event();
    const {data, error} = await sb
      .from('participant_types')
      .select('code,label,self_selectable')
      .eq('event_id', ev.id)
      .order('label');
    if (error) throw error;
    return {ev, types: data};
  });

  const municipalities = useMemo(() => {
    if (!provinceName) return [];
    return geo.find((x) => x.n === provinceName)?.m ?? [];
  }, [geo, provinceName]);

  const localities = useMemo(() => {
    if (!municipioName) return [];
    const list = municipalities.find((x) => x.n === municipioName)?.l ?? [];
    if (list.length === 0) return [municipioName];
    return list;
  }, [municipalities, municipioName]);

  const originHint = raifdRef.trim()
    ? 'Origen: RAIFD'
    : iglesiaLocal.trim()
      ? 'Origen: Iglesia local'
      : 'Origen: General (automático si iglesia y RAIFD van vacíos)';

  async function onSubmit(e) {
    e.preventDefault();
    if (!cfg.value) return;
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') || '').trim();
    const cobertura = String(f.get('cobertura') || '').trim();
    const carnet = String(f.get('carnet') || '').replace(/\D/g, '');
    const type = String(f.get('type') || '');

    if (!name || name.length < 2) {
      setStatus('Escribe nombre y apellidos.');
      return;
    }
    if (!cobertura) {
      setStatus('Escribe la cobertura.');
      return;
    }
    if (carnet.length !== 11) {
      setStatus('El carnet de identidad debe tener exactamente 11 dígitos.');
      return;
    }
    if (!provinceName || !municipioName || !localidadName) {
      setStatus('Completa provincia, municipio y localidad.');
      return;
    }
    if (!hospedaje) {
      setStatus('Selecciona una opción de hospedaje.');
      return;
    }
    if (!type) {
      setStatus('Selecciona el rol ministerial.');
      return;
    }

    setBusy(true);
    setStatus('');
    try {
      if (owner()) throw Error('Cierra la sesión de equipo antes de preinscribirte en este teléfono.');
      const {data: s, error: se} = await sb.auth.getSession();
      if (se) throw se;
      if (s.session && !s.session.user.is_anonymous) {
        throw Error('Cierra la sesión de equipo antes de continuar.');
      }
      if (!s.session) {
        const {error} = await sb.auth.signInAnonymously();
        if (error) throw error;
      }
      const {error} = await sb.rpc('register_participant', {
        p_event: cfg.value.ev.id,
        p_name: name,
        p_cobertura: cobertura,
        p_carnet: carnet,
        p_province: provinceName,
        p_municipio: municipioName,
        p_localidad: localidadName,
        p_requested_type: type,
        p_consent_version: cfg.value.ev.privacy_version,
        p_hospedaje: hospedaje,
        p_iglesia_local: iglesiaLocal.trim(),
        p_raifd_ref: raifdRef.trim(),
      });
      if (error) throw error;
      go('/mi-pase');
    } catch (err) {
      setStatus(msg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page page-narrow">
      <Heading title="Preinscripción">
        Todos los que se inscriben son participantes. El VIP se gestiona solo en la comisión de inscripción.
      </Heading>
      {cfg.error && <p role="alert">{cfg.error}</p>}
      {geoError && <p role="alert">{geoError}</p>}
      {cfg.value && !cfg.value.ev.registration_open && <p>La inscripción está cerrada.</p>}
      {cfg.value?.ev.registration_open && (
        <Card>
          <form className="stack" onSubmit={onSubmit}>
            <label>
              Nombre y apellidos
              <input required name="name" minLength={2} maxLength={150} autoComplete="name" />
            </label>
            <label>
              Cobertura
              <input required name="cobertura" minLength={1} maxLength={150} />
            </label>
            <label>
              C.I (Carnet de identidad)
              <input
                required
                name="carnet"
                inputMode="numeric"
                pattern="[0-9]{11}"
                maxLength={11}
                minLength={11}
                placeholder="11 dígitos"
                onInput={(ev) => {
                  const t = ev.currentTarget;
                  t.value = t.value.replace(/\D/g, '').slice(0, 11);
                }}
              />
            </label>
            <label>
              Provincia
              <select
                required
                value={provinceName}
                onChange={(ev) => {
                  setProvinceName(ev.target.value);
                  setMunicipioName('');
                  setLocalidadName('');
                }}
              >
                <option value="">{geo.length ? 'Selecciona provincia' : 'Cargando provincias…'}</option>
                {geo.map((p) => (
                  <option key={p.n} value={p.n}>
                    {p.n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Municipio
              <select
                required
                value={municipioName}
                onChange={(ev) => {
                  setMunicipioName(ev.target.value);
                  setLocalidadName('');
                }}
              >
                <option value="">{provinceName ? 'Selecciona municipio' : 'Primero elige provincia'}</option>
                {municipalities.map((m) => (
                  <option key={m.n} value={m.n}>
                    {m.n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Localidad
              <select required value={localidadName} onChange={(ev) => setLocalidadName(ev.target.value)}>
                <option value="">{municipioName ? 'Selecciona localidad' : 'Primero elige municipio'}</option>
                {localities.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="stack" style={{border: '1px solid var(--borde-suave)', borderRadius: 12, padding: 14}}>
              <legend style={{fontWeight: 650}}>Hospedaje</legend>
              <label className="check-label">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'tengo'}
                  onChange={() => setHospedaje('tengo')}
                />
                Tengo hospedaje
              </label>
              <label className="check-label">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'necesito'}
                  onChange={() => setHospedaje('necesito')}
                />
                Necesito hospedaje
              </label>
              <label className="check-label">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'pago'}
                  onChange={() => setHospedaje('pago')}
                />
                Quiero hospedaje pago
              </label>
            </fieldset>
            <label>
              Iglesia local (opcional)
              <input
                value={iglesiaLocal}
                onChange={(ev) => setIglesiaLocal(ev.target.value)}
                maxLength={150}
                placeholder="Nombre de la iglesia local"
              />
            </label>
            <label>
              RAIFD (opcional)
              <input
                value={raifdRef}
                onChange={(ev) => setRaifdRef(ev.target.value)}
                maxLength={150}
                placeholder="Referencia RAIFD — se validará en comisión"
              />
            </label>
            <p className="muted">{originHint}</p>
            <label>
              Rol ministerial
              <select required name="type" defaultValue="">
                <option value="" disabled>
                  Selecciona rol
                </option>
                {cfg.value.types.map((t) => (
                  <option value={t.code} key={t.code}>
                    {t.label}
                    {!t.self_selectable ? ' · requiere aprobación' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="check-label">
              <input required type="checkbox" />
              Acepto el aviso de privacidad.
            </label>
            <button className="btn btn-primary btn-large" disabled={busy || !geo.length}>
              {busy ? 'Guardando…' : 'Preinscribirme'}
            </button>
            {status && <p role="alert">{status}</p>}
          </form>
        </Card>
      )}
    </main>
  );
}
