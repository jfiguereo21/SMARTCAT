// Facturas proforma: lo que se le pide pagar a un cliente por un corte (del 26 al 25), y los pagos que va haciendo.
// La factura fiscal (con comprobante NCF) se emite fuera del programa; aquí solo se anota su número.

import { redondear2 } from "./combustible";
import type { GrupoCliente } from "./corte";
import type { Moneda } from "./machines";
import { sumarDias } from "./pagos";

export type LineaFactura = {
  tipo: "maquina" | "descuento" | "otro";
  machine_id?: string | null;
  descripcion: string;
  horas_programa?: number | null; // horas que tiene el programa (lo que se conciliará con el cliente)
  horas?: number | null; // horas conciliadas, las que se cobran
  tarifa?: number | null;
  monto: number; // el descuento va en negativo
  grupo?: string | null; // proyecto o fase bajo la que se agrupa en el PDF (por ejemplo "Fase 1 urbanismo")
  combustible_hora?: number | null; // combustible por hora ya restado del precio (cuando se factura "como Inecar")
  paso?: boolean; // dinero de paso: se cobra al cliente y se entrega completo a otra persona, no es ganancia
  beneficiario?: string | null; // a quién se le entrega (dueño de la máquina, camión...)
};

export type Factura = {
  id: string;
  numero: number;
  client_id: string;
  corte: string; // fecha del día 25 que cierra el corte
  moneda: Moneda;
  fecha_emision: string;
  lineas: LineaFactura[];
  total: number;
  nota: string | null;
  ncf: string | null;
  ncf_fecha: string | null;
  itbis_pct: number | null; // null = no se cobra ITBIS
  retencion_pct: number | null; // % del ITBIS que retiene el cliente; null = sin retención
  proyecto: string | null;
  ubicacion: string | null;
  tasa_ref: number | null; // tasa del dólar de referencia que se escribe en el PDF
  anulada: boolean;
  created_at: string;
  clients?: { nombre: string; rnc: string | null } | null;
};

export type PagoFactura = {
  id: string;
  factura_id: string;
  fecha: string;
  monto: number; // en la moneda de la factura
  monto_rd: number | null; // pesos que se recibieron, cuando la factura es en dólares
  nota: string | null;
  comprobante_path: string | null;
  recibido_por: string | null;
  en_fondo: boolean;
  created_at: string;
};

// Las fechas de una factura o de un pago solo pueden estar a 5 días de hoy.
export const VENTANA_DIAS = 5;
export const fechaMinima = (hoy: string) => sumarDias(hoy, -VENTANA_DIAS);
export const fechaMaxima = (hoy: string) => sumarDias(hoy, VENTANA_DIAS);

export const numeroFactura = (n: number) => `PF-${String(n).padStart(4, "0")}`;

export const aFactura = (x: Record<string, unknown>): Factura => ({
  id: String(x.id),
  numero: Number(x.numero),
  client_id: String(x.client_id),
  corte: String(x.corte),
  moneda: x.moneda as Moneda,
  fecha_emision: String(x.fecha_emision),
  lineas: ((x.lineas as LineaFactura[] | null) ?? []).map((l) => ({
    ...l,
    monto: Number(l.monto),
    horas: l.horas == null ? null : Number(l.horas),
    horas_programa: l.horas_programa == null ? null : Number(l.horas_programa),
    tarifa: l.tarifa == null ? null : Number(l.tarifa),
    combustible_hora: l.combustible_hora == null ? null : Number(l.combustible_hora),
  })),
  total: Number(x.total),
  nota: (x.nota as string | null) ?? null,
  ncf: (x.ncf as string | null) ?? null,
  ncf_fecha: (x.ncf_fecha as string | null) ?? null,
  itbis_pct: x.itbis_pct == null ? null : Number(x.itbis_pct),
  retencion_pct: x.retencion_pct == null ? null : Number(x.retencion_pct),
  proyecto: (x.proyecto as string | null) ?? null,
  ubicacion: (x.ubicacion as string | null) ?? null,
  tasa_ref: x.tasa_ref == null ? null : Number(x.tasa_ref),
  anulada: Boolean(x.anulada),
  created_at: String(x.created_at),
  clients: (x.clients as { nombre: string; rnc: string | null } | null) ?? null,
});

export const aPago = (x: Record<string, unknown>): PagoFactura => ({
  id: String(x.id),
  factura_id: String(x.factura_id),
  fecha: String(x.fecha),
  monto: Number(x.monto),
  monto_rd: x.monto_rd == null ? null : Number(x.monto_rd),
  nota: (x.nota as string | null) ?? null,
  comprobante_path: (x.comprobante_path as string | null) ?? null,
  recibido_por: (x.recibido_por as string | null) ?? null,
  en_fondo: Boolean(x.en_fondo),
  created_at: String(x.created_at),
});

export const totalLineas = (lineas: LineaFactura[]) => redondear2(lineas.reduce((t, l) => t + l.monto, 0));

// Subtotal, ITBIS (sobre el subtotal), retención (un % del ITBIS) y lo que finalmente se cobra.
export function desglose(
  lineas: Pick<LineaFactura, "monto">[],
  itbisPct: number | null,
  retencionPct: number | null
): { subtotal: number; itbis: number; retencion: number; total: number } {
  const subtotal = totalLineas(lineas as LineaFactura[]);
  const itbis = itbisPct != null && itbisPct > 0 ? redondear2((subtotal * itbisPct) / 100) : 0;
  const retencion = itbis > 0 && retencionPct != null && retencionPct > 0 ? redondear2((itbis * retencionPct) / 100) : 0;
  return { subtotal, itbis, retencion, total: redondear2(subtotal + itbis - retencion) };
}

// Cómo se muestra el combustible que dio el cliente:
//  - "aparte": una línea de descuento después de cada máquina;
//  - "precio": se resta del precio por hora, máquina por máquina (así lo factura Inecar):
//    precio = tarifa - combustible ÷ horas, redondeado a 2 decimales, y monto = horas × precio.
export type ModoCombustible = "aparte" | "precio";

// Las líneas de una factura nueva, tal como salen del corte: una por máquina (horas × tarifa)
// y, si el cliente dio combustible, su descuento en otra línea (o dentro del precio por hora).
export function lineasDesdeGrupo(g: GrupoCliente, moneda: Moneda, modo: ModoCombustible = "aparte"): LineaFactura[] {
  const out: LineaFactura[] = [];
  for (const l of g.lineas.filter((x) => x.moneda === moneda)) {
    if (modo === "precio" && l.descuento != null && l.descuento > 0 && l.horas > 0) {
      const porHora = redondear2(l.descuento / l.horas);
      const precio = redondear2(l.tarifa - l.descuento / l.horas);
      out.push({
        tipo: "maquina",
        machine_id: l.machineId,
        descripcion: `${l.maquina}${l.obra ? ` · ${l.obra}` : ""}`,
        horas_programa: l.horas,
        horas: l.horas,
        tarifa: precio,
        combustible_hora: porHora,
        monto: redondear2(l.horas * precio),
      });
      continue;
    }
    out.push({
      tipo: "maquina",
      machine_id: l.machineId,
      descripcion: `${l.maquina}${l.obra ? ` · ${l.obra}` : ""}`,
      horas_programa: l.horas,
      horas: l.horas,
      tarifa: l.tarifa,
      monto: l.bruto,
    });
    if (l.descuento != null && l.descuento > 0) {
      out.push({
        tipo: "descuento",
        machine_id: l.machineId,
        descripcion: `Combustible dado por el cliente (${l.galonesCliente} gal) · ${l.maquina}`,
        monto: -l.descuento,
      });
    }
  }
  return out;
}

// --- Dinero de paso: lo que se le cobra al cliente para entregárselo a otra persona ---

export type PagoTercero = {
  id: string;
  beneficiario: string;
  fecha: string;
  monto: number; // pesos
  nota: string | null;
  comprobante_path: string | null;
  pagado_por: string | null;
  created_at: string;
};

export const aPagoTercero = (x: Record<string, unknown>): PagoTercero => ({
  id: String(x.id),
  beneficiario: String(x.beneficiario),
  fecha: String(x.fecha),
  monto: Number(x.monto),
  nota: (x.nota as string | null) ?? null,
  comprobante_path: (x.comprobante_path as string | null) ?? null,
  pagado_por: (x.pagado_por as string | null) ?? null,
  created_at: String(x.created_at),
});

export const claveTercero = (nombre: string) => nombre.trim().toLowerCase().replace(/\s+/g, " ");

// Lo que de una factura es de paso y lo que es tuyo (el descuento de combustible es tuyo).
export function partesFactura(f: Pick<Factura, "lineas" | "total">): { paso: number; tuyo: number } {
  const paso = redondear2(f.lineas.filter((l) => l.paso).reduce((t, l) => t + l.monto, 0));
  return { paso, tuyo: redondear2(f.total - paso) };
}

export type CuentaTercero = {
  nombre: string;
  debes: number; // lo facturado como de paso para esta persona (en pesos)
  pagado: number;
  falta: number;
  lineas: { factura: Factura | null; descripcion: string; monto: number }[]; // factura null = cuenta de una máquina (horas × pago por hora)
  pagos: PagoTercero[];
  otraMoneda: boolean; // hay líneas de paso en dólares: no se suman aquí
  sinPrecio: boolean; // falta el precio del combustible del día 25 en algún corte: la cuenta está incompleta
};

// Lo que se le debe al dueño de una máquina subcontratada por un corte (horas × pago por hora, menos combustible).
export type DebeMaquina = { nombre: string; descripcion: string; monto: number | null };

// Una cuenta por persona: lo que se le debe por las facturas (no anuladas) menos lo que ya se le pagó.
export function cuentasTerceros(facturas: Factura[], pagos: PagoTercero[], maquinas: DebeMaquina[] = []): CuentaTercero[] {
  const mapa = new Map<string, CuentaTercero>();
  const cuenta = (nombre: string) => {
    const k = claveTercero(nombre);
    let c = mapa.get(k);
    if (!c) {
      c = { nombre: nombre.trim(), debes: 0, pagado: 0, falta: 0, lineas: [], pagos: [], otraMoneda: false, sinPrecio: false };
      mapa.set(k, c);
    }
    return c;
  };
  for (const f of facturas) {
    if (f.anulada) continue;
    for (const l of f.lineas) {
      if (!l.paso || !l.beneficiario?.trim()) continue;
      const c = cuenta(l.beneficiario);
      if (f.moneda !== "DOP") {
        c.otraMoneda = true;
        continue;
      }
      c.debes += l.monto;
      c.lineas.push({ factura: f, descripcion: l.descripcion, monto: l.monto });
    }
  }
  // Dueños de máquinas: solo los que no salen ya como dinero de paso en una proforma (para no contar dos veces).
  const conPaso = new Set(mapa.keys());
  for (const m of maquinas) {
    if (conPaso.has(claveTercero(m.nombre))) continue;
    const c = cuenta(m.nombre);
    if (m.monto == null) {
      c.sinPrecio = true;
      continue;
    }
    c.debes += m.monto;
    c.lineas.push({ factura: null, descripcion: m.descripcion, monto: m.monto });
  }
  for (const p of pagos) {
    const c = cuenta(p.beneficiario);
    c.pagado += p.monto;
    c.pagos.push(p);
  }
  for (const c of mapa.values()) {
    c.debes = redondear2(c.debes);
    c.pagado = redondear2(c.pagado);
    c.falta = redondear2(c.debes - c.pagado);
  }
  return [...mapa.values()].sort((a, b) => b.falta - a.falta || a.nombre.localeCompare(b.nombre));
}

export type EstadoCobro = "Sin pagos" | "Pago parcial" | "Pagada" | "Anulada";

export function estadoCobro(f: Factura, pagos: PagoFactura[]): { cobrado: number; falta: number; estado: EstadoCobro } {
  const cobrado = redondear2(pagos.filter((p) => p.factura_id === f.id).reduce((t, p) => t + p.monto, 0));
  const falta = redondear2(f.total - cobrado);
  const estado: EstadoCobro = f.anulada ? "Anulada" : cobrado <= 0 ? "Sin pagos" : falta > 0.004 ? "Pago parcial" : "Pagada";
  return { cobrado, falta, estado };
}
