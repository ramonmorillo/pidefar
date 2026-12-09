# Pidefar

## Actualizar el backend de Google Apps Script

1. Abre [`apps-script-backend.gs`](apps-script-backend.gs) en GitHub y pulsa **Raw** para copiar el archivo completo.
2. En la hoja de cálculo de Pidefar, abre **Extensiones → Apps Script**. Dentro de `Código.gs`, selecciona todo el contenido, pega el archivo completo y guarda. Si aparece «Unexpected end of input», comprueba que la copia llega hasta el final del archivo.
3. Ve a **Implementar → Gestionar implementaciones** y edita con el lápiz la aplicación web que ya usa Pidefar. Elige **Nueva versión** y pulsa **Implementar**. Al actualizar la implementación existente conservas la URL `/exec` de [`config.js`](config.js).

Guardar el archivo en el editor deja pendiente la actualización de la versión que ejecuta la aplicación web.

Si Pidefar avisó de que una solicitud se creó sin guardar el laboratorio, completa el dato en la fila existente de la pestaña `solicitudes` cuando estén disponibles las columnas de laboratorio. Para recuperar varias filas con identificador de CIMA, el editor de Apps Script permite ejecutar `backfillLaboratorios`. Reenviar una solicitud ya creada generaría un duplicado.
