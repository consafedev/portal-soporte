import { describe, expect, it } from 'vitest';
import {
  validarEstadoEsquemaBasePrueba,
  validarIdentidadBasePrueba,
  validarMismaInstanciaBasePrueba,
  type EstadoEsquemaBasePrueba,
  type IdentidadPostgresPrueba,
} from '../../apps/api/src/db/test-database-preflight.js';

const restriccionesEsperadasPrueba = [
  ['__drizzle_migrations', '__drizzle_migrations_pkey', 'p'],
  ['audit_events', 'audit_events_actor_user_id_users_id_fk', 'f'],
  ['audit_events', 'audit_events_outcome_check', 'c'],
  ['audit_events', 'audit_events_pkey', 'p'],
  ['audit_events', 'audit_events_target_user_id_users_id_fk', 'f'],
  ['auth_invariants', 'auth_invariants_pkey', 'p'],
  ['auth_invariants', 'auth_invariants_singleton_check', 'c'],
  ['auth_throttle_windows', 'auth_throttle_attempt_count_check', 'c'],
  ['auth_throttle_windows', 'auth_throttle_expiration_check', 'c'],
  ['auth_throttle_windows', 'auth_throttle_scope_check', 'c'],
  ['auth_throttle_windows', 'auth_throttle_windows_pkey', 'p'],
  ['client_capabilities', 'client_capabilities_changed_by_user_id_users_id_fk', 'f'],
  ['client_capabilities', 'client_capabilities_client_id_clients_id_fk', 'f'],
  ['client_capabilities', 'client_capabilities_id_check', 'c'],
  ['client_capabilities', 'client_capabilities_pkey', 'p'],
  ['client_sap_environments', 'client_sap_environments_client_id_clients_id_fk', 'f'],
  ['client_sap_environments', 'client_sap_environments_code_check', 'c'],
  ['client_sap_environments', 'client_sap_environments_name_check', 'c'],
  ['client_sap_environments', 'client_sap_environments_pkey', 'p'],
  ['client_sap_environments', 'client_sap_environments_status_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_client_id_clients_id_fk', 'f'],
  ['client_connection_profiles', 'client_connection_profiles_created_by_user_id_users_id_fk', 'f'],
  ['client_connection_profiles', 'client_connection_profiles_pkey', 'p'],
  ['client_connection_profiles', 'client_connection_profiles_type_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_environment_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_status_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_name_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_destination_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_destination_endpoint_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_database_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_gateway_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_gateway_endpoint_check', 'c'],
  ['client_connection_profiles', 'client_connection_profiles_complete_endpoint_check', 'c'],
  ['client_user_assignments', 'client_user_assignments_client_id_clients_id_fk', 'f'],
  ['client_user_assignments', 'client_user_assignments_granted_by_user_id_users_id_fk', 'f'],
  ['client_user_assignments', 'client_user_assignments_pkey', 'p'],
  ['client_user_assignments', 'client_user_assignments_revocation_metadata_check', 'c'],
  ['client_user_assignments', 'client_user_assignments_revoked_by_user_id_users_id_fk', 'f'],
  ['client_user_assignments', 'client_user_assignments_user_id_users_id_fk', 'f'],
  ['clients', 'clients_created_by_user_id_users_id_fk', 'f'],
  ['clients', 'clients_name_check', 'c'],
  ['clients', 'clients_pkey', 'p'],
  ['clients', 'clients_status_check', 'c'],
  ['recovery_tokens', 'recovery_tokens_expiration_check', 'c'],
  ['recovery_tokens', 'recovery_tokens_pkey', 'p'],
  ['recovery_tokens', 'recovery_tokens_purpose_check', 'c'],
  ['recovery_tokens', 'recovery_tokens_target_email_check', 'c'],
  ['recovery_tokens', 'recovery_tokens_token_hash_unique', 'u'],
  ['recovery_tokens', 'recovery_tokens_user_id_users_id_fk', 'f'],
  ['sessions', 'sessions_pkey', 'p'],
  ['sessions', 'sessions_token_hash_unique', 'u'],
  ['sessions', 'sessions_user_id_users_id_fk', 'f'],
  ['users', 'users_credential_state_check', 'c'],
  ['users', 'users_pkey', 'p'],
  ['users', 'users_role_check', 'c'],
  ['users', 'users_status_check', 'c'],
  ['users', 'users_theme_preference_check', 'c'],
].map(([tabla, nombre, tipo]) => ({
  esquema: 'portal',
  tabla: tabla!,
  nombre: nombre!,
  tipo: tipo!,
}));

/** Describe una conexión sintética que debe identificar solo el servidor de pruebas. */
function crearIdentidadPrueba(
  ajustes: Partial<IdentidadPostgresPrueba> = {},
): IdentidadPostgresPrueba {
  const rol = ajustes.rol ?? 'portal_test_app';
  const esMigrador = rol === 'portal_test_migrator';
  return {
    nombreBase: 'portal_soporte_test',
    rol,
    direccionServidor: '127.0.0.1',
    puertoServidor: 5432,
    versionServidor: 180007,
    inicioServidor: '2026-11-18T12:00:00.000Z',
    esSuperusuario: false,
    puedeCrearBases: false,
    puedeCrearRoles: false,
    puedeReplicar: false,
    puedeOmitirRls: false,
    sinMembresias: true,
    heredaRoles: false,
    puedeIniciarSesion: true,
    limiteConexiones: esMigrador ? 2 : 8,
    puedeCrearEsquemas: esMigrador,
    puedeConectar: true,
    puedeCrearTemporales: true,
    puedeUsarEsquemaPublico: true,
    puedeCrearEnEsquemaPublico: false,
    puedeUsarEsquemaPortal: true,
    puedeCrearEnEsquemaPortal: esMigrador,
    aclPublicoLimpio: true,
    permisosDmlExactos: true,
    sinAccesoObjetosFueraPortal: true,
    objetosPropiedadMigrador: true,
    ...ajustes,
  };
}

/** Construye el estado inicial sin objetos de aplicación. */
function crearEstadoVacio(): EstadoEsquemaBasePrueba {
  return {
    esquemas: ['portal', 'public'],
    tablas: [],
    secuencias: [],
    relaciones: [],
    restricciones: [],
    hashesMigraciones: [],
    objetosAdicionales: {
      rutinas: 0,
      disparadores: 0,
      politicas: 0,
      tiposPersonalizados: 0,
      reglas: 0,
      objetosGrandes: 0,
      extensiones: [],
    },
    filas: {
      usuarios: 0,
      sesiones: 0,
      tokens: 0,
      limitadores: 0,
      auditoria: 0,
      invariantes: 0,
      clientes: 0,
      ambientesSap: 0,
      perfilesConexion: 0,
      asignacionesCliente: 0,
      capacidadesCliente: 0,
    },
  };
}

/** Construye el único esquema migrado que admite una ejecución remota repetible. */
function crearEstadoMigrado(
  variantesHashesMigracion: readonly (readonly string[])[],
  incluirClientes = true,
  incluirPerfiles = true,
  incluirAccesoCliente = true,
  incluirRestriccionExecuteDeshabilitado = false,
  incluirRestriccionesEndpoint = true,
  incluirRestriccionEndpointCompleta = true,
): EstadoEsquemaBasePrueba {
  const tablas = [
    '__drizzle_migrations',
    'audit_events',
    'auth_invariants',
    'auth_throttle_windows',
    ...(incluirClientes ? ['client_sap_environments', 'clients'] : []),
    ...(incluirPerfiles ? ['client_connection_profiles'] : []),
    ...(incluirAccesoCliente ? ['client_capabilities', 'client_user_assignments'] : []),
    'recovery_tokens',
    'sessions',
    'users',
  ];
  const relaciones = [
    ['__drizzle_migrations', 'r'],
    ['__drizzle_migrations_id_seq', 'S'],
    ['__drizzle_migrations_pkey', 'i'],
    ['audit_events', 'r'],
    ['audit_events_actor_created_idx', 'i'],
    ['audit_events_created_at_idx', 'i'],
    ['audit_events_pkey', 'i'],
    ['audit_events_target_created_idx', 'i'],
    ['auth_invariants', 'r'],
    ['auth_invariants_pkey', 'i'],
    ['auth_throttle_expires_at_idx', 'i'],
    ['auth_throttle_windows', 'r'],
    ['auth_throttle_windows_pkey', 'i'],
    ...(incluirClientes
      ? [
          ['client_sap_environments', 'r'],
          ['client_sap_environments_client_code_unique', 'i'],
          ['client_sap_environments_client_id_idx', 'i'],
          ['client_sap_environments_pkey', 'i'],
          ['client_sap_environments_status_idx', 'i'],
          ['clients', 'r'],
          ['clients_display_name_idx', 'i'],
          ['clients_pkey', 'i'],
          ['clients_status_idx', 'i'],
        ]
      : []),
    ...(incluirPerfiles
      ? [
          ['client_connection_profiles', 'r'],
          ['client_connection_profiles_client_name_unique', 'i'],
          ['client_connection_profiles_client_id_idx', 'i'],
          ['client_connection_profiles_pkey', 'i'],
          ['client_connection_profiles_status_idx', 'i'],
        ]
      : []),
    ...(incluirAccesoCliente
      ? [
          ['client_capabilities', 'r'],
          ['client_capabilities_pkey', 'i'],
          ['client_user_assignments', 'r'],
          ['client_user_assignments_active_pair_unique', 'i'],
          ['client_user_assignments_pkey', 'i'],
          ['client_user_assignments_user_id_idx', 'i'],
        ]
      : []),
    ['recovery_tokens', 'r'],
    ['recovery_tokens_expires_at_idx', 'i'],
    ['recovery_tokens_pkey', 'i'],
    ['recovery_tokens_token_hash_unique', 'i'],
    ['recovery_tokens_user_id_idx', 'i'],
    ['sessions', 'r'],
    ['sessions_absolute_expires_at_idx', 'i'],
    ['sessions_idle_expires_at_idx', 'i'],
    ['sessions_pkey', 'i'],
    ['sessions_token_hash_unique', 'i'],
    ['sessions_user_id_idx', 'i'],
    ['users', 'r'],
    ['users_email_normalized_unique', 'i'],
    ['users_pkey', 'i'],
    ['users_username_normalized_unique', 'i'],
  ];
  return {
    esquemas: ['portal', 'public'],
    tablas: tablas.map((nombre) => ({ esquema: 'portal', nombre, tipo: 'BASE TABLE' })),
    secuencias: [{ esquema: 'portal', nombre: '__drizzle_migrations_id_seq' }],
    restricciones: restriccionesEsperadasPrueba
      .filter(
        (restriccion) =>
          (incluirClientes ||
            (restriccion.tabla !== 'client_sap_environments' && restriccion.tabla !== 'clients')) &&
          (incluirPerfiles || restriccion.tabla !== 'client_connection_profiles') &&
          (incluirRestriccionesEndpoint ||
            ![
              'client_connection_profiles_destination_endpoint_check',
              'client_connection_profiles_gateway_endpoint_check',
            ].includes(restriccion.nombre)) &&
          (incluirRestriccionEndpointCompleta ||
            restriccion.nombre !== 'client_connection_profiles_complete_endpoint_check') &&
          (incluirAccesoCliente ||
            (restriccion.tabla !== 'client_capabilities' &&
              restriccion.tabla !== 'client_user_assignments')),
      )
      .concat(
        incluirRestriccionExecuteDeshabilitado
          ? [
              {
                esquema: 'portal',
                tabla: 'client_capabilities',
                nombre: 'client_capabilities_execute_disabled_check',
                tipo: 'c',
              },
            ]
          : [],
      ),
    relaciones: relaciones.map(([nombre, tipo]) => ({
      esquema: 'portal',
      nombre: nombre!,
      tipo: tipo!,
    })),
    hashesMigraciones: variantesHashesMigracion.map((variantes) => variantes[0] ?? ''),
    objetosAdicionales: {
      rutinas: 0,
      disparadores: 0,
      politicas: 0,
      tiposPersonalizados: 0,
      reglas: 0,
      objetosGrandes: 0,
      extensiones: [{ nombre: 'plpgsql', esquema: 'pg_catalog' }],
    },
    filas: {
      usuarios: 0,
      sesiones: 0,
      tokens: 0,
      limitadores: 0,
      auditoria: 0,
      invariantes: 1,
      clientes: 0,
      ambientesSap: 0,
      perfilesConexion: 0,
      asignacionesCliente: 0,
      capacidadesCliente: 0,
    },
  };
}

describe('validación de identidad PostgreSQL de prueba', () => {
  it('acepta permisos PUBLIC base y el esquema portal para la aplicación', () => {
    const identidad = crearIdentidadPrueba();

    expect(validarIdentidadBasePrueba(identidad, 'portal_test_app')).toEqual(identidad);
  });

  it('acepta el migrador con CREATE limitado a la base y el esquema de prueba', () => {
    const identidad = crearIdentidadPrueba({
      rol: 'portal_test_migrator',
      puedeCrearEsquemas: true,
    });

    expect(validarIdentidadBasePrueba(identidad, 'portal_test_migrator')).toEqual(identidad);
  });

  it.each([
    ['base', { nombreBase: 'portal_soporte' }],
    ['rol', { rol: 'portal_app' }],
    ['dirección del servidor', { direccionServidor: '10.18.170.44' }],
    ['puerto del servidor', { puertoServidor: 15432 }],
    ['inicio de instancia', { inicioServidor: '' }],
    ['SUPERUSER', { esSuperusuario: true }],
    ['CREATEDB', { puedeCrearBases: true }],
    ['CREATEROLE', { puedeCrearRoles: true }],
    ['REPLICATION', { puedeReplicar: true }],
    ['BYPASSRLS', { puedeOmitirRls: true }],
    ['CREATE para la aplicación', { puedeCrearEsquemas: true }],
    ['TEMPORARY de PUBLIC ausente', { puedeCrearTemporales: false }],
    ['membresía en otro rol', { sinMembresias: false }],
    ['herencia de roles', { heredaRoles: true }],
    ['LOGIN desactivado', { puedeIniciarSesion: false }],
    ['límite de conexiones alto', { limiteConexiones: 99 }],
    ['USAGE de PUBLIC ausente en public', { puedeUsarEsquemaPublico: false }],
    ['CREATE en public', { puedeCrearEnEsquemaPublico: true }],
    ['CREATE en portal para runner', { puedeCrearEnEsquemaPortal: true }],
    ['ACL PUBLIC no aislada', { aclPublicoLimpio: false }],
    ['DML adicional', { permisosDmlExactos: false }],
    ['acceso fuera de portal', { sinAccesoObjetosFueraPortal: false }],
  ])('rechaza una identidad con %s inesperado', (_caso, ajustes) => {
    expect(() =>
      validarIdentidadBasePrueba(crearIdentidadPrueba(ajustes), 'portal_test_app'),
    ).toThrow('La identidad PostgreSQL no coincide con el rol y el destino de pruebas.');
  });

  it('rechaza un migrador sin CREATE limitado a su propia base de pruebas', () => {
    expect(() =>
      validarIdentidadBasePrueba(
        crearIdentidadPrueba({ rol: 'portal_test_migrator', puedeCrearEsquemas: false }),
        'portal_test_migrator',
      ),
    ).toThrow('La identidad PostgreSQL no coincide con el rol y el destino de pruebas.');
  });

  it('detecta que las dos credenciales alcanzan instancias distintas', () => {
    expect(() =>
      validarMismaInstanciaBasePrueba(
        crearIdentidadPrueba(),
        crearIdentidadPrueba({ inicioServidor: '2026-11-18T12:05:00.000Z' }),
      ),
    ).toThrow('Las credenciales de prueba no alcanzan la misma instancia PostgreSQL.');
  });
});

describe('validación del estado persistente de la base de pruebas', () => {
  const hashesEsperados = [
    'hash-0000',
    'hash-0001',
    'hash-0002',
    'hash-0003',
    'hash-0004',
    'hash-0005',
    'hash-0006',
    'hash-0007',
    'hash-0008',
    'hash-0009',
    'hash-0010',
    'hash-0011',
  ].map((hash) => [hash]);

  it('acepta una base nueva antes de aplicar migraciones', () => {
    expect(validarEstadoEsquemaBasePrueba(crearEstadoVacio(), hashesEsperados)).toBe('vacio');
  });

  it('acepta la base vacía con el esquema portal ya creado por aprovisionamiento', () => {
    expect(
      validarEstadoEsquemaBasePrueba(
        { ...crearEstadoVacio(), esquemas: ['public', 'portal'] },
        hashesEsperados,
      ),
    ).toBe('vacio');
  });

  it('acepta solo las tablas versionadas y vacías del Portal tras migrar', () => {
    expect(
      validarEstadoEsquemaBasePrueba(crearEstadoMigrado(hashesEsperados), hashesEsperados),
    ).toBe('migrado');
  });

  it('acepta el estado exacto 0010 como pendiente de la migración de capacidades de Complementos 0011', () => {
    const estadoAnterior = crearEstadoMigrado(hashesEsperados.slice(0, -1));

    expect(validarEstadoEsquemaBasePrueba(estadoAnterior, hashesEsperados)).toBe(
      'migracion-pendiente',
    );
  });

  it('acepta el estado exacto 0009 como pendiente de la migración correctiva 0010', () => {
    const estadoAnterior = crearEstadoMigrado(
      hashesEsperados.slice(0, -1),
      true,
      true,
      true,
      false,
      true,
      false,
    );

    expect(validarEstadoEsquemaBasePrueba(estadoAnterior, hashesEsperados)).toBe(
      'migracion-pendiente',
    );
  });

  it('acepta el estado exacto 0008 como pendiente de las migraciones 0009 y 0010', () => {
    const estadoAnterior = crearEstadoMigrado(
      hashesEsperados.slice(0, -2),
      true,
      true,
      true,
      false,
      false,
      false,
    );

    expect(validarEstadoEsquemaBasePrueba(estadoAnterior, hashesEsperados)).toBe(
      'migracion-pendiente',
    );
  });

  it('rechaza un estado anterior a 0008 en lugar de asumir que puede saltarse migraciones', () => {
    const estadoAntiguo = crearEstadoMigrado(
      hashesEsperados.slice(0, -3),
      true,
      true,
      true,
      true,
      false,
      false,
    );

    expect(() => validarEstadoEsquemaBasePrueba(estadoAntiguo, hashesEsperados)).toThrow(
      'La base de pruebas contiene objetos o datos fuera del estado aprobado',
    );
  });

  it('acepta hashes equivalentes de archivos con finales de línea Windows o Unix', () => {
    const variantes = [
      'hash-0000',
      'hash-0001',
      'hash-0002',
      'hash-0003',
      'hash-0004',
      'hash-0005',
      'hash-0006',
      'hash-0007',
      'hash-0008',
      'hash-0009',
      'hash-0010',
    ].map((hash) => [`${hash}-windows`, `${hash}-unix`]);
    const estado = crearEstadoMigrado(variantes);

    expect(
      validarEstadoEsquemaBasePrueba(
        { ...estado, hashesMigraciones: variantes.map((hashes) => hashes[1] ?? '') },
        variantes,
      ),
    ).toBe('migrado');
  });

  it.each([
    ['esquema extra', { ...crearEstadoVacio(), esquemas: ['public', 'otra_app'] }],
    [
      'índice extra',
      {
        ...crearEstadoMigrado(hashesEsperados),
        relaciones: [
          ...crearEstadoMigrado(hashesEsperados).relaciones,
          { esquema: 'portal', nombre: 'users_extra_idx', tipo: 'i' },
        ],
      },
    ],
    [
      'restricción CHECK extra',
      {
        ...crearEstadoMigrado(hashesEsperados),
        restricciones: [
          ...crearEstadoMigrado(hashesEsperados).restricciones,
          {
            esquema: 'portal',
            tabla: 'users',
            nombre: 'users_external_check',
            tipo: 'c',
          },
        ],
      },
    ],
    [
      'clave foránea extra',
      {
        ...crearEstadoMigrado(hashesEsperados),
        restricciones: [
          ...crearEstadoMigrado(hashesEsperados).restricciones,
          {
            esquema: 'portal',
            tabla: 'users',
            nombre: 'users_external_fk',
            tipo: 'f',
          },
        ],
      },
    ],
    [
      'tabla extra',
      {
        ...crearEstadoVacio(),
        tablas: [{ esquema: 'public', nombre: 'datos', tipo: 'BASE TABLE' }],
      },
    ],
    ['historial incompleto', crearEstadoMigrado(hashesEsperados.slice(0, 2))],
    ['hash de migración distinto', crearEstadoMigrado([['externo'], ...hashesEsperados.slice(1)])],
    [
      'usuario previo',
      {
        ...crearEstadoMigrado(hashesEsperados),
        filas: { ...crearEstadoMigrado(hashesEsperados).filas, usuarios: 1 },
      },
    ],
    [
      'auditoría residual',
      {
        ...crearEstadoMigrado(hashesEsperados),
        filas: { ...crearEstadoMigrado(hashesEsperados).filas, auditoria: 1 },
      },
    ],
    [
      'cliente residual',
      {
        ...crearEstadoMigrado(hashesEsperados),
        filas: { ...crearEstadoMigrado(hashesEsperados).filas, clientes: 1 },
      },
    ],
    [
      'ambiente SAP residual',
      {
        ...crearEstadoMigrado(hashesEsperados),
        filas: { ...crearEstadoMigrado(hashesEsperados).filas, ambientesSap: 1 },
      },
    ],
    [
      'función SECURITY DEFINER',
      {
        ...crearEstadoMigrado(hashesEsperados),
        objetosAdicionales: {
          ...crearEstadoMigrado(hashesEsperados).objetosAdicionales,
          rutinas: 1,
        },
      },
    ],
    [
      'disparador externo',
      {
        ...crearEstadoMigrado(hashesEsperados),
        objetosAdicionales: {
          ...crearEstadoMigrado(hashesEsperados).objetosAdicionales,
          disparadores: 1,
        },
      },
    ],
    [
      'large object',
      {
        ...crearEstadoMigrado(hashesEsperados),
        objetosAdicionales: {
          ...crearEstadoMigrado(hashesEsperados).objetosAdicionales,
          objetosGrandes: 1,
        },
      },
    ],
    [
      'extensión ajena',
      {
        ...crearEstadoMigrado(hashesEsperados),
        objetosAdicionales: {
          ...crearEstadoMigrado(hashesEsperados).objetosAdicionales,
          extensiones: [{ nombre: 'extension_ajena', esquema: 'public' }],
        },
      },
    ],
  ])('rechaza estado no limpio con %s', (_caso, estado) => {
    expect(() => validarEstadoEsquemaBasePrueba(estado, hashesEsperados)).toThrow(
      /^La base de pruebas contiene objetos o datos fuera del estado aprobado/,
    );
  });
});
