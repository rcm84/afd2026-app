// @ts-nocheck
import {useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {Html5Qrcode, Html5QrcodeSupportedFormats} from 'html5-qrcode';
import {Card, Heading} from '../../shared/ui';
import {sb} from '../../lib/supabase/client';
import {useTeamAccess} from './access';
import {canReviewRegistrationQr, createRegistrationQrActions, isQrReviewEnabled, QR_REVIEW_MIGRATION_APPROVED} from './registrationQrReview.js';

const errorText = {
  UNAUTHENTICATED: 'Inicia sesión con tu cuenta de equipo.',
  FORBIDDEN: 'Tu cuenta no tiene el alcance de Inscripción requerido.',
  INVALID_QR: 'El QR no corresponde a este evento o no tiene un formato válido.',
  NOT_FOUND: 'No se encontró una inscripción para ese QR en este evento.',
  CONFIGURATION_MISSING: 'Falta la configuración de precios para este evento; no se creará una por defecto.',
  INVALID_PRICE_CATEGORY: 'La categoría de precio no es válida para esta inscripción.',
  PARTICIPANT_INELIGIBLE: 'Esta inscripción no se puede aprobar en su estado actual.',
  VIP_QUOTA_EXHAUSTED: 'Se agotaron las 100 plazas VIP. La confirmación sin VIP puede continuar.',
  ALREADY_CONFIRMED: 'Esta inscripción ya fue confirmada.',
  CONFLICT: 'La inscripción cambió. Vuelve a consultarla antes de intentar otra acción.',
  QR_NOT_LOOKED_UP: 'Primero consulta un QR válido.',
  FEATURE_DISABLED: 'La revisión QR permanece desactivada.',
  INVALID_REQUEST: 'La solicitud no es válida.',
  BACKEND_UNAVAILABLE: 'La revisión QR no está disponible en el servidor.',
};

const categoryLabel = {
  local: 'Local',
  general: 'General',
  raifd: 'RAIFD',
  vip: 'VIP',
};

const money = (value) => new Intl.NumberFormat('es-CU', {maximumFractionDigits: 2}).format(Number(value) || 0);

export default function RegistrationQrReviewPage() {
  const enabled = isQrReviewEnabled(import.meta.env.VITE_AFD2026_REGISTRATION_QR_REVIEW, QR_REVIEW_MIGRATION_APPROVED);
  if (!enabled) {
    return <RegistrationQrReviewDisabledPage/>;
  }
  return <RegistrationQrReviewEnabledPage/>;
}

function RegistrationQrReviewDisabledPage() {
  return (
    <main className="page page-narrow stack">
      <Heading title="Revisión QR de Inscripción">Comisión Inscripción</Heading>
      <Card>
        <h2>Función desactivada</h2>
        <p>La integración está preparada detrás de una compuerta apagada. Mientras siga así, esta pantalla no consulta las RPC ni solicita acceso a la cámara. Falta una prueba controlada con una cuenta autorizada de Inscripción y la autorización explícita para activarla; la confirmación seguirá siendo una acción separada del escaneo.</p>
        <p>El servidor debe exigir el flag de la tarifa elegida: 0 CUP solo es válido si está configurado explícitamente; si falta la configuración o el importe, debe bloquear sin crear valores por defecto.</p>
        <p>El límite VIP es fijo: 100 asignaciones por evento. Al agotarse, solo se bloquea asignar VIP; las confirmaciones sin VIP continúan disponibles.</p>
        <p>Escanear un pase copiable nunca debe confirmar automáticamente. Esta vista permanece bloqueada; no llama a <code>confirm_participant</code>.</p>
        <Link className="btn btn-secondary" to="/equipo/inscripcion-comision">Volver a Inscripción</Link>
      </Card>
    </main>
  );
}

function RegistrationQrReviewEnabledPage() {
  const access = useTeamAccess();
  const [coordinatorScope, setCoordinatorScope] = useState(false);
  const [scopeChecked, setScopeChecked] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [participant, setParticipant] = useState(null);
  const [makeVip, setMakeVip] = useState(false);
  const manualInput = useRef(null);
  const actions = useRef(null);
  const busyRef = useRef(false);
  const lookupRef = useRef(null);
  const eventId = access.value?.eventId;
  const userId = access.value?.userId;
  const coordinator = !!access.value?.coordinator;
  const enabled = isQrReviewEnabled(import.meta.env.VITE_AFD2026_REGISTRATION_QR_REVIEW, QR_REVIEW_MIGRATION_APPROVED);

  useEffect(() => {
    let cancelled = false;
    setScopeChecked(false);
    setCoordinatorScope(false);

    if (!eventId || !userId || !coordinator) {
      setScopeChecked(true);
      return () => { cancelled = true; };
    }

    async function verifyExplicitCoordinatorScope() {
      try {
        const {data: memberships, error: membershipError} = await sb
          .from('commission_members')
          .select('commission_id')
          .eq('event_id', eventId)
          .eq('user_id', userId);
        if (membershipError) throw membershipError;
        const commissionIds = (memberships || []).map((row) => row.commission_id);
        if (!commissionIds.length) {
          if (!cancelled) setScopeChecked(true);
          return;
        }
        const {data: commissions, error: commissionError} = await sb
          .from('commissions')
          .select('scope')
          .eq('event_id', eventId)
          .in('id', commissionIds);
        if (commissionError) throw commissionError;
        if (!cancelled) {
          setCoordinatorScope((commissions || []).some((row) => ['inscription_admin', 'inscription_ops'].includes(row.scope)));
          setScopeChecked(true);
        }
      } catch {
        if (!cancelled) {
          setCoordinatorScope(false);
          setScopeChecked(true);
        }
      }
    }

    void verifyExplicitCoordinatorScope();
    return () => { cancelled = true; };
  }, [eventId, userId, coordinator]);

  const canReview = canReviewRegistrationQr(access.value, coordinatorScope);

  useEffect(() => {
    actions.current?.clear();
    actions.current = enabled && canReview && eventId
      ? createRegistrationQrActions(sb, eventId, {enabled, canReview})
      : null;
    return () => {
      actions.current?.clear();
      actions.current = null;
    };
  }, [eventId, enabled, canReview]);

  function clearReview() {
    actions.current?.clear();
    setParticipant(null);
    setMakeVip(false);
    setNotice('');
  }

  async function performLookup(payload) {
    if (!enabled || !canReview || !eventId || !actions.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice('Consultando el QR. Esto no confirma la inscripción.');
    setParticipant(null);
    setMakeVip(false);
    try {
      const result = await actions.current.lookup(payload);
      if (!result.ok) {
        setNotice(errorText[result.error] || errorText.BACKEND_UNAVAILABLE);
        return;
      }
      setParticipant(result.participant);
      setNotice('QR consultado. Aún no se ha confirmado la inscripción.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  lookupRef.current = performLookup;

  useEffect(() => {
    if (!enabled || !canReview || !camera || !eventId) return undefined;
    let cancelled = false;
    let read = false;
    let scanner;

    async function startScanner() {
      try {
        scanner = new Html5Qrcode('registration-qr-review-reader', {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          verbose: false,
        });
        await scanner.start(
          {facingMode: {ideal: 'environment'}},
          {fps: 8, qrbox: (width, height) => {
            const size = Math.floor(Math.min(width, height) * 0.72);
            return {width: size, height: size};
          }},
          (decodedText) => {
            if (cancelled || read) return;
            read = true;
            setCamera(false);
            void lookupRef.current?.(decodedText);
          },
          () => {},
        );
        if (cancelled && scanner?.isScanning) await scanner.stop();
      } catch {
        if (!cancelled) {
          setNotice('No se pudo iniciar la cámara. Puedes volver a intentarlo.');
          setCamera(false);
        }
      }
    }

    void startScanner();
    return () => {
      cancelled = true;
      void (async () => {
        try {
          if (scanner?.isScanning) await scanner.stop();
          scanner?.clear();
        } catch {
          // Cleanup only; never log the scanned payload.
        }
      })();
    };
  }, [enabled, canReview, camera, eventId]);

  async function confirmExplicitly() {
    if (!enabled || !canReview || !actions.current || !participant || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice('');
    try {
      const result = await actions.current.confirm(Boolean(makeVip || participant.is_vip));
      if (!result.ok) {
        setNotice(errorText[result.error] || errorText.BACKEND_UNAVAILABLE);
        return;
      }
      const approval = result.approval;
      setParticipant((current) => ({
        ...current,
        confirmation_status: approval.confirmation_status,
        is_vip: approval.is_vip,
        price_category: approval.price_category,
        expected_amount_cup: approval.amount_due,
        vip_amount_cup: approval.is_vip ? approval.amount_due : current?.vip_amount_cup,
        currency: approval.currency,
      }));
      setMakeVip(Boolean(approval.is_vip));
      setNotice(approval.result === 'already_confirmed'
        ? 'La inscripción ya estaba confirmada con esta misma decisión.'
        : 'Inscripción confirmada.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!access.value) {
    return <main className="page page-narrow"><p role="status">{access.error || 'Verificando permisos de Inscripción…'}</p></main>;
  }

  if (!scopeChecked && coordinator) {
    return <main className="page page-narrow"><p role="status">Verificando alcance de Inscripción…</p></main>;
  }

  if (!canReview) {
    return <main className="page page-narrow"><Heading title="Revisión QR de Inscripción"/><p role="alert">Sin alcance de Inscripción para esta función.</p><Link className="btn btn-secondary" to="/equipo/inscripcion-comision">Volver a Inscripción</Link></main>;
  }

  if (!enabled) {
    return (
      <main className="page page-narrow stack">
        <Heading title="Revisión QR de Inscripción">Comisión Inscripción</Heading>
        <Card>
          <h2>Función desactivada</h2>
          <p>La integración está preparada detrás de una compuerta apagada. Mientras siga así, esta pantalla no consulta las RPC ni solicita acceso a la cámara. Falta una prueba controlada con una cuenta autorizada de Inscripción y la autorización explícita para activarla; la confirmación seguirá siendo una acción separada del escaneo.</p>
          <p>El servidor debe exigir el flag de la tarifa elegida: 0 CUP solo es válido si está configurado explícitamente; si falta la configuración o el importe, debe bloquear sin crear valores por defecto.</p>
          <p>El límite VIP es fijo: 100 asignaciones por evento. Al agotarse, solo se bloquea asignar VIP; las confirmaciones sin VIP continúan disponibles.</p>
          <p>Escanear un pase copiable nunca debe confirmar automáticamente. Esta vista permanece bloqueada; no llama a <code>confirm_participant</code>.</p>
          <Link className="btn btn-secondary" to="/equipo/inscripcion-comision">Volver a Inscripción</Link>
        </Card>
      </main>
    );
  }

  const eligible = participant?.status === 'active' && participant?.confirmation_status === 'preinscrito' && !participant?.is_vip;
  const selectedAmount = participant?.confirmation_status === 'confirmado'
    ? participant?.expected_amount_cup
    : (makeVip || participant?.is_vip) ? participant?.vip_amount_cup : participant?.expected_amount_cup;

  function submitManual(event) {
    event.preventDefault();
    const payload = manualInput.current?.value || '';
    if (manualInput.current) manualInput.current.value = '';
    clearReview();
    void performLookup(payload);
  }

  return (
    <main className="page page-narrow stack">
      <Heading title="Revisión QR de Inscripción">Consulta exacta; la aprobación siempre requiere un toque explícito.</Heading>
      <p>El escaneo solo busca. No confirma ni asigna VIP automáticamente.</p>
      {notice && <p role="status" aria-live="polite">{notice}</p>}
      <div className="row">
        <button type="button" className="btn btn-gold" disabled={busy || camera} onClick={() => { clearReview(); setCamera(true); }}>Abrir cámara</button>
        {camera && <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setCamera(false)}>Detener cámara</button>}
      </div>
      <div id="registration-qr-review-reader" hidden={!camera}/>
      <form className="stack" onSubmit={submitManual}>
        <label>Leer código QR manualmente<input ref={manualInput} autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="AFD1:…"/></label>
        <button type="submit" className="btn btn-secondary" disabled={busy}>Consultar QR</button>
      </form>
      {participant && (
        <Card>
          <h2>{participant.full_name}</h2>
          <p>Folio {participant.registration_number}</p>
          <p>Estado: {participant.confirmation_status}</p>
          <p>Categoría: {categoryLabel[participant.price_category] || 'Sin categoría'}</p>
          <p>VIP: {participant.is_vip ? 'Sí' : 'No'}</p>
          <p>Importe esperado: {selectedAmount == null ? 'No disponible' : `${money(selectedAmount)} ${participant.currency || 'CUP'}`}</p>
          {eligible && !participant.is_vip && (
            <label><input type="checkbox" checked={makeVip} onChange={(event) => setMakeVip(event.target.checked)}/> Asignar VIP (sustituye el precio de categoría)</label>
          )}
          {eligible && (
            <button type="button" className="btn btn-primary" disabled={busy || selectedAmount == null} onClick={() => void confirmExplicitly()}>
              {makeVip || participant.is_vip ? 'Confirmar inscripción + VIP' : 'Confirmar inscripción'}
            </button>
          )}
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={clearReview}>Limpiar</button>
        </Card>
      )}
    </main>
  );
}
