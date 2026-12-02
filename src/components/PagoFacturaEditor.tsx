"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { aNumero, fmtMonto, hoyRD } from "@/lib/machines";
import { subirFoto } from "@/lib/fotos";
import { fechaMaxima, fechaMinima, numeroFactura, type Factura } from "@/lib/facturas";

type Socio = { user_id: string; nombre: string };

type Props = {
  factura: Factura;
  falta: number; // lo que todavía no se ha pagado
  socios: Socio[];
  uid: string;
  onClose: () => void;
  onSaved: () => void;
};

export default function PagoFacturaEditor({ factura, falta, socios, uid, onClose, onSaved }: Props) {
  const hoy = hoyRD();
  const [fecha, setFecha] = useState(hoy);
  const [monto, setMonto] = useState(falta > 0 ? String(falta) : "");
  const [montoRd, setMontoRd] = useState("");
  const [recibidoPor, setRecibidoPor] = useState(uid);
  const [nota, setNota] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const mNum = aNumero(monto);
  const usd = factura.moneda === "USD";

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!fecha) return setError("Falta la fecha del pago.");
    if (fecha < fechaMinima(hoy) || fecha > fechaMaxima(hoy))
      return setError("La fecha solo puede estar a 5 días de hoy (hacia atrás o hacia adelante).");
    if (mNum == null || mNum <= 0) return setError("Escribe cuánto te pagaron, por ejemplo 100000.");
    const rd = montoRd.trim() === "" ? null : aNumero(montoRd);
    if (montoRd.trim() !== "" && (rd == null || rd <= 0)) return setError("Los pesos recibidos no están bien escritos.");
    if (!recibidoPor) return setError("Di quién recibió el dinero.");

    setGuardando(true);
    try {
      const ruta = archivo ? await subirFoto(archivo, uid, "cobro") : null;
      const { error: err } = await createClient().from("facturas_pagos").insert({
        factura_id: factura.id,
        fecha,
        monto: mNum,
        monto_rd: usd ? rd : null,
        nota: nota.trim() || null,
        comprobante_path: ruta,
        recibido_por: recibidoPor,
      });
      if (err) throw new Error(err.message);
      onSaved();
    } catch (e2) {
      setError(`No se pudo guardar: ${e2 instanceof Error ? e2.message : String(e2)}`);
      setGuardando(false);
    }
  }

  return (
    <div className="sheet-bg" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2>Anotar pago de {numeroFactura(factura.numero)}</h2>
        {error && <div className="error">{error}</div>}
        <div className="hint" style={{ marginBottom: 8 }}>
          Total {fmtMonto(factura.total, factura.moneda)} · falta por pagar {fmtMonto(falta, factura.moneda)}
        </div>

        <div className="field">
          <label htmlFor="p-fecha">Fecha del pago</label>
          <input
            id="p-fecha"
            type="date"
            value={fecha}
            min={fechaMinima(hoy)}
            max={fechaMaxima(hoy)}
            onChange={(e) => setFecha(e.target.value)}
          />
          <div className="hint">Solo se puede escoger una fecha a 5 días de hoy (hacia atrás o hacia adelante).</div>
        </div>

        <div className="field">
          <label htmlFor="p-monto">Monto que pagó ({usd ? "US$" : "RD$"})</label>
          <input id="p-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
          <div className="hint">Pago parcial o completo: escribe lo que recibiste esta vez.</div>
        </div>

        {usd && (
          <div className="field">
            <label htmlFor="p-rd">Pesos que recibiste (si te pagaron en pesos)</label>
            <input id="p-rd" inputMode="decimal" value={montoRd} onChange={(e) => setMontoRd(e.target.value)} />
            <div className="hint">Opcional. Sirve para anotarlo en el Fondo en pesos.</div>
          </div>
        )}

        <div className="field">
          <label htmlFor="p-quien">¿Quién recibió el dinero?</label>
          <select id="p-quien" value={recibidoPor} onChange={(e) => setRecibidoPor(e.target.value)}>
            {socios.map((s) => (
              <option key={s.user_id} value={s.user_id}>
                {s.nombre}
                {s.user_id === uid ? " (yo)" : ""}
              </option>
            ))}
          </select>
          <div className="hint">En su bolsillo o en su cuenta. Después lo anotas en el Fondo desde la factura.</div>
        </div>

        <div className="field">
          <label htmlFor="p-nota">Nota (opcional)</label>
          <input id="p-nota" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Avance, transferencia, cheque..." />
        </div>

        <div className="field">
          <label htmlFor="p-foto">Comprobante del pago (foto o captura)</label>
          <input id="p-foto" type="file" accept="image/*" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
        </div>

        <div className="actions">
          <button type="submit" className="btn primary grow" disabled={guardando}>
            {guardando ? "Guardando..." : "Guardar pago"}
          </button>
          <button type="button" className="btn" onClick={onClose} disabled={guardando}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}
