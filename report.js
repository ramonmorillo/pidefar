/**
 * Lógica pura del informe por laboratorio / proveedor.
 * Sin acceso al DOM: se carga en el navegador (window.ReportLogic) y en Node (tests).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ReportLogic = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  const UNIDENTIFIED_LABEL = "Sin identificar";
  const UNIDENTIFIED_KEY = "__SIN_IDENTIFICAR__";
  // Valores que CIMA usa para "no hay dato" y que no deben tratarse como un laboratorio real.
  const EMPTY_LAB_VALUES = new Set(["NO PROCEDE", "N/A", "NA", "-", "--"]);

  const GROUP_MODES = {
    laboratorio_titular: { field: "laboratorio_titular", label: "Laboratorio titular" },
    laboratorio_comercializador: { field: "laboratorio_comercializador", label: "Laboratorio comercializador" },
    proveedor: { field: "proveedor", label: "Proveedor" },
  };

  const MONTHS_ES = [
    "enero", "febrero", "marzo", "abril", "mayo", "junio",
    "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
  ];

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function collapseSpaces(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
  }

  /** Clave de agrupación: mayúsculas, sin tildes, espacios colapsados. */
  function normalizeGroupKey(value) {
    return collapseSpaces(value)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase();
  }

  function isEmptyLabValue(value) {
    const key = normalizeGroupKey(value);
    return !key || EMPTY_LAB_VALUES.has(key);
  }

  /** Nombre original (limpio) del grupo de una solicitud, o "" si no hay dato. */
  function getRawGroupName(item, mode) {
    const config = GROUP_MODES[mode];
    if (!config) throw new Error(`Modo de agrupación no válido: ${mode}`);
    const value = item ? item[config.field] : "";
    return isEmptyLabValue(value) ? "" : collapseSpaces(value);
  }

  /** Día natural LOCAL (YYYY-MM-DD) de una fecha; "" si no es válida. */
  function localDateKey(value) {
    if (value === null || value === undefined || value === "") return "";
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function formatDateTimeEs(value) {
    if (value === null || value === undefined || value === "") return "";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /**
   * Filtra solicitudes para el informe.
   * filters: { desde, hasta (YYYY-MM-DD, inclusivos, día local), estado, area, includeHistorical }
   * isVisibleFn: función de la app (isVisibleInActiveView) para excluir el histórico.
   * Devuelve { items, excludedNoDate }: las solicitudes sin created_at válido NO se cuelan en silencio
   * cuando hay rango de fechas; se cuentan para avisar al usuario.
   */
  function filterRequests(requests, filters = {}, isVisibleFn = () => true) {
    const desde = filters.desde || "";
    const hasta = filters.hasta || "";
    const estado = normalizeGroupKey(filters.estado || "");
    const area = normalizeGroupKey(filters.area || "");
    const hasRange = Boolean(desde || hasta);
    let excludedNoDate = 0;

    const items = (requests || []).filter((item) => {
      if (hasRange) {
        const day = localDateKey(item.created_at);
        if (!day) {
          excludedNoDate += 1;
          return false;
        }
        if (desde && day < desde) return false;
        if (hasta && day > hasta) return false;
      }
      if (estado && normalizeGroupKey(item.estado || "Pendiente") !== estado) return false;
      if (area && !normalizeGroupKey(item.area || "").includes(area)) return false;
      if (!filters.includeHistorical && !isVisibleFn(item)) return false;
      return true;
    });

    return { items, excludedNoDate };
  }

  function canonicalEstado(estado, knownEstados = []) {
    const label = collapseSpaces(estado) || "Pendiente";
    const key = normalizeGroupKey(label);
    const known = knownEstados.find((candidate) => normalizeGroupKey(candidate) === key);
    return known || label;
  }

  function mostFrequent(counter) {
    let best = "";
    let bestCount = -1;
    Array.from(counter.keys())
      .sort((a, b) => a.localeCompare(b, "es"))
      .forEach((name) => {
        if (counter.get(name) > bestCount) {
          best = name;
          bestCount = counter.get(name);
        }
      });
    return best;
  }

  function timeOf(item) {
    const t = new Date(item.created_at || 0).getTime();
    return Number.isNaN(t) ? 0 : t;
  }

  /**
   * Agrupa solicitudes. Siempre devuelve el grupo "Sin identificar" al final si hay solicitudes sin dato.
   * Cada grupo: { key, name, unidentified, total, byEstado: {estado: n}, items[] }
   */
  function groupRequests(items, mode, knownEstados = []) {
    const buckets = new Map();

    (items || []).forEach((item) => {
      const raw = getRawGroupName(item, mode);
      const key = raw ? normalizeGroupKey(raw) : UNIDENTIFIED_KEY;
      if (!buckets.has(key)) buckets.set(key, { key, names: new Map(), items: [] });
      const bucket = buckets.get(key);
      bucket.items.push(item);
      if (raw) bucket.names.set(raw, (bucket.names.get(raw) || 0) + 1);
    });

    const groups = Array.from(buckets.values()).map((bucket) => {
      const unidentified = bucket.key === UNIDENTIFIED_KEY;
      const byEstado = {};
      bucket.items.forEach((item) => {
        const label = canonicalEstado(item.estado, knownEstados);
        byEstado[label] = (byEstado[label] || 0) + 1;
      });
      return {
        key: bucket.key,
        name: unidentified ? UNIDENTIFIED_LABEL : mostFrequent(bucket.names),
        unidentified,
        total: bucket.items.length,
        byEstado,
        items: bucket.items.slice().sort((a, b) => timeOf(b) - timeOf(a)),
      };
    });

    groups.sort((a, b) => {
      if (a.unidentified !== b.unidentified) return a.unidentified ? 1 : -1;
      if (b.total !== a.total) return b.total - a.total;
      return a.name.localeCompare(b.name, "es");
    });

    return groups;
  }

  /** Neutraliza inyección de fórmulas en Excel sin alterar números legítimos. */
  function csvSafe(value) {
    let text = String(value ?? "");
    if (text !== "-" && /^[=+\-@\t\r]/.test(text) && !/^[-+]?\d+([.,]\d+)?$/.test(text)) {
      text = `'${text}`;
    }
    return text;
  }

  function csvCell(value) {
    const text = csvSafe(value);
    return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  /** CSV con separador ";" , BOM UTF-8 y CRLF (apto para Excel en español). */
  function buildCsv(groups, mode, getQuantity = (item) => item.cantidad) {
    const modeLabel = (GROUP_MODES[mode] || {}).label || mode;
    const header = [
      `Grupo (${modeLabel})`,
      "Solicitudes del grupo",
      "Fecha creación",
      "Medicamento",
      "Presentación",
      "Cantidad",
      "Área",
      "Solicitante",
      "Estado",
      "Laboratorio titular",
      "Laboratorio comercializador",
      "Proveedor",
    ];
    const lines = [header.map(csvCell).join(";")];

    groups.forEach((group) => {
      group.items.forEach((item) => {
        lines.push(
          [
            group.name,
            group.total,
            formatDateTimeEs(item.created_at),
            item.medicamento || item.medicamento_normalizado || "",
            item.presentacion || item.presentacion_normalizada || "",
            getQuantity(item) ?? "",
            item.area || "",
            item.created_by || "",
            item.estado || "Pendiente",
            item.laboratorio_titular || "",
            item.laboratorio_comercializador || "",
            item.proveedor || "",
          ]
            .map(csvCell)
            .join(";")
        );
      });
    });

    return `﻿${lines.join("\r\n")}\r\n`;
  }

  function buildFooterText(now = new Date()) {
    const monthYear = `${MONTHS_ES[now.getMonth()]}-${now.getFullYear()}`;
    return `Servicio de Farmacia · Hospital Universitario de Valme · Consultas Externas · Creado por Ramón Morillo · ${monthYear}`;
  }

  function buildGeneratedText(now = new Date()) {
    return `Informe generado el ${formatDateTimeEs(now)}`;
  }

  return {
    UNIDENTIFIED_LABEL,
    UNIDENTIFIED_KEY,
    GROUP_MODES,
    normalizeGroupKey,
    isEmptyLabValue,
    getRawGroupName,
    localDateKey,
    formatDateTimeEs,
    filterRequests,
    groupRequests,
    csvSafe,
    buildCsv,
    buildFooterText,
    buildGeneratedText,
  };
});
