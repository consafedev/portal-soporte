# Portal de Soporte e-Billia

Aplicación web interna para que los equipos de soporte ejecuten operaciones concretas, autorizadas y auditables sobre clientes de e-Billia. El portal centraliza flujos guiados y evita distribuir credenciales o acceso administrativo directo a los sistemas de clientes.

## Estado del proyecto

El repositorio está en evolución. Las decisiones funcionales, los límites del producto, los riesgos abiertos y el estado de cada entrega se consultan en los documentos del proyecto; una compilación exitosa por sí sola no autoriza una operación ni declara una versión lista para producción.

Los módulos disponibles en el árbol local incluyen RF-1 para CFDI de ingreso y Complementos para analizar CFDI de pago, conciliar facturas y procesar acciones confirmadas. Las escrituras requieren vista previa, autorización del backend, confirmación, transacción, auditoría y verificación posterior. Los módulos y permisos deben permanecer delimitados por cliente y acción.

## Arquitectura

El sistema es un monorepo TypeScript organizado como monolito modular. La interfaz web y la API se ejecutan como procesos separados. La API valida identidad y permisos, coordina las operaciones de negocio y utiliza adaptadores explícitos para los servicios internos y las conexiones externas.

```mermaid
flowchart LR
    Browser[Personal autorizado] --> Web[apps/web · Next.js]
    Web --> API[apps/api · Fastify]
    API --> Core[packages/core · servicios y puertos]
    API --> Contracts[packages/contracts · esquemas y DTO]
    API --> Connectors[packages/connectors · MySQL y SSH]
    API --> PortalDB[(PostgreSQL del portal)]
    API --> RF1[modules/rf-1 · flujo de facturas]
    API --> Comp[modules/complementos · pagos CFDI]
    Connectors --> CustomerDB[(MySQL de clientes)]
```

PostgreSQL guarda la información propia del portal. Las migraciones Drizzle se aplican únicamente a esa base. Las conexiones MySQL de clientes se realizan a través de adaptadores y operaciones permitidas; no se ejecutan migraciones ni SQL arbitrario sobre esas bases.

### Estructura del repositorio

| Ruta                   | Responsabilidad                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`             | Interfaz Next.js, navegación y llamadas a la API autorizada.                                                                                                                  |
| `apps/api`             | API Fastify, autenticación, autorización, validación de solicitudes y servicios del portal. Incluye el esquema, migraciones de PostgreSQL del portal y rutas de Complementos. |
| `packages/contracts`   | Tipos, DTO y esquemas compartidos entre capas.                                                                                                                                |
| `packages/core`        | Reglas y puertos compartidos, como autorización, auditoría y conexiones.                                                                                                      |
| `packages/connectors`  | Adaptadores de infraestructura, incluidos MySQL y SSH.                                                                                                                        |
| `packages/ui`          | Componentes y estilos compartidos de la interfaz.                                                                                                                             |
| `modules/rf-1`         | Dominio y contratos del flujo RF-1, separados del núcleo.                                                                                                                     |
| `modules/complementos` | Parser seguro, agrupación y mapeo del módulo Complementos. La especificación es [`COMPLEMENTOS_PAGO.md`](docs/specs/COMPLEMENTOS_PAGO.md).                                    |
| `docs/product`         | Acta, decisiones aprobadas y verificaciones pendientes.                                                                                                                       |
| `docs/specs`           | Contratos funcionales y reglas por módulo.                                                                                                                                    |
| `docs/architecture`    | Decisiones de arquitectura aceptadas.                                                                                                                                         |
| `docs/operations`      | CI, pruebas, despliegue, respaldos, tablero y bitácora.                                                                                                                       |
| `.github/workflows`    | Automatizaciones de integración continua.                                                                                                                                     |

La implementación de un módulo debe respetar su especificación y los contratos compartidos. Los cambios de contrato o de núcleo deben revisarse junto con las especificaciones y decisiones afectadas.

## Tecnologías

- Node.js `24.22.3` y pnpm `12.21.0`, fijados por `.node-version` y `package.json`.
- Next.js y React para la interfaz.
- Fastify y TypeBox para la API y validación de solicitudes/respuestas.
- PostgreSQL y Drizzle para los datos internos del portal.
- `mysql2` y `ssh2` mediante conectores restringidos para operaciones autorizadas en clientes.
- Vitest, Playwright, ESLint, Prettier y Secretlint para calidad y seguridad.
- Debian con `systemd` y Cloudflare Tunnel para la instalación productiva documentada, que no usa Docker. El fixture MySQL/SSH de CI sí crea servicios efímeros con Docker.

## Empezar en desarrollo

### Requisitos

Instala Node.js `24.22.3`, Corepack y pnpm `12.21.0`. Para las pruebas de integración y extremo a extremo también se requiere el entorno PostgreSQL aislado que describen los scripts y la estrategia de pruebas.

### Instalar dependencias

```bash
corepack pnpm@12.21.0 install --frozen-lockfile
```

Crea la configuración local a partir de `.env.example` y usa únicamente valores sintéticos y servicios aislados. Configura origen web/API y base PostgreSQL conforme al flujo de trabajo local. No copies credenciales productivas ni archivos de llaves al repositorio.

La interfaz puede ejecutarse con:

```bash
corepack pnpm@12.21.0 --filter @portal-soporte/web dev
```

La API requiere compilarse y contar con la configuración local de PostgreSQL antes de iniciarse. Los comandos de build y ejecución están definidos en `apps/api/package.json`; la inicialización de la cuenta administradora es un procedimiento separado y no tiene credenciales de ejemplo.

## Verificaciones

Los comandos principales definidos en el repositorio son:

```bash
corepack pnpm@12.21.0 verify:skills
corepack pnpm@12.21.0 format:check
corepack pnpm@12.21.0 lint
corepack pnpm@12.21.0 typecheck
corepack pnpm@12.21.0 test
corepack pnpm@12.21.0 test:integration
corepack pnpm@12.21.0 test:migrate-cli
corepack pnpm@12.21.0 test:e2e
corepack pnpm@12.21.0 test:mysql-fixture
corepack pnpm@12.21.0 build
corepack pnpm@12.21.0 check:secrets
corepack pnpm@12.21.0 check:dependencies:ci
```

Las pruebas deben usar fixtures y bases aisladas. Los scripts `:remote` usan la configuración local ignorada por Git y solo se ejecutan cuando existe autorización y un entorno de pruebas aprobado. Nunca apuntes pruebas, migraciones o datos sintéticos a bases productivas de clientes.

## Flujo de contribución

1. Revisa `AGENTS.md`, las decisiones aprobadas, la especificación afectada y el estado en `docs/operations/TASK_BOARD.md`.
2. Trabaja en una rama de tarea y limita los cambios al alcance asignado. Conserva cambios locales de otras tareas.
3. Ejecuta las verificaciones pertinentes y registra resultados, riesgos y límites en `docs/operations/WORKLOG.md`.
4. Abre un pull request hacia `main` con propósito, archivos afectados, pruebas, riesgos y procedimiento de rollback cuando corresponda.
5. Espera las verificaciones automáticas y la revisión requerida antes de integrar cambios.

### Integración continua actual

`.github/workflows/ci.yml` ejecuta verificaciones para pull requests y para pushes a `main` y ramas `codex/**`. Incluye formato, lint, pruebas unitarias, PostgreSQL aislado, CLI de migraciones, build, typecheck, E2E, escaneo de secretos, auditoría de dependencias y fixtures sintéticos MySQL/SSH.

El workflow actual **no despliega a producción**. Fusionar un pull request solo actualiza el repositorio y ejecuta CI; la publicación productiva continúa mediante el procedimiento controlado descrito en [`DEPLOYMENT_DEBIAN.md`](docs/operations/DEPLOYMENT_DEBIAN.md). No se debe anunciar despliegue automático hasta que exista un flujo dedicado, con aislamiento de secretos, autorización de producción, control de migraciones, health checks y rollback comprobable.

## Despliegue

La instalación corre en Debian como releases versionados, con servicios separados para web y API bajo `systemd`; el tráfico público llega mediante el túnel configurado. La guía de operaciones describe preparación, verificación, respaldo y rollback. Es un registro operativo con procedimientos e historial: antes de cada despliegue, confirma el release y la configuración activos y sigue la autorización registrada en el tablero y la bitácora.

Los despliegues productivos no deben ejecutarse desde una petición de pull ni exponer credenciales en GitHub Actions. Las migraciones internas del portal requieren revisión, respaldo y validación aislada; las bases de clientes no reciben DDL.

## Seguridad y datos

- Autorización en servidor por usuario, rol, módulo, acción y cliente; denegación por defecto.
- Secretos y llaves bajo custodia del servidor; nunca se guardan en Git, logs o ejemplos.
- XML fiscal y datos de clientes no se agregan a fixtures ni documentación. Usa datos sintéticos.
- Operaciones externas mediante conectores limitados, consultas parametrizadas, tiempos de espera y alcance validado.
- Las escrituras requieren confirmación, auditoría y verificación; resultados remotos ambiguos no se reintentan a ciegas.

## Documentos de referencia

- [`AGENTS.md`](AGENTS.md): reglas del repositorio, seguridad y ciclo de trabajo.
- [`PROJECT_CHARTER.md`](docs/product/PROJECT_CHARTER.md): objetivos, roles y alcance.
- [`DECISIONS_APPROVED.md`](docs/product/DECISIONS_APPROVED.md): decisiones funcionales aprobadas.
- [`OPEN_DECISIONS.md`](docs/product/OPEN_DECISIONS.md): verificaciones técnicas pendientes.
- [`PORTAL_CORE.md`](docs/specs/PORTAL_CORE.md): contratos del núcleo.
- [`RF-1_INSERTAR_FACTURAS_BD.md`](docs/specs/RF-1_INSERTAR_FACTURAS_BD.md): alcance de RF-1.
- [`RF-1_FIELD_MAPPING.md`](docs/specs/RF-1_FIELD_MAPPING.md) y [`RF-1_LOOKUP_RULES.md`](docs/specs/RF-1_LOOKUP_RULES.md): campos y búsquedas de RF-1.
- [`COMPLEMENTOS_PAGO.md`](docs/specs/COMPLEMENTOS_PAGO.md): análisis, conciliación y operaciones del módulo Complementos.
- [`ADR-0001_STACK.md`](docs/architecture/ADR-0001_STACK.md): arquitectura y stack.
- [`TEST_STRATEGY.md`](docs/operations/TEST_STRATEGY.md): capas de prueba y límites.
- [`TASK_BOARD.md`](docs/operations/TASK_BOARD.md) y [`WORKLOG.md`](docs/operations/WORKLOG.md): estado y evidencia de cada tarea.
- [`CLEAN_CODE.md`](docs/standards/CLEAN_CODE.md): convenciones de documentación y mantenimiento.
