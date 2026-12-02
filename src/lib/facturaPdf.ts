// PDF de la factura proforma: lo que se le manda al cliente para pedirle el pago.

import { corteDe, fmtFecha } from "./conduces";
import { fmtNum } from "./machines";
import { numeroFactura, type Factura } from "./facturas";

const AZUL: [number, number, number] = [31, 58, 95];

function monto(n: number, moneda: string): string {
  const s = fmtNum(Math.abs(n), 2);
  return `${n < 0 ? "-" : ""}${moneda === "USD" ? "US$" : "RD$"}${s}`;
}

export async function construirPdfFactura(f: Factura): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "letter" });
  const W = 215.9;
  const M = 18;
  let y = 20;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...AZUL);
  doc.text("FIPEC SRL CONSTRUCTORA", M, y);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(60);
  doc.text("RNC 131-191126", M, y + 6);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...AZUL);
  doc.text("FACTURA PROFORMA", W - M, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(60);
  doc.text(`No. ${numeroFactura(f.numero)}`, W - M, y + 6, { align: "right" });
  doc.text(`Fecha: ${fmtFecha(f.fecha_emision)}`, W - M, y + 11, { align: "right" });

  y += 22;
  doc.setDrawColor(200);
  doc.line(M, y, W - M, y);
  y += 8;

  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Cliente", M, y);
  doc.setFont("helvetica", "normal");
  doc.text(f.clients?.nombre ?? "", M + 22, y);
  if (f.clients?.rnc) {
    y += 6;
    doc.text(`RNC ${f.clients.rnc}`, M + 22, y);
  }
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Período", M, y);
  doc.setFont("helvetica", "normal");
  doc.text(corteDe(f.corte).etiqueta, M + 22, y);

  y += 12;
  // Encabezado de la tabla
  doc.setFillColor(...AZUL);
  doc.rect(M, y - 5, W - 2 * M, 8, "F");
  doc.setTextColor(255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Descripción", M + 2, y);
  doc.text("Horas", M + 112, y, { align: "right" });
  doc.text("Tarifa", M + 112 + 30, y, { align: "right" });
  doc.text("Monto", W - M - 2, y, { align: "right" });
  y += 8;

  doc.setTextColor(0);
  doc.setFont("helvetica", "normal");
  for (const l of f.lineas) {
    const partes = doc.splitTextToSize(l.descripcion, 92) as string[];
    const alto = Math.max(1, partes.length) * 5 + 2;
    if (y + alto > 245) {
      doc.addPage();
      y = 20;
    }
    doc.text(partes, M + 2, y);
    if (l.tipo === "maquina") {
      doc.text(fmtNum(l.horas ?? 0, 2), M + 112, y, { align: "right" });
      doc.text(monto(l.tarifa ?? 0, f.moneda), M + 112 + 30, y, { align: "right" });
    }
    doc.text(monto(l.monto, f.moneda), W - M - 2, y, { align: "right" });
    y += alto;
    doc.setDrawColor(230);
    doc.line(M, y - 3, W - M, y - 3);
  }

  y += 4;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(...AZUL);
  doc.text("TOTAL A PAGAR", M + 2, y);
  doc.text(monto(f.total, f.moneda), W - M - 2, y, { align: "right" });

  y += 12;
  doc.setTextColor(60);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  if (f.nota) {
    const nota = doc.splitTextToSize(f.nota, W - 2 * M) as string[];
    doc.text(nota, M, y);
    y += nota.length * 4.5 + 4;
  }
  doc.text(
    "Esta factura proforma es una solicitud de pago y no es un comprobante fiscal. El comprobante fiscal se emite una vez recibido el pago.",
    M,
    y,
    { maxWidth: W - 2 * M }
  );

  return doc.output("blob");
}
