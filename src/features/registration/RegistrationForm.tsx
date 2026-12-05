// @ts-nocheck
import {useEffect, useMemo, useState} from 'react';
import {useNavigate} from 'react-router-dom';
import {QRCodeCanvas} from 'qrcode.react';
import {BrandActivity, Card, Heading} from '../../shared/ui';
import {event, msg, sb} from '../../lib/supabase/client';
import {owner} from '../../lib/db/offline';
import {useData} from '../../lib/supabase/data';
import {REGISTRATION_ORIGINS, registrationOriginPayload} from './registrationOrigin.js';

type GeoProvince = {n: string; m: {n: string; l: string[]}[]};

type RegistrationFormProps = {
  mode?: 'public' | 'team';
};

function registrationErrorMessage(error) {
  const message = String(error?.message ?? error?.details ?? '');
  if (message.includes('DUPLICATE_CI') || message.includes('participants_event_carnet_uidx')) {
    return 'Esta C.I. ya tiene una inscripción en este evento. No se creó otra inscripción ni se devolvió un QR existente.';
  }
  if (message.includes('PARTICIPANT_ALREADY_REGISTERED')) {
    return 'Esta sesión ya tiene su pase. No se creó otra inscripción.';
  }
  if (message.includes('RAIFD_NAME_NOT_VERIFIED')) {
    return 'El servidor no pudo verificar este nombre en el directorio RAIFD. Confirma la afiliación con RAIFD; no se guardó como RAIFD.';
  }
  if (message.includes('VIP_QUOTA_EXHAUSTED')) {
    return 'No quedan plazas VIP. Puedes confirmar a la persona sin asignarle VIP.';
  }
  if (message.includes('REGISTRATION_CLOSED_OR_CONSENT_CHANGED')) {
    return 'La inscripción pública está cerrada o cambió el aviso de privacidad. Actualiza la página y verifica con Inscripción.';
  }
  if (error?.code === '23505') {
    return 'La base rechazó la operación por una regla de unicidad. No se creó otro pase; revisa la C.I.';
  }
  return msg(error);
}

export default function RegistrationForm({mode = 'public'}: RegistrationFormProps) {
  const go = useNavigate();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [provinceName, setProvinceName] = useState('');
  const [municipioName, setMunicipioName] = useState('');
  const [localidadName, setLocalidadName] = useState('');
  const [hospedaje, setHospedaje] = useState('');
  const [originKind, setOriginKind] = useState('');
  const [localActivities, setLocalActivities] = useState([]);
  const [participantName, setParticipantName] = useState('');
  const [issuedPass, setIssuedPass] = useState(null);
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

  const originHint = originKind === 'raifd'
    ? 'Procedencia seleccionada: RAIFD.'
    : originKind === 'iglesia_local'
      ? 'Procedencia seleccionada: Local.'
      : originKind === 'general'
        ? 'Procedencia seleccionada: General.'
        : 'Selecciona una sola procedencia.';
  function setLocalActivity(activity, checked) {
    setLocalActivities((current) => checked
      ? [...new Set([...current, activity])]
      : current.filter((item) => item !== activity));
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (!cfg.value) return;
    const form = e.currentTarget;
    const f = new FormData(form);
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
    if (!originKind) {
      setStatus('Selecciona una sola procedencia: RAIFD, Local o General.');
      return;
    }

    if (mode === 'team') setIssuedPass(null);
    setBusy(true);
    setStatus('');
    try {
      const payload = {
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
        ...registrationOriginPayload(originKind, localActivities, mode),
      };

      const {data: sessionData, error: sessionError} = await sb.auth.getSession();
      if (sessionError) throw sessionError;
      let registrationSession = sessionData.session;

      if (mode === 'team') {
        if (!registrationSession?.user?.id || registrationSession.user.is_anonymous) {
          throw Error('Inicia sesión con una cuenta activa de Inscripción para registrar a una persona.');
        }
        const {data: result, error: registerError} = await sb.rpc('register_inscription_participant', payload);
        if (registerError) throw registerError;
        if (!result?.qr_token || !result?.registration_number) {
          throw Error('El servidor no devolvió el pase recién creado; no se mostrará un QR anterior.');
        }
        setIssuedPass({
          event: cfg.value.ev.id,
          name,
          registrationNumber: result.registration_number,
          qrToken: result.qr_token,
          typeLabel: cfg.value.types.find((item) => item.code === result.approved_type)?.label || result.approved_type,
        });
        setStatus(`Pase creado para ${name}. Puedes guardar el QR y registrar otra persona.`);
        form.reset();
        setProvinceName('');
        setMunicipioName('');
        setLocalidadName('');
        setHospedaje('');
        setOriginKind('');
        setLocalActivities([]);
        setParticipantName('');
        return;
      }

      if (owner()) throw Error('Cierra la sesión de equipo antes de preinscribirte en este teléfono.');
      if (registrationSession && !registrationSession.user.is_anonymous) {
        throw Error('Cierra la sesión de equipo antes de continuar.');
      }
      if (!registrationSession) {
        const {data: anonymousData, error: anonymousError} = await sb.auth.signInAnonymously();
        if (anonymousError) throw anonymousError;
        registrationSession = anonymousData.session;
      }
      if (!registrationSession?.user?.id) throw Error('No se pudo establecer una sesión individual de preinscripción.');

      // A public browser/session is for one person only. If an earlier submit
      // committed but its response was lost, return to that person's pass
      // instead of letting the RPC return the same row for another C.I.
      const {data:existing, error:existingError} = await sb
        .from('participants')
        .select('id')
        .eq('event_id', cfg.value.ev.id)
        .eq('user_id', registrationSession.user.id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing) {
        go('/mi-pase');
        return;
      }

      const {error: registerError} = await sb.rpc('register_participant', payload);
      if (registerError) throw registerError;
      go('/mi-pase');
    } catch (err) {
      setStatus(registrationErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const canShowForm = Boolean(cfg.value?.ev.registration_open);

  return (
    <>
      <Heading title={mode === 'team' ? 'Inscribir una persona' : 'Preinscripción'}>
        Todos los que se inscriben son participantes. El VIP se gestiona solo en la comisión de inscripción.
      </Heading>
      <BrandActivity active={cfg.loading||(!geo.length&&!geoError)} label={cfg.loading?'Cargando datos de inscripción…':'Cargando localidades…'}/>
      {cfg.error && <p role="alert">{cfg.error}</p>}
      {geoError && <p role="alert">{geoError}</p>}
      {cfg.value && !cfg.value.ev.registration_open && <p>La inscripción está cerrada.</p>}
      {canShowForm && (
        <Card>
          {mode === 'public' && <p className="help">Este formulario es individual: completa los datos de una persona y, al guardar, se mostrará su pase.</p>}
          {mode === 'team' && <p className="help">Registra una persona por envío. Se generará el QR de esa persona; después puedes registrar a otra con los mismos campos.</p>}
          <form className="stack" onSubmit={onSubmit}>
            <label>
              Nombre y apellidos
              <input
                required
                name="name"
                minLength={2}
                maxLength={150}
                autoComplete="name"
                value={participantName}
                onChange={(ev) => setParticipantName(ev.target.value)}
              />
            </label>
            <label>
               Red Apostólica/ Denominación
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
            <fieldset className="stack registration-choice-set">
              <legend>Hospedaje</legend>
              <label className="check-label registration-choice">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'tengo'}
                  onChange={() => setHospedaje('tengo')}
                />
                <span>Tengo hospedaje</span>
              </label>
              <label className="check-label registration-choice">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'necesito'}
                  onChange={() => setHospedaje('necesito')}
                />
                <span>Necesito hospedaje</span>
              </label>
              <label className="check-label registration-choice">
                <input
                  type="radio"
                  name="hospedaje"
                  required
                  checked={hospedaje === 'pago'}
                  onChange={() => setHospedaje('pago')}
                />
                <span>Quiero hospedaje pago</span>
              </label>
            </fieldset>
            <fieldset className="stack registration-choice-set" aria-describedby="origin-help">
              <legend>Red Apostólica/ Denominación</legend>
              {REGISTRATION_ORIGINS.map(({value, label}) => (
                <label className="check-label registration-choice" key={value}>
                  <input
                    type="radio"
                    name="origin_kind"
                    value={value}
                    required
                    checked={originKind === value}
                    onChange={() => setOriginKind(value)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <p className="muted" id="origin-help">{originHint}</p>
            {mode === 'team' && originKind === 'iglesia_local' && (
              <fieldset className="stack registration-choice-set">
                <legend>Opciones para Local</legend>
                <label className="check-label registration-choice">
                  <input
                    type="checkbox"
                    checked={localActivities.includes('servicios')}
                    onChange={(ev) => setLocalActivity('servicios', ev.target.checked)}
                  />
                  <span>Servicios</span>
                </label>
                <label className="check-label registration-choice">
                  <input
                    type="checkbox"
                    checked={localActivities.includes('venta_alimento')}
                    onChange={(ev) => setLocalActivity('venta_alimento', ev.target.checked)}
                  />
                  <span>Venta de alimento</span>
                </label>
                <p className="help">Puedes elegir una o ambas opciones; quedan guardadas con la inscripción.</p>
              </fieldset>
            )}
            {originKind === 'raifd' && participantName.trim() && (
              <p role="status" aria-live="polite">
                El servidor verificará el nombre contra el directorio RAIFD. Las entradas dudosas requieren revisión manual; si no puede validar una coincidencia clara, no guardará la inscripción como RAIFD.
              </p>
            )}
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
              {busy ? 'Guardando…' : mode === 'team' ? 'Registrar y generar pase' : 'Preinscribirme'}
            </button>
            <BrandActivity active={busy} label="Guardando inscripción…"/>
            {status && <p role="alert">{status}</p>}
          </form>
        </Card>
      )}
      {mode === 'team' && issuedPass && (
        <Card className="pass card-gold">
          <h2>{issuedPass.name}</h2>
          <p>Folio {issuedPass.registrationNumber}</p>
          <p className="text-primario">{issuedPass.typeLabel}</p>
          <div className="qr-wrap">
            <QRCodeCanvas
              value={`AFD1:${issuedPass.event}:${issuedPass.qrToken}`}
              size={240}
              marginSize={4}
              bgColor="#FFFFFF"
              fgColor="#000000"
            />
          </div>
          <p className="muted">Este QR corresponde a la persona recién registrada. Guárdalo antes de continuar con otra.</p>
        </Card>
      )}
    </>
  );
}
