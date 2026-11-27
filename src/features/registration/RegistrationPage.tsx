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
  const [localidadQuery, setLocalidadQuery] = useState('');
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

  const municipalities = useMemo(
    () => geo.find((x) => x.n === provinceName)?.m ?? [],
    [geo, provinceName],
  );
  const localities = useMemo(() => {
    const list = municipalities.find((x) => x.n === municipioName)?.l ?? [];
    const q = localidadQuery.trim().toLowerCase();
    return q ? list.filter((name) => name.toLowerCase().includes(q)) : list;
  }, [municipalities, municipioName, localidadQuery]);

  return (
    <main className="page page-narrow">
      <Heading title="Preinscripción">
        Todos los que se inscriben son participantes. El rol define tu manilla.
      </Heading>
      {cfg.error && <p role="alert">{cfg.error}</p>}
      {geoError && <p role="alert">{geoError}</p>}
      {cfg.value && !cfg.value.ev.registration_open && <p>La inscripción está cerrada.</p>}
      {cfg.value?.ev.registration_open && (
        <Card>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!cfg.value) return;
              const f = new FormData(e.currentTarget);
              const carnet = String(f.get('carnet') || '').replace(/\D/g, '');
              if (carnet.length !== 11) {
                setStatus('El carnet de identidad debe tener exactamente 11 dígitos.');
                return;
              }
              if (!provinceName || !municipioName || !localidadName) {
                setStatus('Selecciona provincia, municipio y localidad.');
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
                const {error} = await sb.rpc('register_participant' as any, {
                  p_event: cfg.value.ev.id,
                  p_name: String(f.get('name')),
                  p_cobertura: String(f.get('cobertura')),
                  p_carnet: carnet,
                  p_province: provinceName,
                  p_municipio: municipioName,
                  p_localidad: localidadName,
                  p_requested_type: String(f.get('type')),
                  p_consent_version: cfg.value.ev.privacy_version,
                } as any);
                if (error) throw error;
                go('/mi-pase');
              } catch (err) {
                setStatus(msg(err));
              } finally {
                setBusy(false);
              }
            }}
          >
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
                  setLocalidadQuery('');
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
                disabled={!provinceName}
                onChange={(ev) => {
                  setMunicipioName(ev.target.value);
                  setLocalidadName('');
                  setLocalidadQuery('');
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
              <input
                type="search"
                value={localidadQuery || localidadName}
                disabled={!municipioName}
                placeholder={municipioName ? 'Busca o elige localidad' : 'Primero elige municipio'}
                onChange={(ev) => {
                  setLocalidadQuery(ev.target.value);
                  setLocalidadName('');
                }}
                onFocus={() => {
                  if (localidadName) setLocalidadQuery(localidadName);
                }}
                autoComplete="off"
              />
              {municipioName && (
                <select
                  required
                  size={Math.min(8, Math.max(3, localities.length || 3))}
                  value={localidadName}
                  onChange={(ev) => {
                    setLocalidadName(ev.target.value);
                    setLocalidadQuery(ev.target.value);
                  }}
                  style={{marginTop: 8}}
                >
                  <option value="">Selecciona localidad</option>
                  {localities.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              )}
            </label>
            <label>
              Rol ministerial
              <select required name="type">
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
              Preinscribirme
            </button>
            {status && <p role="alert">{status}</p>}
          </form>
        </Card>
      )}
    </main>
  );
}
