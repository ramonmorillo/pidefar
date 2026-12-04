/**
 * Google Apps Script (Code.gs) - v1.3.
 * Mantiene altas/listado/cambio de estado e incidencias de suministro.
 * v1.3: laboratorio titular/comercializador y proveedor (columnas nuevas, se crean solas).
 *
 * Hojas esperadas: primera fila con cabeceras exactas.
 */

const SHEET_NAME = 'solicitudes';
const SHORTAGES_SHEET_NAME = 'incidencias_suministro';
const FINAL_STATES = ['Recibido', 'Cancelado', 'No necesario'];
const CIMA_DETAIL_URL = 'https://cima.aemps.es/cima/rest/medicamento';
const LAB_COLUMNS = ['laboratorio_titular', 'laboratorio_comercializador', 'proveedor'];
// Valores con los que CIMA indica "sin dato"; no se guardan como laboratorio.
const EMPTY_LAB_VALUES = ['NO PROCEDE', 'N/A', 'NA', '-', '--'];

function doGet(e) {
  const action = (e.parameter.action || '').toLowerCase();

  if (action === 'list') {
    return jsonResponse({ data: listRequests_() });
  }

  if (action === 'list_shortages') {
    return jsonResponse({ data: listShortages_() });
  }

  return jsonResponse({ error: 'Acción GET no soportada' });
}

function doPost(e) {
  try {
    const body = JSON.parse((e.postData && e.postData.contents) || '{}');
    const action = (body.action || '').toLowerCase();
    const payload = body.payload || {};

    if (action === 'create') {
      const created = createRequest_(payload);
      return jsonResponse({ ok: true, item: created });
    }

    if (action === 'update_status') {
      const updated = updateStatus_(payload);
      return jsonResponse({ ok: true, item: updated });
    }

    if (action === 'update_processor_notes') {
      const updated = updateProcessorNotes_(payload);
      return jsonResponse({ ok: true, item: updated });
    }

    if (action === 'update_provider') {
      const updated = updateProvider_(payload);
      return jsonResponse({ ok: true, item: updated });
    }

    if (action === 'create_shortage') {
      const created = createShortage(payload);
      return jsonResponse({ ok: true, item: created });
    }

    if (action === 'update_shortage') {
      const updated = updateShortage(payload);
      return jsonResponse({ ok: true, item: updated });
    }

    return jsonResponse({ error: 'Invalid action' });
  } catch (error) {
    return jsonResponse({ error: error.message || String(error) });
  }
}

function listRequests_() {
  const { sheet, headers } = getSheetWithHeaders_();
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  return values.slice(1).map((row) => rowToObject_(headers, row));
}

function createRequest_(payload) {
  ensureColumn_(SHEET_NAME, 'extranjeros');
  LAB_COLUMNS.forEach((column) => ensureColumn_(SHEET_NAME, column));
  const { sheet, headers, map } = getSheetWithHeaders_();

  const now = new Date();
  const row = new Array(headers.length).fill('');

  setByHeader_(row, map, 'id', payload.id || Utilities.getUuid());
  setByHeader_(row, map, 'created_at', now.toISOString());
  setByHeader_(row, map, 'fecha_necesidad', payload.fecha_necesidad || '');
  setByHeader_(row, map, 'fecha_cierre', '');

  setByHeader_(row, map, 'created_by', payload.created_by || '');
  setByHeader_(row, map, 'area', payload.area || '');
  setByHeader_(row, map, 'medicamento', payload.medicamento || '');
  setByHeader_(row, map, 'presentacion', payload.presentacion || '');
  setByHeader_(row, map, 'cantidad', payload.cantidad || '');
  setByHeader_(row, map, 'prioridad', payload.prioridad || '');
  setByHeader_(row, map, 'motivo', payload.motivo || '');
  setByHeader_(row, map, 'observaciones', payload.observaciones || '');
  setByHeader_(row, map, 'observaciones_tramitador', payload.observaciones_tramitador || '');
  setByHeader_(row, map, 'extranjeros', payload.extranjeros || '');
  setByHeader_(row, map, 'laboratorio_titular', cleanLab_(payload.laboratorio_titular));
  setByHeader_(row, map, 'laboratorio_comercializador', cleanLab_(payload.laboratorio_comercializador));
  // El proveedor lo asigna el tramitador (update_provider); nunca se toma del alta.
  setByHeader_(row, map, 'proveedor', '');

  setByHeader_(row, map, 'estado', payload.estado || 'Pendiente');

  setByHeader_(row, map, 'medicamento_normalizado', payload.medicamento_normalizado || '');
  setByHeader_(row, map, 'presentacion_normalizada', payload.presentacion_normalizada || '');
  setByHeader_(row, map, 'cn', payload.cn || '');
  setByHeader_(row, map, 'nombre_cima', payload.nombre_cima || '');
  setByHeader_(row, map, 'tiene_psuministro', payload.tiene_psuministro || '');
  setByHeader_(row, map, 'observ_psuministro', payload.observ_psuministro || '');

  sheet.appendRow(row);
  return rowToObject_(headers, row);
}

function updateStatus_(payload) {
  const { sheet, headers, map } = getSheetWithHeaders_();
  const id = String(payload.id || '');
  const newStatus = payload.estado || 'Pendiente';

  if (!id) throw new Error('Falta payload.id');

  const idCol = getRequiredIndex_(map, 'id') + 1;
  const data = sheet.getDataRange().getValues();

  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idCol - 1]) === id) {
      const rowNumber = r + 1;
      if (map.estado !== undefined) {
        sheet.getRange(rowNumber, map.estado + 1).setValue(newStatus);
      }

      if (map.fecha_cierre !== undefined) {
        const cierre = FINAL_STATES.indexOf(newStatus) >= 0 ? new Date().toISOString() : '';
        sheet.getRange(rowNumber, map.fecha_cierre + 1).setValue(cierre);
      }

      const refreshed = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
      return rowToObject_(headers, refreshed);
    }
  }

  throw new Error('No se encontró solicitud para ese id');
}

function updateProcessorNotes_(payload) {
  const { sheet, headers, map } = getSheetWithHeaders_();
  const id = String(payload.id || '');

  if (!id) throw new Error('Falta payload.id');
  if (map.observaciones_tramitador === undefined) {
    throw new Error('Falta columna requerida: observaciones_tramitador');
  }

  const idCol = getRequiredIndex_(map, 'id') + 1;
  const data = sheet.getDataRange().getValues();

  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idCol - 1]) === id) {
      const rowNumber = r + 1;
      sheet.getRange(rowNumber, map.observaciones_tramitador + 1).setValue(payload.observaciones_tramitador || '');

      const refreshed = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
      return rowToObject_(headers, refreshed);
    }
  }

  throw new Error('No se encontró solicitud para ese id');
}

function updateProvider_(payload) {
  ensureColumn_(SHEET_NAME, 'proveedor');
  const { sheet, headers, map } = getSheetWithHeaders_();
  const id = String(payload.id || '');

  if (!id) throw new Error('Falta payload.id');

  const idCol = getRequiredIndex_(map, 'id') + 1;
  const providerIndex = getRequiredIndex_(map, 'proveedor');
  const data = sheet.getDataRange().getValues();

  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idCol - 1]) === id) {
      const rowNumber = r + 1;
      sheet.getRange(rowNumber, providerIndex + 1).setValue(String(payload.proveedor || '').trim());

      const refreshed = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
      return rowToObject_(headers, refreshed);
    }
  }

  throw new Error('No se encontró solicitud para ese id');
}

function cleanLab_(value) {
  const text = String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();
  return EMPTY_LAB_VALUES.indexOf(text.toUpperCase()) >= 0 ? '' : text;
}

/**
 * BACKFILL MANUAL (no se ejecuta desde la web): rellena laboratorio_titular y
 * laboratorio_comercializador en las filas que no lo tienen y que tienen identificador en la columna "cn".
 *
 * Importante: la columna "cn" de las solicitudes creadas desde la app contiene en realidad el nº de
 * registro (nregistro) de CIMA, no el Código Nacional. Por eso se prueba primero como nregistro y,
 * si CIMA no lo conoce, como CN.
 *
 * Ejecutar desde el editor de Apps Script: seleccionar "backfillLaboratorios" y pulsar Ejecutar.
 * Se puede relanzar: solo toca filas sin laboratorio. Se detiene a los 5 min para no pasar el límite de 6.
 */
function backfillLaboratorios() {
  const startedAt = Date.now();
  const MAX_MS = 5 * 60 * 1000;

  ['laboratorio_titular', 'laboratorio_comercializador'].forEach((column) => ensureColumn_(SHEET_NAME, column));
  const { sheet, map } = getSheetWithHeaders_();
  const titularCol = getRequiredIndex_(map, 'laboratorio_titular') + 1;
  const comercCol = getRequiredIndex_(map, 'laboratorio_comercializador') + 1;
  const idIndexes = ['cn', 'nregistro'].map((h) => resolveHeaderIndex_(map, h)).filter((i) => i !== undefined);
  const data = sheet.getDataRange().getValues();

  const stats = { revisadas: 0, ya_tenian: 0, actualizadas: 0, sin_identificador: 0, no_encontradas: [], con_error: [], sin_tiempo: 0 };
  const cache = {};

  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    stats.revisadas++;
    const rowNumber = r + 1;

    const hasTitular = String(row[titularCol - 1] || '').trim() !== '';
    const hasComerc = String(row[comercCol - 1] || '').trim() !== '';
    if (hasTitular || hasComerc) {
      stats.ya_tenian++;
      continue;
    }

    const candidates = [];
    idIndexes.forEach((i) => {
      const value = String(row[i] === undefined || row[i] === null ? '' : row[i]).trim();
      if (value && candidates.indexOf(value) < 0) candidates.push(value);
    });
    if (!candidates.length) {
      stats.sin_identificador++;
      continue;
    }

    if (Date.now() - startedAt > MAX_MS) {
      stats.sin_tiempo++;
      continue;
    }

    let lab = null;
    let hadError = false;
    for (let c = 0; c < candidates.length && !lab; c++) {
      if (cache[candidates[c]] === undefined) {
        cache[candidates[c]] = lookupLabInCima_(candidates[c]);
      }
      const result = cache[candidates[c]];
      if (result.error) hadError = true;
      else if (result.lab) lab = result.lab;
    }

    if (lab && (lab.titular || lab.comercializador)) {
      sheet.getRange(rowNumber, titularCol).setValue(lab.titular);
      sheet.getRange(rowNumber, comercCol).setValue(lab.comercializador);
      stats.actualizadas++;
    } else if (hadError) {
      stats.con_error.push('fila ' + rowNumber + ' (' + candidates.join('/') + ')');
    } else {
      stats.no_encontradas.push('fila ' + rowNumber + ' (' + candidates.join('/') + ')');
    }
  }

  const noPudo = stats.no_encontradas.length + stats.con_error.length + stats.sin_identificador + stats.sin_tiempo;
  const summary =
    'BACKFILL LABORATORIOS\n' +
    'Filas revisadas: ' + stats.revisadas + '\n' +
    'Ya tenían laboratorio (no tocadas): ' + stats.ya_tenian + '\n' +
    'ACTUALIZADAS: ' + stats.actualizadas + '\n' +
    'NO PUDO RELLENAR: ' + noPudo + '\n' +
    '  - sin identificador (quedan vacías): ' + stats.sin_identificador + '\n' +
    '  - identificador no encontrado en CIMA: ' + stats.no_encontradas.length + '\n' +
    '  - error de red/CIMA (relanzar): ' + stats.con_error.length + '\n' +
    '  - pendientes por límite de tiempo (relanzar): ' + stats.sin_tiempo +
    (stats.no_encontradas.length ? '\nNo encontradas: ' + stats.no_encontradas.join('; ') : '') +
    (stats.con_error.length ? '\nCon error: ' + stats.con_error.join('; ') : '');

  Logger.log(summary);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast('Actualizadas: ' + stats.actualizadas + ' · No pudo: ' + noPudo + ' (detalle en Registro de ejecución)', 'Backfill laboratorios', 10);
  } catch (error) {
    // Sin interfaz disponible: el resumen ya está en el registro.
  }
  return stats;
}

/** Busca el laboratorio en CIMA por nregistro y, si no existe (204), por CN. */
function lookupLabInCima_(identifier) {
  const attempts = ['nregistro', 'cn'];
  let sawError = false;

  for (let i = 0; i < attempts.length; i++) {
    try {
      const response = UrlFetchApp.fetch(CIMA_DETAIL_URL + '?' + attempts[i] + '=' + encodeURIComponent(identifier), {
        muteHttpExceptions: true,
        headers: { Accept: 'application/json' },
      });
      const code = response.getResponseCode();
      if (code === 200) {
        const body = JSON.parse(response.getContentText());
        return { lab: { titular: cleanLab_(body.labtitular), comercializador: cleanLab_(body.labcomercializador) } };
      }
      if (code !== 204 && code !== 404) sawError = true;
    } catch (error) {
      sawError = true;
    }
    Utilities.sleep(150);
  }

  return sawError ? { error: true } : { lab: null };
}

function listShortages_() {
  const { sheet, headers } = getShortagesSheetWithHeaders_();
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];

  return values.slice(1).map((row) => rowToObject_(headers, row));
}

function createShortage(payload) {
  const { sheet, headers, map } = getShortagesSheetWithHeaders_();
  const nowIso = new Date().toISOString();
  const row = new Array(headers.length).fill('');

  setByHeader_(row, map, 'id', payload.id || Utilities.getUuid());
  setByHeader_(row, map, 'medicamento', payload.medicamento || '');
  setByHeader_(row, map, 'estado', payload.estado || 'activo');
  setByHeader_(row, map, 'fecha_inicio', payload.fecha_inicio || '');
  setByHeader_(row, map, 'fecha_fin_prevista', payload.fecha_fin_prevista || '');
  setByHeader_(row, map, 'observaciones', payload.observaciones || '');
  setByHeader_(row, map, 'origen', payload.origen || '');
  setByHeader_(row, map, 'created_by', payload.created_by || '');
  setByHeader_(row, map, 'created_at', payload.created_at || nowIso);
  setByHeader_(row, map, 'updated_by', payload.updated_by || payload.created_by || '');
  setByHeader_(row, map, 'updated_at', nowIso);

  sheet.appendRow(row);
  return rowToObject_(headers, row);
}

function updateShortage(payload) {
  const { sheet, headers, map } = getShortagesSheetWithHeaders_();
  const id = String(payload.id || '');
  const newStatus = String(payload.estado || 'activo').toLowerCase();

  if (!id) throw new Error('Falta payload.id');

  const idCol = getRequiredIndex_(map, 'id') + 1;
  const data = sheet.getDataRange().getValues();

  for (let r = 1; r < data.length; r++) {
    if (String(data[r][idCol - 1]) === id) {
      const rowNumber = r + 1;

      if (map.estado !== undefined) {
        sheet.getRange(rowNumber, map.estado + 1).setValue(newStatus);
      }
      if (map.updated_by !== undefined) {
        sheet.getRange(rowNumber, map.updated_by + 1).setValue(payload.updated_by || '');
      }
      if (map.updated_at !== undefined) {
        sheet.getRange(rowNumber, map.updated_at + 1).setValue(new Date().toISOString());
      }

      const refreshed = sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0];
      return rowToObject_(headers, refreshed);
    }
  }

  throw new Error('No se encontró incidencia para ese id');
}

function getSheetWithHeaders_() {
  return getSheetWithHeadersByName_(SHEET_NAME);
}

function getShortagesSheetWithHeaders_() {
  return getSheetWithHeadersByName_(SHORTAGES_SHEET_NAME);
}

function getSheetWithHeadersByName_(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) throw new Error(`No existe hoja: ${sheetName}`);

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map((h) => String(h).trim());
  const map = {};
  headers.forEach((h, idx) => {
    map[h] = idx;
    const normalized = normalizeHeaderName_(h);
    if (normalized && map[normalized] === undefined) {
      map[normalized] = idx;
    }
  });

  return { sheet, headers, map };
}

function ensureColumn_(sheetName, header) {
  const { sheet, map } = getSheetWithHeadersByName_(sheetName);
  if (resolveHeaderIndex_(map, header) === undefined) {
    sheet.getRange(1, sheet.getLastColumn() + 1).setValue(header);
  }
}

function getRequiredIndex_(map, header) {
  if (map[header] === undefined) {
    throw new Error(`Falta columna requerida: ${header}`);
  }
  return map[header];
}

function setByHeader_(row, map, header, value) {
  const index = resolveHeaderIndex_(map, header);
  if (index !== undefined) {
    row[index] = value;
  }
}

function resolveHeaderIndex_(map, header) {
  if (map[header] !== undefined) return map[header];
  return map[normalizeHeaderName_(header)];
}

function normalizeHeaderName_(header) {
  return String(header || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function rowToObject_(headers, row) {
  const out = {};
  headers.forEach((h, i) => {
    const value = row[i];
    out[h] = value;

    const normalized = normalizeHeaderName_(h);
    if (normalized && out[normalized] === undefined) {
      out[normalized] = value;
    }
  });
  return out;
}

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
