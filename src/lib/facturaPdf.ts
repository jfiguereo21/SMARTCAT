// PDF de la factura proforma: lo que se le manda al cliente para pedirle el pago.
// Sigue el formato de las facturas de FIPEC (logo, datos, tabla agrupada por proyecto o fase, ITBIS y retención).

import { corteDe, fmtFecha } from "./conduces";
import { fmtNum } from "./machines";
import { desglose, numeroFactura, type Factura, type LineaFactura } from "./facturas";
import { LOGO_FIPEC, LOGO_FIPEC_PROPORCION } from "./logoFipec";

const AZUL: [number, number, number] = [46, 84, 150];
const GRIS_FONDO: [number, number, number] = [236, 236, 236];

// Cuenta en dólares donde se paga (solo sale en las proformas en dólares).
const CUENTA_USD = { titular: "CONSTRUCTORA FIPEC SRL RNC: 131-191126", numero: "0858170558", banco: "BANCO POPULAR" };

function monto(n: number, moneda: string): string {
  const s = fmtNum(Math.abs(n), 2);
  return `${n < 0 ? "-" : ""}${moneda === "USD" ? "$" : "RD$"}${s}`;
}

type Bloque = { grupo: string; lineas: LineaFactura[] };

// Las líneas agrupadas por proyecto o fase, en el orden en que aparece cada grupo.
function agrupar(lineas: LineaFactura[]): Bloque[] {
  const out: Bloque[] = [];
  for (const l of lineas) {
    const g = (l.grupo ?? "").trim();
    let b = out.find((x) => x.grupo === g);
    if (!b) {
      b = { grupo: g, lineas: [] };
      out.push(b);
    }
    b.lineas.push(l);
  }
  return out;
}

export async function construirPdfFactura(f: Factura): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "letter" });
  const W = 215.9;
  const H = 279.4;
  const M = 15;
  const usd = f.moneda === "USD";
  const dg = desglose(f.lineas, f.itbis_pct, f.retencion_pct);

  // --- Encabezado: logo y datos de la empresa a la izquierda; número, cliente y período a la derecha ---
  const logoW = 62;
  doc.addImage(LOGO_FIPEC, "JPEG", M, 14, logoW, logoW / LOGO_FIPEC_PROPORCION);
  let yi = 14 + logoW / LOGO_FIPEC_PROPORCION + 7;
  doc.setTextColor(0);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("CONSTRUCTORA FIPEC SRL", M + logoW / 2, yi, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.text("RNC 131-191126", M + logoW / 2, yi + 4.5, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(50);
  yi += 13;
  for (const t of ["C/ Presidente Vasquez #244, Alma Rosa", "Tel.: 809-793-1893 / Cel.: 829-574-2523", "constructorafipec@gmail.com"]) {
    doc.text(t, M, yi);
    yi += 4.2;
  }

  const xd = 112; // columna derecha
  doc.setTextColor(...AZUL);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(15);
  doc.text(`FACTURA PROFORMA No. ${numeroFactura(f.numero)}`, xd, 22);
  doc.setTextColor(70);
  doc.setFontSize(8.5);
  doc.text("Solicitud de pago · no es comprobante fiscal", xd, 27.5);

  let yd = 36;
  const fila = (etiqueta: string, valor: string) => {
    doc.setDrawColor(210);
    doc.line(xd, yd - 4.5, W - M, yd - 4.5);
    doc.setTextColor(0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(etiqueta, xd, yd);
    doc.setFont("helvetica", "normal");
    const partes = doc.splitTextToSize(valor, W - M - (xd + 22)) as string[];
    doc.text(partes, xd + 22, yd);
    yd += Math.max(1, partes.length) * 4.6 + 1.6;
  };
  fila("Cliente:", f.clients?.nombre ?? "");
  if (f.clients?.rnc) fila("RNC.:", f.clients.rnc);
  fila("Período", corteDe(f.corte).etiqueta);
  if (f.proyecto) fila("Proyecto:", f.proyecto);
  if (f.ubicacion) fila("Ubicación:", f.ubicacion);
  doc.setDrawColor(210);
  doc.line(xd, yd - 4.5, W - M, yd - 4.5);

  doc.setTextColor(...AZUL);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(`FECHA: ${fmtFecha(f.fecha_emision)}`, M, Math.max(yi + 6, yd + 2));

  let y = Math.max(yi + 14, yd + 10);

  // --- Tabla ---
  const xUd = M + 92;
  const xCant = M + 118;
  const xPrecio = M + 148;
  const xTotal = W - M - 1;
  const moneda = usd ? "$US" : "RD$";

  const encabezado = () => {
    doc.setFillColor(...GRIS_FONDO);
    doc.rect(M, y - 5, W - 2 * M, 8, "F");
    doc.setTextColor(0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Descripción", M + 1, y);
    doc.text("UD", xUd, y, { align: "center" });
    doc.text("Cantidad", xCant, y, { align: "right" });
    doc.text(`Precio ${moneda}`, xPrecio, y, { align: "right" });
    doc.text(`Total ${moneda}`, xTotal, y, { align: "right" });
    y += 8;
  };
  encabezado();

  const nuevaPagina = () => {
    doc.addPage();
    y = 20;
    encabezado();
  };

  for (const b of agrupar(f.lineas)) {
    if (b.grupo) {
      if (y + 12 > H - 30) nuevaPagina();
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(0);
      const t = doc.splitTextToSize(b.grupo, 84) as string[];
      doc.text(t, M + 1, y);
      y += t.length * 4.8 + 1;
    }
    for (const l of b.lineas) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      const partes = doc.splitTextToSize(l.descripcion, 84) as string[];
      const alto = Math.max(1, partes.length) * 4.8 + 2.2;
      if (y + alto > H - 30) nuevaPagina();
      // nuevaPagina() dibuja el encabezado en negrita: se vuelve a la letra normal (si no, la primera fila sale en negrita).
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(0);
      doc.text(partes, M + (b.grupo ? 6 : 1), y);
      if (l.tipo === "maquina") {
        doc.text("HR", xUd, y, { align: "center" });
        doc.text(fmtNum(l.horas ?? 0, 2), xCant, y, { align: "right" });
        doc.text(monto(l.tarifa ?? 0, f.moneda), xPrecio, y, { align: "right" });
      }
      doc.text(monto(l.monto, f.moneda), xTotal, y, { align: "right" });
      y += alto;
      doc.setDrawColor(40);
      doc.setLineWidth(0.2);
      doc.line(M, y - 3.6, W - M, y - 3.6);
    }
  }

  // --- Totales ---
  if (y + 55 > H - 20) nuevaPagina();
  y += 4;
  const xCaja = W - M - 88;
  const filaTotal = (etiqueta: string, valor: string, negrita = false) => {
    doc.setFont("helvetica", negrita ? "bold" : "normal");
    doc.setFontSize(negrita ? 12 : 10);
    doc.setTextColor(0);
    doc.text(etiqueta, xCaja + 40, y, { align: "right" });
    doc.text(valor, W - M - 2, y, { align: "right" });
    y += negrita ? 7 : 5.5;
  };
  const conImpuestos = dg.itbis > 0;
  if (conImpuestos) {
    const y0 = y - 5;
    filaTotal("Subtotal General:", monto(dg.subtotal, f.moneda), true);
    filaTotal(`Itbis${f.itbis_pct != null ? ` ${fmtNum(f.itbis_pct, f.itbis_pct % 1 === 0 ? 0 : 2)}%` : ""}`, monto(dg.itbis, f.moneda));
    if (dg.retencion > 0)
      filaTotal(
        `Ret ${fmtNum(f.retencion_pct ?? 0, (f.retencion_pct ?? 0) % 1 === 0 ? 0 : 2)}% itbis`,
        monto(-dg.retencion, f.moneda)
      );
    doc.setDrawColor(0);
    doc.setLineWidth(0.4);
    doc.rect(xCaja, y0, W - M - xCaja, y - y0 + 0.5);
    y += 6;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(0);
  doc.text(`Total ${usd ? "US$" : "RD$"}:`, W - M - 45, y, { align: "right" });
  doc.text(monto(dg.total, f.moneda), W - M - 2, y, { align: "right" });
  y += 12;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(0);
  doc.text("Ing. Jancarlos Figuereo", M, y);
  y += 9;

  // --- Notas y cuenta ---
  doc.setFontSize(8.5);
  doc.setTextColor(60);
  if (f.nota) {
    const nota = doc.splitTextToSize(f.nota, W - 2 * M) as string[];
    doc.text(nota, M, y);
    y += nota.length * 4 + 3;
  }
  if (usd) {
    doc.text("Nota:", M, y);
    y += 4;
    doc.text("Precio expresado en dolares Americanos", M, y);
    y += 4;
    if (f.tasa_ref) {
      doc.text(`Tasa de referencia para registro (1us$= RD$ ${fmtNum(f.tasa_ref, 2)})`, M, y);
      y += 6;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(0);
    doc.text(`Cuenta Corriente US$ ${CUENTA_USD.titular}`, M, y);
    y += 4.8;
    doc.text(`${CUENTA_USD.numero} ${CUENTA_USD.banco}`, M, y);
    y += 8;
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(110);
  doc.text(
    "Esta factura proforma es una solicitud de pago y no es un comprobante fiscal. El comprobante fiscal se emite una vez recibido el pago.",
    M,
    y,
    { maxWidth: W - 2 * M }
  );

  return doc.output("blob");
}
