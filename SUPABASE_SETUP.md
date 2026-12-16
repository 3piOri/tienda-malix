# Migración de datos a Supabase

Esta aplicación guarda ahora precios, configuración y pedidos en Supabase. IndexedDB sigue como respaldo temporal cuando Supabase no está configurado o no puede conectarse.

## 1. Crear el proyecto

1. Crea una cuenta y un proyecto nuevo en https://supabase.com.
2. Espera a que el proyecto termine de iniciar.
3. En **SQL Editor**, abre una consulta nueva.
4. Copia el contenido completo de `supabase/schema.sql` y ejecútalo.

## 2. Obtener las credenciales

En **Project Settings > API** copia:

- `Project URL`
- `Project API Keys > anon public`

No uses la clave `service_role` dentro del frontend ni la publiques en GitHub.

## 3. Configuración local

En la raíz del proyecto crea `.env.local` con:

```env
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_ANON_KEY=TU_CLAVE_PUBLICA_ANON
```

Reinicia Vite después de crear o cambiar el archivo:

```powershell
npm run dev
```

## 4. Configuración de GitHub Pages

En GitHub abre **Settings > Secrets and variables > Actions**.

Crea estos valores:

- Variable `VITE_SUPABASE_URL` con la URL del proyecto.
- Secret `VITE_SUPABASE_ANON_KEY` con la clave pública anon/publishable.

No pegues valores directamente en `.github/workflows/deploy.yml`. El workflow ya los lee por nombre desde GitHub Actions.

El workflow debe usar las variables al construir la aplicación. Las variables nuevas deben quedar en `.github/workflows/deploy.yml` como:

```yaml
env:
  VITE_SUPABASE_URL: ${{ vars.VITE_SUPABASE_URL }}
  VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
```

Ejecuta el workflow o vuelve a publicar `main`.

## 5. Migrar datos existentes de IndexedDB

La primera carga puede conservar datos antiguos en el navegador:

1. Abre la tienda local.
2. Abre `/admin`.
3. En **Lista de Precios Base**, pulsa **Actualizar** para leer Supabase.
4. Si quieres conservar precios locales anteriores, pulsa **Guardar Precios**.
5. Guarda también la configuración desde la pestaña **Configuración**.
6. Los pedidos nuevos se guardan automáticamente en Supabase.

Los pedidos y precios existentes en IndexedDB se suben automáticamente a Supabase la primera vez que se conecta desde un navegador. Vuelve a abrir la tienda después de configurar las variables y confirma los datos en el panel de Supabase.

## 6. Seguridad recomendada

El esquema incluido permite operaciones públicas mediante la clave anon para que el sitio funcione sin iniciar sesión. Esto no protege el PIN administrativo contra usuarios técnicos.

Para producción seria, sustituye el PIN frontend por Supabase Auth y cambia las políticas RLS:

- Solo administradores autenticados pueden leer/escribir `store_settings`.
- Solo administradores autenticados pueden actualizar/eliminar pedidos.
- Los visitantes pueden insertar pedidos.

## 7. Verificación

1. Abre la tienda en otro navegador o equipo.
2. Cambia un precio desde Admin.
3. Guarda.
4. Recarga.
5. Confirma que el precio aparece desde el mismo proyecto Supabase.
