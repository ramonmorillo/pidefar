// Prueba del backend con una hoja y un UrlFetchApp simulados: node tests/backend.test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function makeSheet(rows) {
  const grid = rows.map((r) => r.slice());
  return {
    grid,
    getLastColumn: () => Math.max(...grid.map((r) => r.length)),
    getRange(r, c, nr = 1, nc = 1) {
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (grid[r - 1 + i] || [])[c - 1 + j] ?? "")),
        setValue: (v) => { while (grid.length < r) grid.push([]); grid[r - 1][c - 1] = v; },
      };
    },
    getDataRange() {
      const w = this.getLastColumn();
      return { getValues: () => grid.map((row) => Array.from({ length: w }, (_, j) => row[j] ?? "")) };
    },
    appendRow: (row) => grid.push(row.slice()),
  };
}

const sheet = makeSheet([
  ["id", "created_at", "cn", "medicamento", "estado", "extranjeros", "observaciones_tramitador"],
  ["1", "x", "77758", "Paracetamol", "Pendiente", "", ""],          // nregistro válido
  ["2", "x", 698683, "Paracetamol cn", "Pendiente", "", ""],         // CN (numérico): nregistro->204, cn->200
  ["3", "x", "", "Manual", "Pendiente", "", ""],                      // sin identificador
  ["4", "x", "99999", "Desconocido", "Pendiente", "", ""],            // CIMA 204 en ambos
  ["5", "x", "55555", "Falla red", "Pendiente", "", ""],              // CIMA 500
  ["6", "x", "11111", "Sin comercializador", "Pendiente", "", ""],    // No Procede
]);
const calls = [];
const cima = {
  "nregistro=77758": [200, { labtitular: "Abamed Pharma S.L.", labcomercializador: "Abamed Pharma S.L." }],
  "cn=698683": [200, { labtitular: "Abamed Pharma S.L.", labcomercializador: "Abamed Pharma S.L." }],
  "nregistro=11111": [200, { labtitular: "Laboratorio Stada S.L.", labcomercializador: "No Procede" }],
  "nregistro=55555": [500, {}], "cn=55555": [500, {}],
};
const ctx = {
  console, Logger: { log: (m) => (ctx.__log = m) },
  Utilities: { getUuid: () => "uuid-1", sleep() {} },
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: (n) => (n === "solicitudes" ? sheet : null), toast() {} }) },
  ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: "json" } },
  UrlFetchApp: {
    fetch(url) {
      calls.push(url);
      const key = url.split("?")[1];
      const [code, body] = cima[key] || [204, null];
      return { getResponseCode: () => code, getContentText: () => JSON.stringify(body) };
    },
  },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + "/../apps-script-backend.gs", "utf8"), ctx);

// 1) alta: crea columnas nuevas sin romper filas existentes y guarda laboratorio
const created = ctx.createRequest_({ medicamento: "Nuevo", laboratorio_titular: " Pfizer  S.L. ", laboratorio_comercializador: "No Procede", proveedor: "intento-del-solicitante", estado: "Pendiente" });
const headers = sheet.grid[0];
["laboratorio_titular", "laboratorio_comercializador", "proveedor"].forEach((h) => assert.ok(headers.includes(h), "columna " + h));
assert.equal(created.laboratorio_titular, "Pfizer S.L.");
assert.equal(created.laboratorio_comercializador, "", "No Procede se guarda vacío");
assert.equal(created.proveedor, "", "el alta nunca fija proveedor");
assert.equal(sheet.grid[1][3], "Paracetamol", "fila antigua intacta");
assert.equal(ctx.listRequests_().length, 7);

// 2) update_provider
const upd = ctx.updateProvider_({ id: "uuid-1", proveedor: "  Cofares  " });
assert.equal(upd.proveedor, "Cofares");
assert.throws(() => ctx.updateProvider_({ id: "no-existe", proveedor: "x" }), /No se encontró/);
assert.throws(() => ctx.updateProvider_({ proveedor: "x" }), /Falta payload.id/);
const post = ctx.doPost({ postData: { contents: JSON.stringify({ action: "update_provider", payload: { id: "uuid-1", proveedor: "Alliance" } }) } });
assert.equal(JSON.parse(post.t).item.proveedor, "Alliance");

// 3) backfill (la fila creada en 1) ya tiene laboratorio y no se toca)
const stats = ctx.backfillLaboratorios();
const col = (h) => sheet.grid[0].indexOf(h);
const lab = (rowIdx) => [sheet.grid[rowIdx][col("laboratorio_titular")] ?? "", sheet.grid[rowIdx][col("laboratorio_comercializador")] ?? ""];
assert.deepEqual(lab(1), ["Abamed Pharma S.L.", "Abamed Pharma S.L."], "fila con nregistro");
assert.deepEqual(lab(2), ["Abamed Pharma S.L.", "Abamed Pharma S.L."], "fila con CN: reintenta como cn");
assert.deepEqual(lab(3), ["", ""], "sin identificador queda vacía");
assert.deepEqual(lab(4), ["", ""], "no encontrada queda vacía");
assert.deepEqual(lab(5), ["", ""], "error de red queda vacía");
assert.deepEqual(lab(6), ["Laboratorio Stada S.L.", ""], "No Procede -> vacío en comercializador");
assert.equal(stats.actualizadas, 3);
assert.equal(stats.sin_identificador, 1);
assert.equal(stats.no_encontradas.length, 1);
assert.equal(stats.con_error.length, 1);
assert.equal(stats.ya_tenian, 1);
assert.match(ctx.__log, /ACTUALIZADAS: 3/);
assert.match(ctx.__log, /NO PUDO RELLENAR: 3/);

// 4) idempotente: relanzar no repite llamadas a CIMA para las ya rellenas
calls.length = 0;
const again = ctx.backfillLaboratorios();
assert.equal(again.actualizadas, 0);
assert.ok(!calls.some((u) => u.includes("77758")), "no vuelve a consultar filas ya rellenas");

// 5) el backfill no está expuesto en la web
for (const action of ["backfill", "backfilllaboratorios"]) {
  const r = ctx.doPost({ postData: { contents: JSON.stringify({ action }) } });
  assert.equal(JSON.parse(r.t).error, "Invalid action");
}
assert.equal(JSON.parse(ctx.doGet({ parameter: { action: "backfillLaboratorios" } }).t).error, "Acción GET no soportada");

console.log("backend.test.js: TODO OK");
