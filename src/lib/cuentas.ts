// Cuenta de cada corte (del 26 al 25), todo en pesos (RD$):
//   lo que se facturó y cobró (sin el ITBIS ni el dinero de paso, que no son del negocio),
//   los gastos con fecha dentro del corte (gastos del Fondo, de bolsillo y pagos a operadores),
//   lo que el Fondo adelantó y hay que reponer, y la ganancia partida entre los socios.

import { corteDe } from "./conduces";
import { rangoCorte } from "./ganancia";
import { CAT_REEMBOLSO, CAT_REPARTO, redondear2, type FondoMov } from "./fondo";
import { desglose, partesFactura, type Factura, type PagoFactura } from "./facturas";
import type { PreciosCorte } from "./combustible";

export type PagoOperadorCuenta = { fecha_pago: string; neto: number; fuera_del_fondo: boolean };

export type EstadoCorte = "En curso" | "Sin facturar" | "Por cobrar" | "Cobrado" | "Repuesto" | "Cerrado";

export type GastoCategoria = { categoria: string; monto: number };

export type CuentaCorte = {
  clave: string;
  etiqueta: string;
  inicio: string;
  fin: string;
  facturas: Factura[]; // las del corte, sin anuladas
  facturadoTotal: number; // lo que se le pide a los clientes (con ITBIS, menos retención)
  cobradoTotal: number;
  porCobrar: number;
  facturadoTuyo: number; // sin ITBIS ni dinero de paso
  cobradoTuyo: number;
  dineroDePaso: number; // dinero de paso facturado (se entrega a terceros)
  gastosTotal: number;
  gastosFondo: number; // lo que pagó el Fondo (incluye pagos a operadores hechos con el Fondo)
  gastosBolsillo: number;
  gastosPorAprobar: number;
  porCategoria: GastoCategoria[];
  aReponer: number; // lo que el Fondo adelantó en este corte
  repuesto: number; // lo cobrado que ya se anotó en el Fondo
  faltaReponer: number;
  gananciaCobrada: number; // cobrado (lo tuyo) − gastos
  gananciaTotal: number; // facturado (lo tuyo) − gastos, cuando se cobre todo
  mitadCobrada: number;
  mitadTotal: number;
  estado: EstadoCorte;
  cerrado: boolean;
  avisos: string[];
};

export const CAT_OPERADORES = "Pago a operadores";

const esGasto = (m: FondoMov) =>
  m.tipo === "Salida" && !m.rechazado_en && m.categoria !== CAT_REEMBOLSO && m.categoria !== CAT_REPARTO;

// Pesos de un pago: si la factura es en dólares, lo que se recibió en pesos o, si no, a la tasa del corte.
export function pesosDePago(f: Pick<Factura, "moneda">, p: Pick<PagoFactura, "monto" | "monto_rd">, tasa: number | null): number | null {
  if (f.moneda === "DOP") return p.monto;
  if (p.monto_rd) return p.monto_rd;
  return tasa == null ? null : redondear2(p.monto * tasa);
}

export function cuentaDeCorte(e: {
  clave: string;
  hoy: string;
  facturas: Factura[];
  pagos: PagoFactura[];
  movs: FondoMov[];
  pagosOp: PagoOperadorCuenta[];
  precios: PreciosCorte[];
  cerrados: string[];
}): CuentaCorte {
  const { clave } = e;
  const { inicio, fin } = rangoCorte(clave);
  const tasa = e.precios.find((p) => p.corte === clave)?.tasa_dolar ?? null;
  const avisos: string[] = [];
  let faltaTasa = false;

  const facturas = e.facturas.filter((f) => !f.anulada && f.corte === clave);
  let facturadoTotal = 0;
  let facturadoTuyo = 0;
  let paso = 0;
  let cobradoTotal = 0;
  let cobradoTuyo = 0;
  let repuesto = 0;

  for (const f of facturas) {
    const factor = f.moneda === "USD" ? tasa : 1;
    const dg = desglose(f.lineas, f.itbis_pct, f.retencion_pct);
    const pasoF = partesFactura({ lineas: f.lineas, total: f.total }).paso;
    const tuyoBase = redondear2(dg.subtotal - pasoF); // sin ITBIS ni dinero de paso
    if (factor == null) {
      faltaTasa = true;
    } else {
      facturadoTotal += f.total * factor;
      facturadoTuyo += tuyoBase * factor;
      paso += pasoF * factor;
    }
    const fraccionTuya = f.total > 0 ? tuyoBase / f.total : 0;
    for (const p of e.pagos.filter((x) => x.factura_id === f.id)) {
      const pesos = pesosDePago(f, p, tasa);
      if (pesos == null) {
        faltaTasa = true;
        continue;
      }
      cobradoTotal += pesos;
      cobradoTuyo += pesos * fraccionTuya;
      if (p.en_fondo) repuesto += pesos;
    }
  }
  if (faltaTasa) avisos.push("Falta la tasa del dólar de este corte: lo que está en dólares no se cuenta. Ponla en Combustible.");

  // Gastos con fecha dentro del corte
  const delCorte = e.movs.filter((m) => esGasto(m) && m.fecha >= inicio && m.fecha <= fin);
  const porCat = new Map<string, number>();
  let gastosFondo = 0;
  let gastosBolsillo = 0;
  let porAprobar = 0;
  for (const m of delCorte) {
    porCat.set(m.categoria, (porCat.get(m.categoria) ?? 0) + m.monto);
    if (m.origen === "Fondo") gastosFondo += m.monto;
    else gastosBolsillo += m.monto;
    if (!m.aprobado_en) porAprobar += m.monto;
  }
  // Pagos a operadores hechos dentro del corte
  let operadores = 0;
  for (const p of e.pagosOp.filter((x) => x.fecha_pago >= inicio && x.fecha_pago <= fin)) {
    operadores += p.neto;
    if (p.fuera_del_fondo) gastosBolsillo += p.neto;
    else gastosFondo += p.neto;
  }
  if (operadores > 0) porCat.set(CAT_OPERADORES, operadores);
  if (porAprobar > 0) avisos.push(`Hay gastos por aprobar por ${porAprobar.toLocaleString("en-US")} pesos: ya cuentan, pero el otro socio no los ha aprobado.`);

  const gastosTotal = redondear2(gastosFondo + gastosBolsillo);
  const aReponer = redondear2(gastosFondo);
  const faltaReponer = redondear2(Math.max(0, aReponer - repuesto));
  const gananciaCobrada = redondear2(cobradoTuyo - gastosTotal);
  const gananciaTotal = redondear2(facturadoTuyo - gastosTotal);
  const porCobrar = redondear2(Math.max(0, facturadoTotal - cobradoTotal));
  const cerrado = e.cerrados.includes(clave);

  let estado: EstadoCorte;
  if (cerrado) estado = "Cerrado";
  else if (clave >= e.hoy) estado = "En curso";
  else if (facturas.length === 0) estado = "Sin facturar";
  else if (porCobrar > 0.5) estado = "Por cobrar";
  else if (faltaReponer > 0.5) estado = "Cobrado";
  else estado = "Repuesto";

  return {
    clave,
    etiqueta: corteDe(clave).etiqueta,
    inicio,
    fin,
    facturas,
    facturadoTotal: redondear2(facturadoTotal),
    cobradoTotal: redondear2(cobradoTotal),
    porCobrar,
    facturadoTuyo: redondear2(facturadoTuyo),
    cobradoTuyo: redondear2(cobradoTuyo),
    dineroDePaso: redondear2(paso),
    gastosTotal,
    gastosFondo: redondear2(gastosFondo),
    gastosBolsillo: redondear2(gastosBolsillo),
    gastosPorAprobar: redondear2(porAprobar),
    porCategoria: [...porCat.entries()].map(([categoria, monto]) => ({ categoria, monto: redondear2(monto) })).sort((a, b) => b.monto - a.monto),
    aReponer,
    repuesto: redondear2(repuesto),
    faltaReponer,
    gananciaCobrada,
    gananciaTotal,
    mitadCobrada: redondear2(gananciaCobrada / 2),
    mitadTotal: redondear2(gananciaTotal / 2),
    estado,
    cerrado,
    avisos,
  };
}

// Los cortes que tienen algo: facturas, gastos, pagos a operadores, cerrados, y el de hoy. Del más nuevo al más viejo.
export function clavesDeCortes(e: {
  hoy: string;
  facturas: Factura[];
  movs: FondoMov[];
  pagosOp: PagoOperadorCuenta[];
  cerrados: string[];
}): string[] {
  const s = new Set<string>([corteDe(e.hoy).clave, ...e.cerrados]);
  e.facturas.filter((f) => !f.anulada).forEach((f) => s.add(f.corte));
  e.movs.filter(esGasto).forEach((m) => s.add(corteDe(m.fecha).clave));
  e.pagosOp.forEach((p) => s.add(corteDe(p.fecha_pago).clave));
  return [...s].sort((a, b) => (a < b ? 1 : -1));
}
