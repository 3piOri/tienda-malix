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

## 5. Crear el usuario administrador

En **Authentication > Users**, crea el usuario con el correo y la contraseña que usarás en el panel. Desactiva el registro público de usuarios: cualquier usuario autenticado tiene permisos administrativos según las políticas RLS incluidas.

El acceso a `/admin` usa este inicio de sesión de Supabase Auth. No guardes el correo ni la contraseña en el código o en variables `VITE_*`.

## 6. Migrar datos existentes de IndexedDB

La primera carga puede conservar datos antiguos en el navegador:

1. Abre la tienda local.
2. Abre `/admin`.
3. Inicia sesión con el usuario administrador.
4. En **Lista de Precios Base**, pulsa **Actualizar** para leer Supabase.
5. Si quieres conservar precios locales anteriores, pulsa **Guardar Precios**.
6. Guarda también la configuración desde la pestaña **Configuración**.
7. Los pedidos nuevos se guardan automáticamente en Supabase.

Al iniciar sesión, los pedidos locales que aún no existan en Supabase y la configuración local se sincronizan. Confirma los datos en el panel de Supabase.

## 7. Seguridad y políticas RLS

La clave `anon` se usa en el frontend y no es una credencial de administrador. El esquema configura estas políticas:

- Solo usuarios autenticados pueden leer o escribir `store_settings`.
- Solo usuarios autenticados pueden leer, actualizar o eliminar pedidos.
- Visitantes pueden insertar pedidos y leer `public_prices` y `public_store_info`.

Las políticas distinguen entre usuarios autenticados y visitantes, no entre roles de administrador. Por eso, desactiva el registro público y crea únicamente cuentas de confianza en **Authentication > Users**.

La tienda pública consulta únicamente `public_prices` (`model`, `public_price`, `xxl_price`) y `public_store_info` (`id = 1`, `whatsapp_number`). El `supabase/schema.sql` base no crea estas tablas: ejecuta también el script que las crea, les da lectura RLS a `anon` y configura el trigger. `store_settings` permanece privada. Después de guardar precios o configuración en Admin, el trigger debe actualizar estas tablas públicas.

## 8. Verificación

1. Abre la tienda en otro navegador o equipo.
2. Visita `/admin` e inicia sesión con el usuario administrador.
3. Cambia y guarda un precio; confirma que se actualiza en Supabase.
4. Cierra sesión y confirma que el panel vuelve a pedir credenciales.
5. Envía un pedido como visitante y confirma que aparece en Supabase.
