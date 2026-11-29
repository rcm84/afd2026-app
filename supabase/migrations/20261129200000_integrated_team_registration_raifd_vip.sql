-- AFD2026: altas seguras de participante, cotejo/reporte RAIFD y cupo VIP fijo.
-- Este archivo es una migración propuesta en el PR. No se ha aplicado a Supabase real.
-- Base de diseño: snapshot local parcial del 2026-11-28; validar el catálogo remoto antes de
-- desplegar. El snapshot no recuperó siete cuerpos de event triggers y no es una baseline aprobada.
-- El seed procede de la transcripción local; los registros dudosos siguen bloqueados para cotejo.
-- El directorio queda en afd_private y solo se devuelve por RPC a miembros RAIFD activos.
-- Las altas públicas siguen siendo individuales; la RPC de equipo exige usuario autenticado,
-- scope exacto inscription_admin/inscription_ops, registra al actor y entrega solo el pase recién creado.
-- No se crea límite global de inscripciones: el límite de 100 aplica exclusivamente a asignaciones VIP.



CREATE SCHEMA IF NOT EXISTS afd_private;
REVOKE ALL ON SCHEMA afd_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS afd_private.raifd_directory_entries (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  entry_id text NOT NULL,
  section text NOT NULL,
  printed_number text NOT NULL,
  geography text NOT NULL,
  ministry text NOT NULL,
  source_names text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (event_id, entry_id)
);

CREATE TABLE IF NOT EXISTS afd_private.raifd_directory_people (
  event_id uuid NOT NULL,
  entry_id text NOT NULL,
  person_id text NOT NULL,
  canonical_name text NOT NULL,
  aliases text[] NOT NULL DEFAULT ARRAY[]::text[],
  source_text text NOT NULL,
  review_status text NOT NULL CHECK (
    review_status IN ('ready', 'needs_review', 'approved_after_review')
  ),
  review_note text NOT NULL DEFAULT '',
  reviewed_by uuid,
  reviewed_at timestamptz,
  PRIMARY KEY (event_id, person_id),
  FOREIGN KEY (event_id, entry_id)
    REFERENCES afd_private.raifd_directory_entries(event_id, entry_id)
    ON DELETE CASCADE,
  CHECK (char_length(btrim(canonical_name)) BETWEEN 2 AND 150),
  CHECK (
    review_status <> 'approved_after_review'
    OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

ALTER TABLE afd_private.raifd_directory_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE afd_private.raifd_directory_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE afd_private.raifd_directory_entries
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE afd_private.raifd_directory_people
  FROM PUBLIC, anon, authenticated, service_role;

-- Campo persistido para las dos opciones Local indicadas. Los valores históricos usan [].
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS local_activities text[] NOT NULL DEFAULT ARRAY[]::text[];

DO $local_activities_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.participants'::regclass
      AND conname = 'participants_local_activities_origin_check'
  ) THEN
    ALTER TABLE public.participants
      ADD CONSTRAINT participants_local_activities_origin_check
      CHECK (
        local_activities <@ ARRAY['servicios', 'venta_alimento']::text[]
        AND pg_catalog.array_position(local_activities, NULL::text) IS NULL
        AND (origin_kind = 'iglesia_local' OR pg_catalog.cardinality(local_activities) = 0)
      );
  END IF;
END;
$local_activities_constraint$;

-- Las altas de Inscripción no crean cuentas anónimas ni reutilizan la cuenta del operador.
-- El actor queda atribuido en registration_created_by; user_id es NULL para el equipo.
ALTER TABLE public.participants
  ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS registration_created_by uuid;

DO $participant_actor_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.participants'::regclass
      AND conname = 'participants_actor_or_owner_check'
  ) THEN
    ALTER TABLE public.participants
      ADD CONSTRAINT participants_actor_or_owner_check
      CHECK (user_id IS NOT NULL OR registration_created_by IS NOT NULL);
  END IF;
END;
$participant_actor_constraint$;

-- Reafirmar la unicidad por evento+C.I. para ambos canales. Si hay datos duplicados, la migración
-- aborta en lugar de elegir un registro o devolver un QR preexistente.
CREATE UNIQUE INDEX IF NOT EXISTS participants_event_carnet_uidx
  ON public.participants(event_id, carnet_identidad)
  WHERE carnet_identidad IS NOT NULL;

-- No hay DML directo desde clientes en el código de esta app; toda alta/cambio sensible pasa por
-- funciones SECURITY DEFINER con validación de rol. Se conservan los SELECT y las políticas RLS.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.participants FROM anon, authenticated;
REVOKE UPDATE (approved_type, church, full_name, province, qr_token, requested_type, status)
  ON TABLE public.participants FROM authenticated;


CREATE OR REPLACE FUNCTION afd_private.normalize_raifd_name(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $function$
  SELECT pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(
        pg_catalog.translate(
          pg_catalog.lower(COALESCE(p_value, '')),
          'áéíóúüñ',
          'aeiouun'
        ),
        '[^a-z0-9]+', ' ', 'g'
      ),
      '[[:space:]]+', ' ', 'g'
    )
  );
$function$;
ALTER FUNCTION afd_private.normalize_raifd_name(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION afd_private.normalize_raifd_name(text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Seed de las 63 entradas. ON CONFLICT DO NOTHING es intencional: re-ejecutar el seed no
-- revierte una revisión humana ni cambia nombres/aliases ya editados por el equipo.
DO $event_guard$
DECLARE
  v_event_count integer;
BEGIN
  SELECT pg_catalog.count(*)
    INTO v_event_count
  FROM public.events
  WHERE slug = 'afd-2026';

  IF v_event_count <> 1 THEN
    RAISE EXCEPTION 'RAIFD_SEED_EXPECTS_ONE_AFD_2026_EVENT';
  END IF;
END;
$event_guard$;

WITH target_event AS (
  SELECT id AS event_id FROM public.events WHERE slug = 'afd-2026'
)
INSERT INTO afd_private.raifd_directory_entries (
  event_id, entry_id, section, printed_number, geography, ministry, source_names
)
SELECT target_event.event_id, seed.entry_id, seed.section, seed.printed_number,
       seed.geography, seed.ministry, seed.source_names
FROM target_event
CROSS JOIN (VALUES
  ('congregaciones-1', 'Congregaciones', '1', 'Isla de Pinos — Sierra de Caballo', 'Presencia de Dios', 'José Ramón [lectura dudosa: Yaugel] González; Anya Cedeño Rasua'),
  ('congregaciones-2', 'Congregaciones', '2', 'Ciudad Habana — Matías M. del Padrón', 'Con el poder de la palabra', 'Luis Alberto Torres Rondón; Anisley Romero Ramírez'),
  ('congregaciones-3', 'Congregaciones', '3', 'Ciudad Habana — La Flora, M. del Padrón', 'Restauración y Avivamiento Espíritu Santo y Fuego', 'Yoerilis Peña Soler; Annie Martínez Hernández'),
  ('congregaciones-4', 'Congregaciones', '4', 'Ciudad Habana — Parajón / R. Boyeros', 'Casa de Vida', 'Oscar Raúl Barranco Hernández; Yengle González Tabares'),
  ('congregaciones-5', 'Congregaciones', '5', 'Ciudad Habana — Mazorra / R. Boyeros', 'Rey de Reyes', 'Alexander Fuentes Rodríguez; Nilsia González Sánchez'),
  ('congregaciones-6', 'Congregaciones', '6', 'Matanzas — Jovellanos', 'Canaan', 'Lázaro Jesús Rodríguez'),
  ('congregaciones-7', 'Congregaciones', '7', 'Cienfuegos — Aguada de Pasajeros', 'Cristo calma la tempestad', 'Yailenis González Lobelles'),
  ('congregaciones-8', 'Congregaciones', '8', 'Espíritu Santo — Jatibonico', 'Estableciendo el Reino de Dios', 'Yudiel [lectura dudosa: Lauzao] Balmaseda; Elizabeth Moreira González'),
  ('congregaciones-9', 'Congregaciones', '9', 'Espíritu Santo — Las Nuevas / La Sierpe', 'Antorcha de Fuego', 'José Elías Rodríguez Fuentes; Juliana Rondón Tejeda'),
  ('congregaciones-10', 'Congregaciones', '10', 'Vista de Águila — Reparto 9 de Abril', 'Vista de Águila', 'Lisbeth Sandra Santana Bermúdez'),
  ('congregaciones-11', 'Congregaciones', '11', 'Vista de Águila', 'Reino en Reforma', 'Raymer Castañeda Marcheco; Eilianis Muñoz Barrero'),
  ('congregaciones-12', 'Congregaciones', '12', 'Vista de Águila', 'Sanidad, Liberación y Restauración, Rompiendo Cadenas', 'Eberto Pérez Peña'),
  ('congregaciones-13', 'Congregaciones', '13', 'Camagüey — Vista Hermosa', 'Hijos del Rey', 'Yamilé Angulo Alarcón'),
  ('congregaciones-14', 'Congregaciones', '14', 'Camagüey — Versalles', 'Fuego y Dinámica del E. S.', 'Bernardo de Quesada Solomón [lectura dudosa]; Damaris Marín de Quesada'),
  ('congregaciones-15', 'Congregaciones', '15', 'Camagüey — El Modelo', 'Puerta al Cielo', 'Félix Carballeira Igarza; Yanilda Guerra Portes'),
  ('congregaciones-16', 'Congregaciones', '16', 'Camagüey — Macareño', 'Fuego y Dinámica del E. S.', 'Ismael Riverón Betancourt; Iraida Rodríguez García'),
  ('congregaciones-17', 'Congregaciones', '17', 'Camagüey — El Brazo Pecuario / Najasa', 'Restauración Poder y Vida', 'Priscila Manso Salgado'),
  ('congregaciones-18', 'Congregaciones', '18', 'Camagüey — Florida / Batey Argentina', 'Cosechando para el Reino', 'Efraín Pérez Grandales; Bismeli Samé Godínez'),
  ('congregaciones-19', 'Congregaciones', '19', 'Camagüey — Florida / Ibarra', 'Amor Precio y Poder', 'Noelia Pereira Álvarez'),
  ('congregaciones-20', 'Congregaciones', '20', 'Camagüey — Nuevitas', 'Luz a las Naciones', 'Roberto Fuentes Borell; Idalia Marzo Puig'),
  ('congregaciones-21', 'Congregaciones', '21', 'Camagüey — Vista Hermosa', 'Jesucristo Vencedor', 'Hilbert Vargas Morales; María de los Ángeles'),
  ('congregaciones-22', 'Congregaciones', '22', 'Las Tunas — Amancio / Las Delicias', 'Conquistando Ciudades', 'Alexis Medina Tojeiro; Carmen López González'),
  ('congregaciones-23', 'Congregaciones', '23', 'Las Tunas — Elia / Lucía', 'Estableciendo su Reino', 'Jorge Luis [lectura dudosa: Zellero] Leal; Tomasa Victoria Ayala'),
  ('congregaciones-24', 'Congregaciones', '24', 'Las Tunas — Victoria de las Tunas / La Victoria', 'Tabernáculo Restauración', 'Yainier Jiménez Almaguer; Danurkis Burguiño Hernández'),
  ('congregaciones-25', 'Congregaciones', '25', 'Holguín', 'Playa Guardalavaca', 'María Ester Ramírez Cruz'),
  ('congregaciones-26', 'Congregaciones', '26', 'Holguín — Mir / Buenaventura', 'Conquistando para el Rey', 'Pedro Luis Parra Rodríguez'),
  ('congregaciones-27', 'Congregaciones', '27', 'Holguín — Báguanos / Flora', 'Jesucristo Sanador', 'Ricardo Mendoza Rodríguez; Rosaida López Bermúdez'),
  ('congregaciones-28', 'Congregaciones', '28', 'Provincia Bayamo — Mabay', 'Impacto de Gloria', 'Iclevis Valdéz'),
  ('congregaciones-29', 'Congregaciones', '29', 'Provincia Bayamo — Ciudad Bayamo / Siboney', 'Verdad y Vida', 'Serguei González Fernández; Nilda Teresa Núñez Casas'),
  ('congregaciones-30', 'Congregaciones', '30', 'Provincia Bayamo — Manzanillo', 'Jesucristo la Vida', 'Ricardo Alberto Reyes Alba; María Antonia Labrada Ros'),
  ('congregaciones-31', 'Congregaciones', '31', 'Provincia Bayamo — Manzanillo / Caymare', 'Jesucristo en Manzanillo', 'Miguel Ángel Núñez Rivero; Yoddalis Yuleidis Chala Rodríguez'),
  ('congregaciones-32', 'Congregaciones', '32', 'Provincia Bayamo — Niquero', 'Casa de Gloria', 'Yoriel A. Ávila Fuente; Mariela Salazar Cruz'),
  ('congregaciones-33', 'Congregaciones', '33', 'Provincia Bayamo — Jiguaní', 'Casa Peniel', 'Manuel de Jesús Cruz León; Reyna Elena Rodríguez-Tamayo'),
  ('congregaciones-34', 'Congregaciones', '34', 'Provincia Bayamo — Jiguaní / La Maboa', 'Aliento de Vida', 'María Bárbara Verdecia Cedeño'),
  ('congregaciones-35', 'Congregaciones', '35', 'Provincia Bayamo — Buey Arriba / Tinima de Bueycito', 'Nuevo Pacto', 'Norberto Moreno Milán; Darlenis Fajardo Carrazana'),
  ('congregaciones-36', 'Congregaciones', '36', 'Provincia Bayamo — Río Cauto / Guamo', 'No indicado', 'Amaldo [lectura dudosa: podría ser Arnoldo] Quesada Osorio'),
  ('congregaciones-37', 'Congregaciones', '37', 'Santiago de Cuba — El Caney / La Quety', 'En el Reino de Jesús', 'Luis Enrique Serrano Valiente; Ana Iris Vinet [lectura dudosa: Almanares]'),
  ('congregaciones-38', 'Congregaciones', '38', 'Santiago de Cuba — El Caney', 'Monte Sinaí', 'Anel Ortiz Salomón; Damaris Torres Boizan'),
  ('congregaciones-39', 'Congregaciones', '39', 'Santiago de Cuba — Santiago de Cuba / Desy', 'Ríos de Bendición', 'Carlos M. Romero Ananias; Meibol Lobaina Lamber'),
  ('congregaciones-40', 'Congregaciones', '40', 'Santiago de Cuba — Rajayoga', 'Jesús es el Camino', 'Juan Carlos Ramírez Fuentes; Yunaika Chacón Ferrer'),
  ('congregaciones-41', 'Congregaciones', '41', 'Santiago de Cuba — Comunidad Sevilla', 'Jesús es el Camino', 'Daisy Tamayo'),
  ('congregaciones-42', 'Congregaciones', '42', 'Guantánamo — Guantánamo', 'El Pan de los Hijos', 'Noel Ramírez Rodríguez; Gleydis Guerra Álvarez'),
  ('otros-ministerios-1', 'Otros ministerios — Quinto Efesios 4:11', '1', 'Ciudad Habana — Guanabacoa', 'No indicado', 'Odalis Verdecia Vila'),
  ('otros-ministerios-2', 'Otros ministerios — Quinto Efesios 4:11', '2', 'Mayabeque — Nicolás de Barí / Nueva Paz', 'No indicado', 'Inalbis López Kindelán'),
  ('otros-ministerios-3', 'Otros ministerios — Quinto Efesios 4:11', '3', 'Espíritu Santo — Jatibonico', 'No indicado', 'Harry Díaz Martínez; Meiler Hernández Afonso'),
  ('otros-ministerios-4', 'Otros ministerios — Quinto Efesios 4:11', '4', 'Cienfuegos — Palmira', 'No indicado', 'Pablo R. Carrasco Rodríguez; Ignacio Ricabal Monzón'),
  ('otros-ministerios-6', 'Otros ministerios — Quinto Efesios 4:11', '6', 'Camagüey — Versalles', 'No indicado', 'Eric Andrey Varona Pedroso'),
  ('otros-ministerios-7', 'Otros ministerios — Quinto Efesios 4:11', '7', 'Camagüey — Versalles', 'No indicado', 'Yurislandi Castellanos Cruz; Yaimet Pérez Nápoles'),
  ('internacional-8', 'Directorio internacional', '8', 'Cuba — Camagüey', 'No indicado', 'Orosman Romero Preval'),
  ('internacional-9', 'Directorio internacional', '9', 'Cuba — Las Tunas — Bartle', 'No indicado', 'Sergio Gutiérrez Torres; Elizabeth Giro Valera'),
  ('internacional-10', 'Directorio internacional', '10', 'Cuba — Holguín — Mir', 'No indicado', 'Susleidis Tamayo Valdez'),
  ('internacional-11', 'Directorio internacional', '11', 'Cuba — Holguín', 'No indicado', 'Samuel Cordoví Zaldívar; Magda Fernández Salvador'),
  ('internacional-12', 'Directorio internacional', '12', 'Cuba — Holguín — Cueto / Caballería', 'No indicado', 'Yuniesky Serrano Aguilera'),
  ('internacional-13', 'Directorio internacional', '13', 'Cuba — Holguín — Villa Nueva', 'No indicado', 'Leandro Romero Bruzón'),
  ('internacional-14', 'Directorio internacional', '14', 'Costa Rica — Capital José — Ciudad José', 'No indicado', 'Javier Rosabal Díaz; Yanisley González Ginarte'),
  ('internacional-15', 'Directorio internacional', '15', 'Argentina — Bahía Blanca, Buenos Aires', 'Tiempos de Gloria', 'Carlos y Natalia Soledad Navarrete'),
  ('internacional-16', 'Directorio internacional', '16', 'Estados Unidos — Florida', 'No indicado', 'Alexander Salgado Hernández; Maria Alcarás Cangas'),
  ('internacional-17', 'Directorio internacional', '17', 'Estados Unidos — Leigh Acres / FL', 'Cosecha de reino', 'Alexis Velázquez; Alina Georgelina Arce Fonseca'),
  ('internacional-18', 'Directorio internacional', '18', 'Estados Unidos — Key Wess / FL', 'No indicado', 'Luis Cesan Martinez; Dannieski Diaz'),
  ('internacional-43', 'Directorio internacional', '43', 'Estados Unidos — Sarasota', 'Cielos Abiertos', 'Magdiel Hernández Alomá; Anniorys [lectura dudosa] Hechavarría [lectura dudosa: Zeyas]'),
  ('internacional-44', 'Directorio internacional', '44', 'Estados Unidos — Kentucky / Louisville', 'Adoración, Palabra y Liberación', 'Roberto Rodríguez Pérez; Rossy Rodríguez'),
  ('internacional-45', 'Directorio internacional', '45', 'Canadá — Cambridge, Toronto', 'Su Presencia', 'Nils Campana; Liliana Campana'),
  ('internacional-46', 'Directorio internacional', '46', 'España — Gijón / Asturias', 'No indicado', 'Pedro Núñez Rodríguez; María Antonia Ávila Ureta')
) AS seed(entry_id, section, printed_number, geography, ministry, source_names)
ON CONFLICT (event_id, entry_id) DO NOTHING;

-- Seed de 105 personas. Las personas marcadas por lectura dudosa o separación incierta
-- se insertan con review_status='needs_review' y no participan en el match automático.
WITH target_event AS (
  SELECT id AS event_id FROM public.events WHERE slug = 'afd-2026'
)
INSERT INTO afd_private.raifd_directory_people (
  event_id, entry_id, person_id, canonical_name, aliases, source_text,
  review_status, review_note
)
SELECT target_event.event_id, seed.entry_id, seed.person_id, seed.canonical_name,
       seed.aliases, seed.source_text, seed.review_status, seed.review_note
FROM target_event
CROSS JOIN (VALUES
  ('congregaciones-1', 'congregaciones-1-1', 'José Ramón González', ARRAY['José Ramón González', 'José Ramón Yaugel González']::text[], 'José Ramón [lectura dudosa: Yaugel] González', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-1', 'congregaciones-1-2', 'Anya Cedeño Rasua', ARRAY['Anya Cedeño Rasua']::text[], 'Anya Cedeño Rasua', 'ready', ''),
  ('congregaciones-2', 'congregaciones-2-1', 'Luis Alberto Torres Rondón', ARRAY['Luis Alberto Torres Rondón']::text[], 'Luis Alberto Torres Rondón', 'ready', ''),
  ('congregaciones-2', 'congregaciones-2-2', 'Anisley Romero Ramírez', ARRAY['Anisley Romero Ramírez']::text[], 'Anisley Romero Ramírez', 'ready', ''),
  ('congregaciones-3', 'congregaciones-3-1', 'Yoerilis Peña Soler', ARRAY['Yoerilis Peña Soler']::text[], 'Yoerilis Peña Soler', 'ready', ''),
  ('congregaciones-3', 'congregaciones-3-2', 'Annie Martínez Hernández', ARRAY['Annie Martínez Hernández']::text[], 'Annie Martínez Hernández', 'ready', ''),
  ('congregaciones-4', 'congregaciones-4-1', 'Oscar Raúl Barranco Hernández', ARRAY['Oscar Raúl Barranco Hernández']::text[], 'Oscar Raúl Barranco Hernández', 'ready', ''),
  ('congregaciones-4', 'congregaciones-4-2', 'Yengle González Tabares', ARRAY['Yengle González Tabares']::text[], 'Yengle González Tabares', 'ready', ''),
  ('congregaciones-5', 'congregaciones-5-1', 'Alexander Fuentes Rodríguez', ARRAY['Alexander Fuentes Rodríguez']::text[], 'Alexander Fuentes Rodríguez', 'ready', ''),
  ('congregaciones-5', 'congregaciones-5-2', 'Nilsia González Sánchez', ARRAY['Nilsia González Sánchez']::text[], 'Nilsia González Sánchez', 'ready', ''),
  ('congregaciones-6', 'congregaciones-6-1', 'Lázaro Jesús Rodríguez', ARRAY['Lázaro Jesús Rodríguez']::text[], 'Lázaro Jesús Rodríguez', 'ready', ''),
  ('congregaciones-7', 'congregaciones-7-1', 'Yailenis González Lobelles', ARRAY['Yailenis González Lobelles']::text[], 'Yailenis González Lobelles', 'ready', ''),
  ('congregaciones-8', 'congregaciones-8-1', 'Yudiel Balmaseda', ARRAY['Yudiel Balmaseda', 'Yudiel Lauzao Balmaseda']::text[], 'Yudiel [lectura dudosa: Lauzao] Balmaseda', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-8', 'congregaciones-8-2', 'Elizabeth Moreira González', ARRAY['Elizabeth Moreira González']::text[], 'Elizabeth Moreira González', 'ready', ''),
  ('congregaciones-9', 'congregaciones-9-1', 'José Elías Rodríguez Fuentes', ARRAY['José Elías Rodríguez Fuentes']::text[], 'José Elías Rodríguez Fuentes', 'ready', ''),
  ('congregaciones-9', 'congregaciones-9-2', 'Juliana Rondón Tejeda', ARRAY['Juliana Rondón Tejeda']::text[], 'Juliana Rondón Tejeda', 'ready', ''),
  ('congregaciones-10', 'congregaciones-10-1', 'Lisbeth Sandra Santana Bermúdez', ARRAY['Lisbeth Sandra Santana Bermúdez']::text[], 'Lisbeth Sandra Santana Bermúdez', 'ready', ''),
  ('congregaciones-11', 'congregaciones-11-1', 'Raymer Castañeda Marcheco', ARRAY['Raymer Castañeda Marcheco']::text[], 'Raymer Castañeda Marcheco', 'ready', ''),
  ('congregaciones-11', 'congregaciones-11-2', 'Eilianis Muñoz Barrero', ARRAY['Eilianis Muñoz Barrero']::text[], 'Eilianis Muñoz Barrero', 'ready', ''),
  ('congregaciones-12', 'congregaciones-12-1', 'Eberto Pérez Peña', ARRAY['Eberto Pérez Peña']::text[], 'Eberto Pérez Peña', 'ready', ''),
  ('congregaciones-13', 'congregaciones-13-1', 'Yamilé Angulo Alarcón', ARRAY['Yamilé Angulo Alarcón']::text[], 'Yamilé Angulo Alarcón', 'ready', ''),
  ('congregaciones-14', 'congregaciones-14-1', 'Bernardo de Quesada Solomón', ARRAY['Bernardo de Quesada Solomón']::text[], 'Bernardo de Quesada Solomón [lectura dudosa]', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-14', 'congregaciones-14-2', 'Damaris Marín de Quesada', ARRAY['Damaris Marín de Quesada']::text[], 'Damaris Marín de Quesada', 'ready', ''),
  ('congregaciones-15', 'congregaciones-15-1', 'Félix Carballeira Igarza', ARRAY['Félix Carballeira Igarza']::text[], 'Félix Carballeira Igarza', 'ready', ''),
  ('congregaciones-15', 'congregaciones-15-2', 'Yanilda Guerra Portes', ARRAY['Yanilda Guerra Portes']::text[], 'Yanilda Guerra Portes', 'ready', ''),
  ('congregaciones-16', 'congregaciones-16-1', 'Ismael Riverón Betancourt', ARRAY['Ismael Riverón Betancourt']::text[], 'Ismael Riverón Betancourt', 'ready', ''),
  ('congregaciones-16', 'congregaciones-16-2', 'Iraida Rodríguez García', ARRAY['Iraida Rodríguez García']::text[], 'Iraida Rodríguez García', 'ready', ''),
  ('congregaciones-17', 'congregaciones-17-1', 'Priscila Manso Salgado', ARRAY['Priscila Manso Salgado']::text[], 'Priscila Manso Salgado', 'ready', ''),
  ('congregaciones-18', 'congregaciones-18-1', 'Efraín Pérez Grandales', ARRAY['Efraín Pérez Grandales']::text[], 'Efraín Pérez Grandales', 'ready', ''),
  ('congregaciones-18', 'congregaciones-18-2', 'Bismeli Samé Godínez', ARRAY['Bismeli Samé Godínez']::text[], 'Bismeli Samé Godínez', 'ready', ''),
  ('congregaciones-19', 'congregaciones-19-1', 'Noelia Pereira Álvarez', ARRAY['Noelia Pereira Álvarez']::text[], 'Noelia Pereira Álvarez', 'ready', ''),
  ('congregaciones-20', 'congregaciones-20-1', 'Roberto Fuentes Borell', ARRAY['Roberto Fuentes Borell']::text[], 'Roberto Fuentes Borell', 'ready', ''),
  ('congregaciones-20', 'congregaciones-20-2', 'Idalia Marzo Puig', ARRAY['Idalia Marzo Puig']::text[], 'Idalia Marzo Puig', 'ready', ''),
  ('congregaciones-21', 'congregaciones-21-1', 'Hilbert Vargas Morales', ARRAY['Hilbert Vargas Morales']::text[], 'Hilbert Vargas Morales', 'ready', ''),
  ('congregaciones-21', 'congregaciones-21-2', 'María de los Ángeles', ARRAY['María de los Ángeles']::text[], 'María de los Ángeles', 'ready', ''),
  ('congregaciones-22', 'congregaciones-22-1', 'Alexis Medina Tojeiro', ARRAY['Alexis Medina Tojeiro']::text[], 'Alexis Medina Tojeiro', 'ready', ''),
  ('congregaciones-22', 'congregaciones-22-2', 'Carmen López González', ARRAY['Carmen López González']::text[], 'Carmen López González', 'ready', ''),
  ('congregaciones-23', 'congregaciones-23-1', 'Jorge Luis Leal', ARRAY['Jorge Luis Leal', 'Jorge Luis Zellero Leal']::text[], 'Jorge Luis [lectura dudosa: Zellero] Leal', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-23', 'congregaciones-23-2', 'Tomasa Victoria Ayala', ARRAY['Tomasa Victoria Ayala']::text[], 'Tomasa Victoria Ayala', 'ready', ''),
  ('congregaciones-24', 'congregaciones-24-1', 'Yainier Jiménez Almaguer', ARRAY['Yainier Jiménez Almaguer']::text[], 'Yainier Jiménez Almaguer', 'ready', ''),
  ('congregaciones-24', 'congregaciones-24-2', 'Danurkis Burguiño Hernández', ARRAY['Danurkis Burguiño Hernández']::text[], 'Danurkis Burguiño Hernández', 'ready', ''),
  ('congregaciones-25', 'congregaciones-25-1', 'María Ester Ramírez Cruz', ARRAY['María Ester Ramírez Cruz']::text[], 'María Ester Ramírez Cruz', 'ready', ''),
  ('congregaciones-26', 'congregaciones-26-1', 'Pedro Luis Parra Rodríguez', ARRAY['Pedro Luis Parra Rodríguez']::text[], 'Pedro Luis Parra Rodríguez', 'ready', ''),
  ('congregaciones-27', 'congregaciones-27-1', 'Ricardo Mendoza Rodríguez', ARRAY['Ricardo Mendoza Rodríguez']::text[], 'Ricardo Mendoza Rodríguez', 'ready', ''),
  ('congregaciones-27', 'congregaciones-27-2', 'Rosaida López Bermúdez', ARRAY['Rosaida López Bermúdez']::text[], 'Rosaida López Bermúdez', 'ready', ''),
  ('congregaciones-28', 'congregaciones-28-1', 'Iclevis Valdéz', ARRAY['Iclevis Valdéz']::text[], 'Iclevis Valdéz', 'ready', ''),
  ('congregaciones-29', 'congregaciones-29-1', 'Serguei González Fernández', ARRAY['Serguei González Fernández']::text[], 'Serguei González Fernández', 'ready', ''),
  ('congregaciones-29', 'congregaciones-29-2', 'Nilda Teresa Núñez Casas', ARRAY['Nilda Teresa Núñez Casas']::text[], 'Nilda Teresa Núñez Casas', 'ready', ''),
  ('congregaciones-30', 'congregaciones-30-1', 'Ricardo Alberto Reyes Alba', ARRAY['Ricardo Alberto Reyes Alba']::text[], 'Ricardo Alberto Reyes Alba', 'ready', ''),
  ('congregaciones-30', 'congregaciones-30-2', 'María Antonia Labrada Ros', ARRAY['María Antonia Labrada Ros']::text[], 'María Antonia Labrada Ros', 'ready', ''),
  ('congregaciones-31', 'congregaciones-31-1', 'Miguel Ángel Núñez Rivero', ARRAY['Miguel Ángel Núñez Rivero']::text[], 'Miguel Ángel Núñez Rivero', 'ready', ''),
  ('congregaciones-31', 'congregaciones-31-2', 'Yoddalis Yuleidis Chala Rodríguez', ARRAY['Yoddalis Yuleidis Chala Rodríguez']::text[], 'Yoddalis Yuleidis Chala Rodríguez', 'ready', ''),
  ('congregaciones-32', 'congregaciones-32-1', 'Yoriel A. Ávila Fuente', ARRAY['Yoriel A. Ávila Fuente']::text[], 'Yoriel A. Ávila Fuente', 'ready', ''),
  ('congregaciones-32', 'congregaciones-32-2', 'Mariela Salazar Cruz', ARRAY['Mariela Salazar Cruz']::text[], 'Mariela Salazar Cruz', 'ready', ''),
  ('congregaciones-33', 'congregaciones-33-1', 'Manuel de Jesús Cruz León', ARRAY['Manuel de Jesús Cruz León']::text[], 'Manuel de Jesús Cruz León', 'ready', ''),
  ('congregaciones-33', 'congregaciones-33-2', 'Reyna Elena Rodríguez-Tamayo', ARRAY['Reyna Elena Rodríguez-Tamayo']::text[], 'Reyna Elena Rodríguez-Tamayo', 'ready', ''),
  ('congregaciones-34', 'congregaciones-34-1', 'María Bárbara Verdecia Cedeño', ARRAY['María Bárbara Verdecia Cedeño']::text[], 'María Bárbara Verdecia Cedeño', 'ready', ''),
  ('congregaciones-35', 'congregaciones-35-1', 'Norberto Moreno Milán', ARRAY['Norberto Moreno Milán']::text[], 'Norberto Moreno Milán', 'ready', ''),
  ('congregaciones-35', 'congregaciones-35-2', 'Darlenis Fajardo Carrazana', ARRAY['Darlenis Fajardo Carrazana']::text[], 'Darlenis Fajardo Carrazana', 'ready', ''),
  ('congregaciones-36', 'congregaciones-36-1', 'Amaldo Quesada Osorio', ARRAY['Amaldo Quesada Osorio', 'Amaldo Arnoldo Quesada Osorio']::text[], 'Amaldo [lectura dudosa: podría ser Arnoldo] Quesada Osorio', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-37', 'congregaciones-37-1', 'Luis Enrique Serrano Valiente', ARRAY['Luis Enrique Serrano Valiente']::text[], 'Luis Enrique Serrano Valiente', 'ready', ''),
  ('congregaciones-37', 'congregaciones-37-2', 'Ana Iris Vinet', ARRAY['Ana Iris Vinet', 'Ana Iris Vinet Almanares']::text[], 'Ana Iris Vinet [lectura dudosa: Almanares]', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('congregaciones-38', 'congregaciones-38-1', 'Anel Ortiz Salomón', ARRAY['Anel Ortiz Salomón']::text[], 'Anel Ortiz Salomón', 'ready', ''),
  ('congregaciones-38', 'congregaciones-38-2', 'Damaris Torres Boizan', ARRAY['Damaris Torres Boizan']::text[], 'Damaris Torres Boizan', 'ready', ''),
  ('congregaciones-39', 'congregaciones-39-1', 'Carlos M. Romero Ananias', ARRAY['Carlos M. Romero Ananias']::text[], 'Carlos M. Romero Ananias', 'ready', ''),
  ('congregaciones-39', 'congregaciones-39-2', 'Meibol Lobaina Lamber', ARRAY['Meibol Lobaina Lamber']::text[], 'Meibol Lobaina Lamber', 'ready', ''),
  ('congregaciones-40', 'congregaciones-40-1', 'Juan Carlos Ramírez Fuentes', ARRAY['Juan Carlos Ramírez Fuentes']::text[], 'Juan Carlos Ramírez Fuentes', 'ready', ''),
  ('congregaciones-40', 'congregaciones-40-2', 'Yunaika Chacón Ferrer', ARRAY['Yunaika Chacón Ferrer']::text[], 'Yunaika Chacón Ferrer', 'ready', ''),
  ('congregaciones-41', 'congregaciones-41-1', 'Daisy Tamayo', ARRAY['Daisy Tamayo']::text[], 'Daisy Tamayo', 'ready', ''),
  ('congregaciones-42', 'congregaciones-42-1', 'Noel Ramírez Rodríguez', ARRAY['Noel Ramírez Rodríguez']::text[], 'Noel Ramírez Rodríguez', 'ready', ''),
  ('congregaciones-42', 'congregaciones-42-2', 'Gleydis Guerra Álvarez', ARRAY['Gleydis Guerra Álvarez']::text[], 'Gleydis Guerra Álvarez', 'ready', ''),
  ('otros-ministerios-1', 'otros-ministerios-1-1', 'Odalis Verdecia Vila', ARRAY['Odalis Verdecia Vila']::text[], 'Odalis Verdecia Vila', 'ready', ''),
  ('otros-ministerios-2', 'otros-ministerios-2-1', 'Inalbis López Kindelán', ARRAY['Inalbis López Kindelán']::text[], 'Inalbis López Kindelán', 'ready', ''),
  ('otros-ministerios-3', 'otros-ministerios-3-1', 'Harry Díaz Martínez', ARRAY['Harry Díaz Martínez']::text[], 'Harry Díaz Martínez', 'ready', ''),
  ('otros-ministerios-3', 'otros-ministerios-3-2', 'Meiler Hernández Afonso', ARRAY['Meiler Hernández Afonso']::text[], 'Meiler Hernández Afonso', 'ready', ''),
  ('otros-ministerios-4', 'otros-ministerios-4-1', 'Pablo R. Carrasco Rodríguez', ARRAY['Pablo R. Carrasco Rodríguez']::text[], 'Pablo R. Carrasco Rodríguez', 'ready', ''),
  ('otros-ministerios-4', 'otros-ministerios-4-2', 'Ignacio Ricabal Monzón', ARRAY['Ignacio Ricabal Monzón']::text[], 'Ignacio Ricabal Monzón', 'ready', ''),
  ('otros-ministerios-6', 'otros-ministerios-6-1', 'Eric Andrey Varona Pedroso', ARRAY['Eric Andrey Varona Pedroso']::text[], 'Eric Andrey Varona Pedroso', 'ready', ''),
  ('otros-ministerios-7', 'otros-ministerios-7-1', 'Yurislandi Castellanos Cruz', ARRAY['Yurislandi Castellanos Cruz']::text[], 'Yurislandi Castellanos Cruz', 'ready', ''),
  ('otros-ministerios-7', 'otros-ministerios-7-2', 'Yaimet Pérez Nápoles', ARRAY['Yaimet Pérez Nápoles']::text[], 'Yaimet Pérez Nápoles', 'ready', ''),
  ('internacional-8', 'internacional-8-1', 'Orosman Romero Preval', ARRAY['Orosman Romero Preval']::text[], 'Orosman Romero Preval', 'ready', ''),
  ('internacional-9', 'internacional-9-1', 'Sergio Gutiérrez Torres', ARRAY['Sergio Gutiérrez Torres']::text[], 'Sergio Gutiérrez Torres', 'ready', ''),
  ('internacional-9', 'internacional-9-2', 'Elizabeth Giro Valera', ARRAY['Elizabeth Giro Valera']::text[], 'Elizabeth Giro Valera', 'ready', ''),
  ('internacional-10', 'internacional-10-1', 'Susleidis Tamayo Valdez', ARRAY['Susleidis Tamayo Valdez']::text[], 'Susleidis Tamayo Valdez', 'ready', ''),
  ('internacional-11', 'internacional-11-1', 'Samuel Cordoví Zaldívar', ARRAY['Samuel Cordoví Zaldívar']::text[], 'Samuel Cordoví Zaldívar', 'ready', ''),
  ('internacional-11', 'internacional-11-2', 'Magda Fernández Salvador', ARRAY['Magda Fernández Salvador']::text[], 'Magda Fernández Salvador', 'ready', ''),
  ('internacional-12', 'internacional-12-1', 'Yuniesky Serrano Aguilera', ARRAY['Yuniesky Serrano Aguilera']::text[], 'Yuniesky Serrano Aguilera', 'ready', ''),
  ('internacional-13', 'internacional-13-1', 'Leandro Romero Bruzón', ARRAY['Leandro Romero Bruzón']::text[], 'Leandro Romero Bruzón', 'ready', ''),
  ('internacional-14', 'internacional-14-1', 'Javier Rosabal Díaz', ARRAY['Javier Rosabal Díaz']::text[], 'Javier Rosabal Díaz', 'ready', ''),
  ('internacional-14', 'internacional-14-2', 'Yanisley González Ginarte', ARRAY['Yanisley González Ginarte']::text[], 'Yanisley González Ginarte', 'ready', ''),
  ('internacional-15', 'internacional-15-1', 'Carlos y Natalia Soledad Navarrete', ARRAY['Carlos y Natalia Soledad Navarrete']::text[], 'Carlos y Natalia Soledad Navarrete', 'needs_review', 'La transcripción parece unir más de una persona con «y»; confirmar separación manualmente.'),
  ('internacional-16', 'internacional-16-1', 'Alexander Salgado Hernández', ARRAY['Alexander Salgado Hernández']::text[], 'Alexander Salgado Hernández', 'ready', ''),
  ('internacional-16', 'internacional-16-2', 'Maria Alcarás Cangas', ARRAY['Maria Alcarás Cangas']::text[], 'Maria Alcarás Cangas', 'ready', ''),
  ('internacional-17', 'internacional-17-1', 'Alexis Velázquez', ARRAY['Alexis Velázquez']::text[], 'Alexis Velázquez', 'ready', ''),
  ('internacional-17', 'internacional-17-2', 'Alina Georgelina Arce Fonseca', ARRAY['Alina Georgelina Arce Fonseca']::text[], 'Alina Georgelina Arce Fonseca', 'ready', ''),
  ('internacional-18', 'internacional-18-1', 'Luis Cesan Martinez', ARRAY['Luis Cesan Martinez']::text[], 'Luis Cesan Martinez', 'ready', ''),
  ('internacional-18', 'internacional-18-2', 'Dannieski Diaz', ARRAY['Dannieski Diaz']::text[], 'Dannieski Diaz', 'ready', ''),
  ('internacional-43', 'internacional-43-1', 'Magdiel Hernández Alomá', ARRAY['Magdiel Hernández Alomá']::text[], 'Magdiel Hernández Alomá', 'ready', ''),
  ('internacional-43', 'internacional-43-2', 'Anniorys Hechavarría', ARRAY['Anniorys Hechavarría', 'Anniorys Hechavarría Zeyas']::text[], 'Anniorys [lectura dudosa] Hechavarría [lectura dudosa: Zeyas]', 'needs_review', 'Lectura transcrita como dudosa; requiere cotejo con la fuente original.'),
  ('internacional-44', 'internacional-44-1', 'Roberto Rodríguez Pérez', ARRAY['Roberto Rodríguez Pérez']::text[], 'Roberto Rodríguez Pérez', 'ready', ''),
  ('internacional-44', 'internacional-44-2', 'Rossy Rodríguez', ARRAY['Rossy Rodríguez']::text[], 'Rossy Rodríguez', 'ready', ''),
  ('internacional-45', 'internacional-45-1', 'Nils Campana', ARRAY['Nils Campana']::text[], 'Nils Campana', 'ready', ''),
  ('internacional-45', 'internacional-45-2', 'Liliana Campana', ARRAY['Liliana Campana']::text[], 'Liliana Campana', 'ready', ''),
  ('internacional-46', 'internacional-46-1', 'Pedro Núñez Rodríguez', ARRAY['Pedro Núñez Rodríguez']::text[], 'Pedro Núñez Rodríguez', 'ready', ''),
  ('internacional-46', 'internacional-46-2', 'María Antonia Ávila Ureta', ARRAY['María Antonia Ávila Ureta']::text[], 'María Antonia Ávila Ureta', 'ready', '')
) AS seed(entry_id, person_id, canonical_name, aliases, source_text, review_status, review_note)
ON CONFLICT (event_id, person_id) DO NOTHING;

-- Nuevo contrato del formulario: origen obligatorio de opción única; p_local_activities usa
-- los códigos ya presentes en la UI; sin campos de texto p_iglesia_local ni p_raifd_ref. La
-- referencia interna RAIFD se deriva del person_id cotejado en servidor, nunca del cliente.
-- Núcleo privado común. Solo lo invocan los wrappers autenticados de abajo.
CREATE OR REPLACE FUNCTION afd_private.register_participant_core(
  p_actor uuid,
  p_participant_user uuid,
  p_event uuid,
  p_name text,
  p_cobertura text,
  p_carnet text,
  p_province text,
  p_municipio text,
  p_localidad text,
  p_requested_type text,
  p_consent_version text,
  p_origin text,
  p_local_activities text[],
  p_hospedaje text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  x public.participants%ROWTYPE;
  actual_type text;
  v_name text := pg_catalog.btrim(p_name);
  v_cobertura text := pg_catalog.btrim(p_cobertura);
  v_carnet text := pg_catalog.btrim(p_carnet);
  v_province text := pg_catalog.btrim(p_province);
  v_municipio text := pg_catalog.btrim(p_municipio);
  v_localidad text := pg_catalog.btrim(p_localidad);
  v_hospedaje text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_hospedaje, 'necesito')));
  v_origin text;
  v_raifd_ref text := '';
  v_raifd_person_id text;
  v_raifd_match_count bigint;
  v_constraint_name text;
BEGIN
  IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor
     OR (p_participant_user IS NOT NULL AND p_participant_user IS DISTINCT FROM p_actor) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_event IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_EVENT';
  END IF;
  IF v_name IS NULL OR pg_catalog.length(v_name) < 2 OR pg_catalog.length(v_name) > 150 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_NAME';
  END IF;
  IF v_cobertura IS NULL OR pg_catalog.length(v_cobertura) < 1 OR pg_catalog.length(v_cobertura) > 150 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_COBERTURA';
  END IF;
  IF v_carnet IS NULL OR v_carnet !~ '^[0-9]{11}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_CARNET';
  END IF;
  IF v_province IS NULL OR pg_catalog.length(v_province) < 1 OR pg_catalog.length(v_province) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_PROVINCE';
  END IF;
  IF v_municipio IS NULL OR pg_catalog.length(v_municipio) < 1 OR pg_catalog.length(v_municipio) > 100 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_MUNICIPIO';
  END IF;
  IF v_localidad IS NULL OR pg_catalog.length(v_localidad) < 1 OR pg_catalog.length(v_localidad) > 150 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_LOCALIDAD';
  END IF;
  IF v_hospedaje NOT IN ('tengo', 'necesito', 'pago') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_HOSPEDAJE';
  END IF;
  IF p_origin IS NULL OR p_origin NOT IN ('raifd', 'iglesia_local', 'general') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_ORIGIN';
  END IF;
  IF p_local_activities IS NULL
     OR pg_catalog.array_position(p_local_activities, NULL::text) IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_LOCAL_OPTIONS';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(p_local_activities) AS selected(activity)
    WHERE selected.activity NOT IN ('servicios', 'venta_alimento')
  ) OR (
    SELECT pg_catalog.count(*) FROM pg_catalog.unnest(p_local_activities) AS selected(activity)
  ) <> (
    SELECT pg_catalog.count(DISTINCT selected.activity)
    FROM pg_catalog.unnest(p_local_activities) AS selected(activity)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_LOCAL_OPTIONS';
  END IF;
  IF p_origin <> 'iglesia_local' AND pg_catalog.cardinality(p_local_activities) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'LOCAL_OPTIONS_REQUIRE_LOCAL_ORIGIN';
  END IF;

  -- Bloquea el evento durante la operación para no aceptar términos o apertura obsoletos.
  PERFORM 1
  FROM public.events AS e
  WHERE e.id = p_event
    AND e.registration_open IS TRUE
    AND e.privacy_version = p_consent_version
  FOR SHARE OF e;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'REGISTRATION_CLOSED_OR_CONSENT_CHANGED';
  END IF;
  SELECT CASE WHEN t.self_selectable THEN t.code ELSE 'visitor' END
    INTO actual_type
  FROM public.participant_types AS t
  WHERE t.event_id = p_event AND t.code = p_requested_type
  FOR SHARE OF t;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_TYPE';
  END IF;

  CASE p_origin
    WHEN 'raifd' THEN
      -- Solo coincidencia exacta normalizada contra una persona lista/aprobada tras revisión.
      -- Cero o varias coincidencias se rechazan de forma idéntica; no se convierte a General.
      SELECT pg_catalog.count(DISTINCT d.person_id), pg_catalog.min(d.person_id)
        INTO v_raifd_match_count, v_raifd_person_id
      FROM afd_private.raifd_directory_people AS d
      JOIN afd_private.raifd_directory_entries AS e
        ON e.event_id = d.event_id AND e.entry_id = d.entry_id
      CROSS JOIN LATERAL pg_catalog.unnest(
        pg_catalog.array_cat(ARRAY[d.canonical_name]::text[], COALESCE(d.aliases, ARRAY[]::text[]))
      ) AS candidate(candidate_name)
      WHERE d.event_id = p_event
        AND e.is_active IS TRUE
        AND d.review_status IN ('ready', 'approved_after_review')
        AND afd_private.normalize_raifd_name(candidate.candidate_name)
            = afd_private.normalize_raifd_name(v_name);
      IF v_raifd_match_count <> 1 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'RAIFD_NAME_NOT_VERIFIED';
      END IF;
      v_origin := 'raifd';
      v_raifd_ref := v_raifd_person_id;
    WHEN 'iglesia_local' THEN v_origin := 'iglesia_local';
    WHEN 'general' THEN v_origin := 'general';
  END CASE;

  INSERT INTO public.participants(
    event_id, user_id, registration_created_by, full_name, church, province, municipio, localidad,
    cobertura, carnet_identidad, requested_type, approved_type, consent_version, hospedaje,
    iglesia_local, raifd_ref, origin_kind, confirmation_status, price_category, local_activities
  )
  VALUES (
    p_event, p_participant_user, p_actor, v_name, '', v_province, v_municipio, v_localidad,
    v_cobertura, v_carnet, p_requested_type, actual_type, p_consent_version, v_hospedaje,
    '', v_raifd_ref, v_origin, 'preinscrito',
    CASE v_origin WHEN 'raifd' THEN 'raifd' WHEN 'iglesia_local' THEN 'local' ELSE 'general' END,
    p_local_activities
  )
  RETURNING * INTO x;

  IF p_participant_user IS NOT NULL THEN
    INSERT INTO public.event_memberships(event_id, user_id, role)
    VALUES (p_event, p_participant_user, 'attendee')
    ON CONFLICT DO NOTHING;
  END IF;

  -- Solo se devuelve el identificador/QR que acaba de emitirse en esta misma inserción.
  RETURN pg_catalog.jsonb_build_object(
    'participant_id', x.id,
    'registration_number', x.registration_number,
    'qr_token', x.qr_token,
    'approved_type', x.approved_type
  );
EXCEPTION
  WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name = 'participants_event_carnet_uidx' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'DUPLICATE_CI';
    ELSIF v_constraint_name = 'participants_event_id_user_id_key'
       OR p_participant_user IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_ALREADY_REGISTERED';
    END IF;
    RAISE;
END;
$function$;
ALTER FUNCTION afd_private.register_participant_core(
  uuid, uuid, uuid, text, text, text, text, text, text, text, text, text, text[], text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION afd_private.register_participant_core(
  uuid, uuid, uuid, text, text, text, text, text, text, text, text, text, text[], text
) FROM PUBLIC, anon, authenticated, service_role;

-- Alta pública individual: requiere sesión anónima y solo crea la inscripción de esa sesión.
CREATE OR REPLACE FUNCTION public.register_participant(
  p_event uuid,
  p_name text,
  p_cobertura text,
  p_carnet text,
  p_province text,
  p_municipio text,
  p_localidad text,
  p_requested_type text,
  p_consent_version text,
  p_origin text,
  p_local_activities text[],
  p_hospedaje text DEFAULT 'necesito'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR COALESCE(auth.jwt() ->> 'is_anonymous', 'false') <> 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  RETURN afd_private.register_participant_core(
    auth.uid(), auth.uid(), p_event, p_name, p_cobertura, p_carnet, p_province,
    p_municipio, p_localidad, p_requested_type, p_consent_version, p_origin,
    p_local_activities, p_hospedaje
  );
END;
$function$;
ALTER FUNCTION public.register_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.register_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) TO authenticated;

-- Alta de equipo: mismo contrato/campos que el formulario público, pero sin cuenta participante.
-- Solo Inscripción admin/ops activos; cada llamada registra una persona, no existe límite global.
CREATE OR REPLACE FUNCTION public.register_inscription_participant(
  p_event uuid,
  p_name text,
  p_cobertura text,
  p_carnet text,
  p_province text,
  p_municipio text,
  p_localidad text,
  p_requested_type text,
  p_consent_version text,
  p_origin text,
  p_local_activities text[],
  p_hospedaje text DEFAULT 'necesito'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF p_event IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_EVENT';
  END IF;

  PERFORM 1
  FROM public.event_memberships AS em
  WHERE em.event_id = p_event
    AND em.user_id = v_actor
    AND em.active IS TRUE
    AND em.role IN ('staff', 'coordinator')
  FOR SHARE OF em;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  PERFORM 1
  FROM public.commission_members AS cm
  JOIN public.commissions AS c
    ON c.event_id = cm.event_id AND c.id = cm.commission_id
  WHERE cm.event_id = p_event
    AND cm.user_id = v_actor
    AND c.event_id = p_event
    AND c.scope IN ('inscription_admin', 'inscription_ops')
  FOR SHARE OF cm, c;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  RETURN afd_private.register_participant_core(
    v_actor, NULL, p_event, p_name, p_cobertura, p_carnet, p_province,
    p_municipio, p_localidad, p_requested_type, p_consent_version, p_origin,
    p_local_activities, p_hospedaje
  );
END;
$function$;
ALTER FUNCTION public.register_inscription_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.register_inscription_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_inscription_participant(
  uuid, text, text, text, text, text, text, text, text, text, text[], text
) TO authenticated;

-- La ruta antigua infería origen desde texto libre; se revoca por completo.
REVOKE ALL ON FUNCTION public.register_participant(
  uuid, text, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.register_participant(
  uuid, text, text, text, text, text, text, text, text, text, text, text
) FROM PUBLIC, anon, authenticated, service_role;

-- Reporte nominal restringido a miembros activos de la comisión RAIFD del mismo evento.
-- No lee ni modifica las tablas/cola de Check-in. No devuelve aliases, texto fuente ni notas.
CREATE FUNCTION public.get_raifd_report(
  p_event uuid,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF p_event IS NULL OR p_offset IS NULL OR p_offset < 0
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_REPORT_PAGE';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.event_memberships AS em
    WHERE em.event_id = p_event
      AND em.user_id = v_actor
      AND em.active IS TRUE
      AND em.role IN ('staff', 'coordinator')
  ) OR NOT EXISTS (
    SELECT 1
    FROM public.commission_members AS cm
    JOIN public.commissions AS c
      ON c.event_id = cm.event_id
     AND c.id = cm.commission_id
    WHERE cm.event_id = p_event
      AND cm.user_id = v_actor
      AND c.scope = 'raifd'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  WITH roster AS (
    SELECT e.event_id, e.entry_id, e.section, e.printed_number, e.geography, e.ministry,
           d.person_id, d.canonical_name, d.aliases, d.review_status
    FROM afd_private.raifd_directory_entries AS e
    JOIN afd_private.raifd_directory_people AS d
      ON d.event_id = e.event_id AND d.entry_id = e.entry_id
    WHERE e.event_id = p_event AND e.is_active IS TRUE
  ),
  roster_aliases AS (
    SELECT r.person_id, r.review_status,
           afd_private.normalize_raifd_name(a.alias_name) AS normalized_name
    FROM roster AS r
    CROSS JOIN LATERAL pg_catalog.unnest(
      pg_catalog.array_cat(ARRAY[r.canonical_name]::text[], COALESCE(r.aliases, ARRAY[]::text[]))
    ) AS a(alias_name)
    WHERE afd_private.normalize_raifd_name(a.alias_name) <> ''
  ),
  duplicate_directory_aliases AS (
    SELECT normalized_name
    FROM roster_aliases
    GROUP BY normalized_name
    HAVING pg_catalog.count(DISTINCT person_id) > 1
  ),
  active_raifd_participants AS (
    SELECT p.id, p.registration_number, p.full_name,
           afd_private.normalize_raifd_name(p.full_name) AS normalized_name
    FROM public.participants AS p
    WHERE p.event_id = p_event
      AND p.origin_kind = 'raifd'
      AND p.status = 'active'
      AND p.confirmation_status IN ('preinscrito', 'confirmado')
  ),
  participant_name_counts AS (
    SELECT normalized_name, pg_catalog.count(DISTINCT id) AS participant_count
    FROM active_raifd_participants
    WHERE normalized_name <> ''
    GROUP BY normalized_name
  ),
  classified AS (
    SELECT r.*,
           (SELECT pg_catalog.count(DISTINCT p.id)
            FROM roster_aliases AS a
            JOIN active_raifd_participants AS p
              ON p.normalized_name = a.normalized_name
            WHERE a.person_id = r.person_id) AS participant_matches,
           EXISTS (
             SELECT 1
             FROM roster_aliases AS a
             JOIN duplicate_directory_aliases AS dup
               ON dup.normalized_name = a.normalized_name
             WHERE a.person_id = r.person_id
           ) AS has_directory_alias_collision,
           CASE
             WHEN r.review_status = 'needs_review'
               OR EXISTS (
                 SELECT 1
                 FROM roster_aliases AS a
                 JOIN duplicate_directory_aliases AS dup
                   ON dup.normalized_name = a.normalized_name
                 WHERE a.person_id = r.person_id
               )
               OR (SELECT pg_catalog.count(DISTINCT p.id)
                   FROM roster_aliases AS a
                   JOIN active_raifd_participants AS p
                     ON p.normalized_name = a.normalized_name
                   WHERE a.person_id = r.person_id) > 1
               THEN 'review'
             WHEN (SELECT pg_catalog.count(DISTINCT p.id)
                   FROM roster_aliases AS a
                   JOIN active_raifd_participants AS p
                     ON p.normalized_name = a.normalized_name
                   WHERE a.person_id = r.person_id) = 1
               THEN 'registered'
             ELSE 'missing'
           END AS report_status
    FROM roster AS r
  ),
  participant_review AS (
    SELECT p.id, p.registration_number, p.full_name,
           CASE
             WHEN p.normalized_name = '' THEN 'empty_participant_name'
             WHEN pg_catalog.count(DISTINCT a.person_id) = 0 THEN 'no_exact_directory_match'
             ELSE 'duplicate_or_unreviewed_match'
           END AS reason
    FROM active_raifd_participants AS p
    LEFT JOIN roster_aliases AS a
      ON a.normalized_name = p.normalized_name
    LEFT JOIN roster AS r
      ON r.person_id = a.person_id
    LEFT JOIN participant_name_counts AS pc
      ON pc.normalized_name = p.normalized_name
    GROUP BY p.id, p.registration_number, p.full_name, p.normalized_name, pc.participant_count
    HAVING p.normalized_name = ''
       OR pg_catalog.count(DISTINCT a.person_id) <> 1
       OR pg_catalog.bool_or(r.review_status = 'needs_review') IS TRUE
       OR pg_catalog.bool_or(a.normalized_name IN (
            SELECT dup.normalized_name FROM duplicate_directory_aliases AS dup
          )) IS TRUE
       OR COALESCE(pc.participant_count, 0) > 1
  )
  SELECT pg_catalog.jsonb_build_object(
    'generated_at', pg_catalog.now(),
    'page', pg_catalog.jsonb_build_object('offset', p_offset, 'limit', p_limit),
    'summary', pg_catalog.jsonb_build_object(
      'directory_people', (SELECT pg_catalog.count(*) FROM classified),
      'directory_records', (SELECT pg_catalog.count(DISTINCT entry_id) FROM classified),
      'registered', (SELECT pg_catalog.count(*) FROM classified WHERE report_status = 'registered'),
      'missing_exact_match', (SELECT pg_catalog.count(*) FROM classified WHERE report_status = 'missing'),
      'review', (SELECT pg_catalog.count(*) FROM classified WHERE report_status = 'review'),
      'active_raifd_registrations', (SELECT pg_catalog.count(*) FROM active_raifd_participants),
      'participant_review', (SELECT pg_catalog.count(*) FROM participant_review)
    ),
    'missing_definition',
      'Sin coincidencia exacta normalizada entre el nombre del directorio y una inscripción RAIFD activa; revisar la lista de participantes para cotejo manual antes de concluir que falta.',
    'entries', COALESCE((
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'entry_id', page.entry_id,
          'name', page.canonical_name,
          'section', page.section,
          'printed_number', page.printed_number,
          'geography', page.geography,
          'ministry', page.ministry,
          'status', page.report_status,
          'matched_participant_name', CASE WHEN page.report_status = 'registered' THEN (
            SELECT pg_catalog.min(p.full_name)
            FROM roster_aliases AS a
            JOIN active_raifd_participants AS p ON p.normalized_name = a.normalized_name
            WHERE a.person_id = page.person_id
          ) ELSE NULL END,
          'review_reason', CASE
            WHEN page.review_status = 'needs_review' THEN 'directory_source_needs_manual_review'
            WHEN page.has_directory_alias_collision THEN 'ambiguous_directory_alias'
            WHEN page.participant_matches > 1 THEN 'multiple_active_raifd_participants'
            ELSE NULL
          END
        ) ORDER BY page.section, page.printed_number, page.entry_id, page.person_id
      )
      FROM (
        SELECT * FROM classified
        ORDER BY section, printed_number, entry_id, person_id
        LIMIT p_limit OFFSET p_offset
      ) AS page
    ), '[]'::jsonb),
    'participant_review', COALESCE((
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'registration_number', page.registration_number,
          'name', page.full_name,
          'reason', page.reason
        ) ORDER BY page.registration_number
      )
      FROM (
        SELECT * FROM participant_review
        ORDER BY registration_number
        LIMIT p_limit OFFSET p_offset
      ) AS page
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;
ALTER FUNCTION public.get_raifd_report(uuid, integer, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_raifd_report(uuid, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_raifd_report(uuid, integer, integer) TO authenticated;

-- La tabla privada de roster no es directamente accesible; el RPC de reporte es la única
-- superficie intencional para miembros RAIFD. No se alteran policies ni datos de Check-in.

-- 100 es un límite fijo por evento, no un límite de inscripciones. La migración aborta si ya
-- existen más de 100 asignaciones VIP; no degrada ni borra registros para forzar el dato.
DO $vip_quota_preflight$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.participants
    GROUP BY event_id
    HAVING pg_catalog.count(*) FILTER (WHERE is_vip IS TRUE) > 100
  ) THEN
    RAISE EXCEPTION 'VIP_ASSIGNMENTS_EXCEED_FIXED_LIMIT_100';
  END IF;

  UPDATE public.inscription_settings AS s
  SET vip_quota = 100,
      vip_used = COALESCE((
        SELECT pg_catalog.count(*)::integer
        FROM public.participants AS p
        WHERE p.event_id = s.event_id AND p.is_vip IS TRUE
      ), 0),
      updated_at = pg_catalog.now();

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.inscription_settings'::regclass
      AND conname = 'inscription_settings_vip_quota_fixed_100_check'
  ) THEN
    ALTER TABLE public.inscription_settings
      ADD CONSTRAINT inscription_settings_vip_quota_fixed_100_check CHECK (vip_quota = 100);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.inscription_settings'::regclass
      AND conname = 'inscription_settings_vip_used_max_100_check'
  ) THEN
    ALTER TABLE public.inscription_settings
      ADD CONSTRAINT inscription_settings_vip_used_max_100_check CHECK (vip_used BETWEEN 0 AND 100);
  END IF;
END;
$vip_quota_preflight$;

CREATE OR REPLACE FUNCTION public.confirm_participant(
  p_event uuid,
  p_participant uuid,
  p_make_vip boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_participant public.participants%ROWTYPE;
  v_settings public.inscription_settings%ROWTYPE;
  v_category text;
  v_amount numeric(12,2);
  v_vip_used integer;
  v_vip_remaining integer;
  v_rows integer;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'UNAUTHENTICATED';
  END IF;
  IF COALESCE(auth.jwt() ->> 'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  IF p_event IS NULL OR p_participant IS NULL OR p_make_vip IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'INVALID_REQUEST';
  END IF;

  PERFORM 1 FROM public.event_memberships AS em
  WHERE em.event_id = p_event AND em.user_id = v_actor AND em.active IS TRUE
  FOR SHARE OF em;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;
  PERFORM 1
  FROM public.commission_members AS cm
  JOIN public.commissions AS c ON c.event_id = cm.event_id AND c.id = cm.commission_id
  WHERE cm.event_id = p_event AND cm.user_id = v_actor
    AND c.event_id = p_event AND c.scope IN ('inscription_admin', 'inscription_ops')
  FOR SHARE OF cm, c;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'FORBIDDEN';
  END IF;

  SELECT p.* INTO v_participant
  FROM public.participants AS p
  WHERE p.id = p_participant AND p.event_id = p_event
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_NOT_FOUND';
  END IF;

  IF v_participant.confirmation_status = 'confirmado' THEN
    IF v_participant.is_vip IS DISTINCT FROM p_make_vip THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
    END IF;
    SELECT 100 - pg_catalog.count(*)::integer INTO v_vip_remaining
    FROM public.participants AS p WHERE p.event_id = p_event AND p.is_vip IS TRUE;
    RETURN pg_catalog.jsonb_build_object(
      'participant_id', v_participant.id,
      'confirmation_status', v_participant.confirmation_status,
      'is_vip', v_participant.is_vip,
      'price_category', v_participant.price_category,
      'amount_due', v_participant.amount_due,
      'vip_remaining', v_vip_remaining
    );
  END IF;

  IF v_participant.status IS DISTINCT FROM 'active'
     OR v_participant.confirmation_status IS DISTINCT FROM 'preinscrito' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PARTICIPANT_INELIGIBLE';
  END IF;
  IF v_participant.is_vip IS TRUE THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  -- Serializa decisiones para mantener precio/configuración y el contador por evento.
  SELECT s.* INTO v_settings
  FROM public.inscription_settings AS s WHERE s.event_id = p_event FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
  END IF;

  SELECT pg_catalog.count(*)::integer INTO v_vip_used
  FROM public.participants AS p WHERE p.event_id = p_event AND p.is_vip IS TRUE;
  IF v_vip_used > 100 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VIP_QUOTA_INVARIANT_BROKEN';
  END IF;

  IF p_make_vip IS TRUE THEN
    IF v_settings.price_vip_configured IS DISTINCT FROM TRUE OR v_settings.price_vip < 0 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
    END IF;
    IF v_vip_used >= 100 THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'VIP_QUOTA_EXHAUSTED';
    END IF;
    v_category := 'vip';
    v_amount := v_settings.price_vip;
    v_vip_used := v_vip_used + 1;
  ELSE
    CASE v_participant.price_category
      WHEN 'local' THEN
        IF v_settings.price_local_configured IS DISTINCT FROM TRUE OR v_settings.price_local < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'local'; v_amount := v_settings.price_local;
      WHEN 'general' THEN
        IF v_settings.price_general_configured IS DISTINCT FROM TRUE OR v_settings.price_general < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'general'; v_amount := v_settings.price_general;
      WHEN 'raifd' THEN
        IF v_settings.price_raifd_configured IS DISTINCT FROM TRUE OR v_settings.price_raifd < 0 THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFIGURATION_MISSING';
        END IF;
        v_category := 'raifd'; v_amount := v_settings.price_raifd;
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_PRICE_CATEGORY';
    END CASE;
  END IF;

  -- Ninguna comprobación de cuota bloquea la rama no VIP. El límite es solo para asignar VIP.
  UPDATE public.inscription_settings AS s
  SET vip_quota = 100, vip_used = v_vip_used, updated_at = pg_catalog.now()
  WHERE s.event_id = p_event;
  UPDATE public.participants AS p
  SET confirmation_status = 'confirmado',
      confirmed_at = pg_catalog.now(), confirmed_by = v_actor,
      is_vip = p_make_vip, price_category = v_category, amount_due = v_amount,
      updated_at = pg_catalog.now()
  WHERE p.id = p_participant AND p.event_id = p_event
    AND p.status = 'active' AND p.confirmation_status = 'preinscrito' AND p.is_vip IS FALSE;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CONFLICT';
  END IF;

  v_vip_remaining := 100 - v_vip_used;
  RETURN pg_catalog.jsonb_build_object(
    'participant_id', p_participant,
    'confirmation_status', 'confirmado',
    'is_vip', p_make_vip,
    'price_category', v_category,
    'amount_due', v_amount,
    'vip_remaining', v_vip_remaining
  );
END;
$function$;
ALTER FUNCTION public.confirm_participant(uuid, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.confirm_participant(uuid, uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_participant(uuid, uuid, boolean) TO authenticated;

-- La función de cotejo es la única superficie del directorio para RAIFD; no cambia Check-in.
-- Se revocan funciones auxiliares privadas de clientes y se mantiene el esquema fuera de PostgREST.
REVOKE ALL ON FUNCTION afd_private.normalize_raifd_name(text)
  FROM PUBLIC, anon, authenticated, service_role;
