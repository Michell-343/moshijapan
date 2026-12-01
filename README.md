# Japonés en contexto

Prototipo web para practicar japonés. El escenario principal es **Tu primer pedido en Tokio**, en Maruya Shokudō. El modo Escribir del restaurante usa Deepgram. El progreso se guarda en el navegador.

## Probar el chat escrito del restaurante

Requiere Node.js 24. En la raíz del proyecto, crea un archivo privado `.env` con `DEEPGRAM_API_KEY=tu_clave`. Luego ejecuta:

```powershell
node --env-file-if-exists=.env server/index.mjs
```

Abre `http://127.0.0.1:3000/`, entra al restaurante en modo **Escribir** y prueba `ひとりです`, `kitsune udon o kudasai` y `hai`. Para completar las misiones intermedias, pide antes la carta con `メニューをください` y pregunta `きつねうどんに何が入っていますか`. Si el servidor devuelve un error, el campo conserva el texto y puedes pulsar **Enviar** otra vez.

El servidor descarta el audio de Deepgram y usa sus cuatro campos de texto para mostrar el diálogo y las ayudas de lectura. El modo Hablar del restaurante y el chat libre mantienen su funcionamiento actual. Cada turno escrito abre una conexión de Deepgram, carga el historial reciente y se cierra después de la respuesta o al salir del restaurante. El servidor acepta hasta 1.000 caracteres por mensaje, cuatro turnos simultáneos y 30 por minuto.

Ejecuta `node verify-deepgram.mjs` para probar la integración con respuestas de prueba, o `node --env-file-if-exists=.env verify-deepgram.mjs --live` para hacer tres turnos reales con Deepgram.

## Probar en Windows

Instala Python 3.12 y abre PowerShell en la carpeta del proyecto.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m streamlit run streamlit_app.py
```

Streamlit muestra la dirección local. Para usar Escribir desde Streamlit, configura `RESTAURANT_TEXT_API_URL` con la URL del backend Node que termina en `/api/restaurant/text`. El notebook `Japonés en contexto.ipynb` incluye una exportación HTML y los pasos de publicación.

## Subir a GitHub

1. Crea un repositorio vacío llamado `japones-en-contexto` en tu cuenta u organización. Escoge quién podrá acceder al repositorio y a la aplicación.
2. En la carpeta del proyecto, ejecuta estos comandos. Reemplaza `TU_USUARIO` por la cuenta u organización propietaria.

```powershell
git init -b main
git add .
git status --short
git commit -m "Publicar prototipo de Japonés en contexto"
git remote add origin https://github.com/TU_USUARIO/japones-en-contexto.git
git push -u origin main
```

Conserva `src/` en la raíz. Para Streamlit, puedes subir `3.Escenarios/`, `4. iconos/` y `6.Tipografia_fuente/` por separado en la raíz o dentro de `RECURSOS/`. Para abrir `index.html` directamente, usa la estructura original con `RECURSOS/`. Respeta los nombres exactos, incluidas las tildes, los espacios y las mayúsculas. El archivo `.gitignore` excluye los materiales de referencia y los archivos de trabajo de Illustrator.

## Publicar en línea con Deepgram (recomendado: Render)

GitHub solo guarda el código. GitHub Pages publica archivos estáticos y no puede ejecutar `server/index.mjs`, así que allí el modo Escribir no tiene a quién llamar. La clave de Deepgram tampoco puede ir en el navegador. Hace falta un servidor Node encendido en algún hosting.

1. Sube el repositorio a GitHub. Comprueba que `.env` **no** aparece en `git status`.
2. En [Render](https://render.com) elige **New → Blueprint** y selecciona el repositorio. Render lee `render.yaml`.
3. Cuando lo pida, pega tu `DEEPGRAM_API_KEY`. Deja `APP_ORIGIN` vacío si vas a usar la app desde la URL de Render.
4. Abre `https://TU-SERVICIO.onrender.com/api/health`. Debe responder `{"ok":true,"deepgramKey":true}`. Después abre `https://TU-SERVICIO.onrender.com/` y prueba el modo Escribir.

En el plan gratuito, el servicio se duerme tras unos minutos sin uso y el primer mensaje puede tardar cerca de un minuto. Los errores de Deepgram aparecen en la pestaña **Logs** de Render.

**Si prefieres mantener el frontend en GitHub Pages o Streamlit:** despliega igualmente el servidor en Render. Luego pon `APP_ORIGIN` con el origen exacto del frontend, por ejemplo `https://tu-usuario.github.io`, sin barra final. Admite varios separados por comas. En GitHub Pages, escribe `https://TU-SERVICIO.onrender.com/api/restaurant/text` en la etiqueta `<meta name="restaurant-text-api">` de `index.html`. En Streamlit, usa la variable `RESTAURANT_TEXT_API_URL`. Si el chat responde «El origen de la aplicación no está autorizado», los logs de Render muestran el origen rechazado. Copia ese valor en `APP_ORIGIN`.

## Publicar en Streamlit Community Cloud

1. Inicia sesión en [Streamlit Community Cloud](https://share.streamlit.io/) y conecta la cuenta de GitHub que tiene acceso al repositorio.
2. Pulsa **Create app** y selecciona el repositorio `TU_USUARIO/japones-en-contexto`, la rama `main` y el archivo principal `streamlit_app.py`.
3. Usa Python 3.12 y pulsa **Deploy**. Para el modo Escribir, despliega también el backend Node con HTTPS, configura allí `DEEPGRAM_API_KEY` y `APP_ORIGIN` con el origen exacto de tu app de Streamlit. En Streamlit configura `RESTAURANT_TEXT_API_URL` con la URL pública HTTPS del endpoint. La clave de Deepgram solo va en el backend Node.
4. Abre el enlace generado en un celular. Comprueba el registro de invitado, los íconos de navegación, la carta de Maruya, la conversación y el cierre del escenario. Recarga la misma URL y comprueba que se conserva el progreso.

[Guía oficial de despliegue](https://docs.streamlit.io/deploy/streamlit-community-cloud/deploy-your-app/deploy)

Si el despliegue indica que falta el CSS, ejecuta `git ls-tree -r --name-only HEAD -- src/styles.css` en el repositorio conectado. Debe devolver exactamente `src/styles.css`. Si la salida está vacía, añade ese archivo, haz el commit y sube la rama que usa Streamlit. El empaquetador obtiene la ruta desde `index.html` y distingue mayúsculas y minúsculas también en Windows.

El progreso del servidor local y el de la URL publicada se guardan por separado, porque el navegador usa un almacenamiento por origen.
