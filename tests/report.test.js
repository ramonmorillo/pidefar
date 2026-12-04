// Ejecutar con: TZ=Europe/Madrid node tests/report.test.js
const assert = require("node:assert/strict");
const R = require("../report.js");

const STATUS = ["Pendiente", "En revisión", "Pedido", "Recibido", "Cancelado", "No necesario"];
const open = (i) => !["recibido", "cancelado", "no necesario"].includes(String(i.estado || "").toLowerCase());

const data = [
  { id: 1, created_at: "2026-03-31T22:30:00.000Z", medicamento: "A", estado: "Pendiente", area: "Oncología", created_by: "x", laboratorio_titular: "Pfizer, S.L.", proveedor: "Cofares" },
  { id: 2, created_at: "2026-04-01T10:00:00.000Z", medicamento: "B", estado: "pendiente", area: "Oncología", created_by: "y", laboratorio_titular: "  PFIZER,  s.l. ", proveedor: "COFARES" },
  { id: 3, created_at: "2026-04-01T10:00:00.000Z", medicamento: "C", estado: "En revisión", area: "UCI", created_by: "z", laboratorio_titular: "Pfizer, S.L.", proveedor: "" },
  { id: 4, created_at: "2026-04-30T21:59:59.000Z", medicamento: "D", estado: "Recibido", area: "UCI", created_by: "z", laboratorio_titular: "Ábalos Pharma", proveedor: "Alliance" },
  { id: 5, created_at: "2026-04-30T22:00:00.000Z", medicamento: "E", estado: "Pedido", area: "UCI", created_by: "z", laboratorio_titular: "ABALOS PHARMA", proveedor: "Alliance" },
  { id: 6, created_at: "2026-04-10T08:00:00.000Z", medicamento: "F", estado: "Pendiente", area: "UCI", created_by: "w", laboratorio_titular: "", proveedor: "" },
  { id: 7, created_at: "2026-04-10T08:00:00.000Z", medicamento: "G", estado: "Pendiente", area: "UCI", created_by: "w", laboratorio_titular: "No Procede", laboratorio_comercializador: "No Procede" },
  { id: 8, created_at: "", medicamento: "H", estado: "Pendiente", area: "UCI", created_by: "w" },
  { id: 9, created_at: "2026-04-15T09:00:00.000Z", medicamento: "=cmd|' /C calc'!A0", estado: "Pendiente", area: "A;B", created_by: 'dice "hola"', laboratorio_titular: "Zeta", cantidad: "-5" },
];

// --- normalización
assert.equal(R.normalizeGroupKey("  Ábalos   Pharma "), "ABALOS PHARMA");
assert.equal(R.getRawGroupName({ laboratorio_titular: "No Procede" }, "laboratorio_titular"), "");
assert.equal(R.getRawGroupName({}, "proveedor"), "");

// --- fechas en los bordes (día LOCAL, Madrid): 31-mar 22:30Z = 1-abr 00:30 local; 30-abr 22:00Z = 1-may 00:00 local
assert.equal(R.localDateKey("2026-03-31T22:30:00.000Z"), "2026-04-01");
assert.equal(R.localDateKey("2026-04-30T21:59:59.000Z"), "2026-04-30");
assert.equal(R.localDateKey("2026-04-30T22:00:00.000Z"), "2026-05-01");
assert.equal(R.localDateKey("basura"), "");
const range = R.filterRequests(data, { desde: "2026-04-01", hasta: "2026-04-30", includeHistorical: true }, open);
assert.deepEqual(range.items.map((i) => i.id).sort(), [1, 2, 3, 4, 6, 7, 9], "bordes inclusivos: id1 (1-abr local) dentro, id5 (1-may local) fuera");
assert.equal(range.excludedNoDate, 1, "la solicitud sin fecha se cuenta, no se pierde en silencio");
const noRange = R.filterRequests(data, { includeHistorical: true }, open);
assert.equal(noRange.items.length, data.length, "sin rango no se descarta nada, ni la que no tiene fecha");
assert.equal(R.filterRequests(data, { desde: "2026-04-30", hasta: "2026-04-30", includeHistorical: true }, open).items[0].id, 4);

// --- histórico, estado y área
assert.ok(!R.filterRequests(data, {}, open).items.some((i) => i.id === 4), "recibido es histórico y se excluye por defecto");
assert.equal(R.filterRequests(data, { estado: "pendiente", includeHistorical: true }, open).items.filter((i) => i.id === 2).length, 1, "estado insensible a mayúsculas");
assert.deepEqual(R.filterRequests(data, { area: "oncologia", includeHistorical: true }, open).items.map((i) => i.id), [1, 2], "área sin tildes");

// --- agrupamiento
const groups = R.groupRequests(data, "laboratorio_titular", STATUS);
const names = groups.map((g) => g.name);
const pfizer = groups.find((g) => g.key === "PFIZER, S.L.");
assert.equal(pfizer.total, 3, "tres grafías distintas -> un solo grupo");
assert.equal(pfizer.name, "Pfizer, S.L.", "muestra el nombre original más frecuente (2 de 3), limpio de espacios");
assert.deepEqual(pfizer.byEstado, { Pendiente: 2, "En revisión": 1 }, "'pendiente' y 'Pendiente' cuentan juntos");
assert.equal(groups.find((g) => g.key === "ABALOS PHARMA").total, 2);
const sin = groups[groups.length - 1];
assert.equal(sin.name, "Sin identificar");
assert.equal(sin.total, 3, "vacío + 'No Procede' + sin campo -> Sin identificar (ids 6,7,8)");
assert.equal(groups.reduce((n, g) => n + g.total, 0), data.length, "ningún registro se pierde");
assert.ok(new Date(pfizer.items[0].created_at) >= new Date(pfizer.items[2].created_at), "items ordenados por fecha desc");
assert.equal(R.groupRequests([], "proveedor").length, 0);
const prov = R.groupRequests(data, "proveedor", STATUS);
assert.equal(prov.find((g) => g.key === "COFARES").total, 2);
assert.equal(prov[prov.length - 1].unidentified, true);
assert.throws(() => R.groupRequests(data, "inventado"));

// --- CSV
const csv = R.buildCsv(groups, "laboratorio_titular", (i) => i.cantidad || "");
assert.ok(csv.startsWith("﻿"), "BOM UTF-8");
const lines = csv.split("\r\n");
assert.equal(lines[lines.length - 1], "", "termina en CRLF");
assert.equal(lines.length - 2, data.length, "una fila por solicitud + cabecera");
assert.ok(lines[0].includes(";") && !lines[0].includes(","), "separador ;");
assert.ok(csv.includes(";'=cmd|' /C calc'!A0;"), "fórmula neutralizada con apóstrofo inicial");
assert.ok(!csv.includes(";=cmd"), "ninguna celda empieza por =");
assert.ok(csv.includes('"dice ""hola"""'), "comillas duplicadas");
assert.ok(csv.includes('"A;B"'), "separador dentro de campo -> entrecomillado");
assert.ok(csv.includes(";-5;"), "cantidad negativa legítima no se altera");
assert.ok(csv.includes("Sin identificar;3;"), "el grupo Sin identificar viaja en el CSV");
assert.ok(csv.includes("Ábalos Pharma") || csv.includes("ABALOS PHARMA"), "conserva tildes");
assert.equal(R.csvSafe("-"), "-");

// --- pie
const now = new Date(2026, 11, 4, 9, 5);
assert.equal(R.buildFooterText(now), "Servicio de Farmacia · Hospital Universitario de Valme · Consultas Externas · Creado por Ramón Morillo · diciembre-2026");
assert.equal(R.buildGeneratedText(now), "Informe generado el 04/12/2026 09:05");

console.log("report.test.js: TODO OK");
