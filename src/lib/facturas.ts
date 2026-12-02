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
  })),
  total: Number(x.total),
  nota: (x.nota as string | null) ?? null,
  ncf: (x.ncf as string | null) ?? null,
  ncf_fecha: (x.ncf_fecha as string | null) ?? null,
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

// Las líneas de una factura nueva, tal como salen del corte: una por máquina (horas × tarifa)
// y, si el cliente dio combustible, su descuento en otra línea.
export function lineasDesdeGrupo(g: GrupoCliente, moneda: Moneda): LineaFactura[] {
  const out: LineaFactura[] = [];
  for (const l of g.lineas.filter((x) => x.moneda === moneda)) {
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

export type EstadoCobro = "Sin pagos" | "Pago parcial" | "Pagada" | "Anulada";

export function estadoCobro(f: Factura, pagos: PagoFactura[]): { cobrado: number; falta: number; estado: EstadoCobro } {
  const cobrado = redondear2(pagos.filter((p) => p.factura_id === f.id).reduce((t, p) => t + p.monto, 0));
  const falta = redondear2(f.total - cobrado);
  const estado: EstadoCobro = f.anulada ? "Anulada" : cobrado <= 0 ? "Sin pagos" : falta > 0.004 ? "Pago parcial" : "Pagada";
  return { cobrado, falta, estado };
}
