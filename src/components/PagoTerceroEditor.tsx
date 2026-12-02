"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { aNumero, fmtMonto, hoyRD } from "@/lib/machines";
import { subirFoto } from "@/lib/fotos";
import { fechaMaxima, fechaMinima } from "@/lib/facturas";

type Socio = { user_id: string; nombre: string };

type Props = {
  nombres: string[]; // personas que ya tienen cuenta, para escoger
  inicial: string; // a quién se le paga (puede venir vacío)
  falta: number; // lo que todavía se le debe, para sugerir el monto
  socios: Socio[];
  uid: string;
  onClose: () => void;
  onSaved: () => void;
};

export default function PagoTerceroEditor({ nombres, inicial, falta, socios, uid, onClose, onSaved }: Props) {
  const hoy = hoyRD();
  const [quien, setQuien] = useState(inicial);
  const [fecha, setFecha] = useState(hoy);
  const [monto, setMonto] = useState(falta > 0 ? String(falta) : "");
  const [pagadoPor, setPagadoPor] = useState(uid);
  const [nota, setNota] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (quien.trim() === "") return setError("Escribe a quién se le pagó.");
    if (!fecha) return setError("Falta la fecha del pago.");
    if (fecha < fechaMinima(hoy) || fecha > fechaMaxima(hoy))
      return setError("La fecha solo puede estar a 5 días de hoy (hacia atrás o hacia adelante).");
    const m = aNumero(monto);
    if (m == null || m <= 0) return setError("Escribe cuánto le pagaste, por ejemplo 33000.");

    setGuardando(true);
    try {
      const ruta = archivo ? await subirFoto(archivo, uid, "tercero") : null;
      const { error: err } = await createClient().from("pagos_terceros").insert({
        beneficiario: quien.trim(),
        fecha,
        monto: m,
        nota: nota.trim() || null,
        comprobante_path: ruta,
        pagado_por: pagadoPor || null,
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
        <h2>Anotar pago a un tercero</h2>
        {error && <div className="error">{error}</div>}
        {falta > 0 && (
          <div className="hint" style={{ marginBottom: 8 }}>
            A {inicial || "esta persona"} todavía se le debe {fmtMonto(falta, "DOP")}.
          </div>
        )}

        <div className="field">
          <label htmlFor="t-quien">¿A quién le pagaste?</label>
          <input
            id="t-quien"
            list="t-nombres"
            value={quien}
            onChange={(e) => setQuien(e.target.value)}
            placeholder="Por ejemplo: Navy, camión de transporte"
          />
          <datalist id="t-nombres">
            {nombres.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <div className="hint">Escribe el nombre igual que en la factura para que se sume a su cuenta.</div>
        </div>

        <div className="field">
          <label htmlFor="t-fecha">Fecha del pago</label>
          <input
            id="t-fecha"
            type="date"
            value={fecha}
            min={fechaMinima(hoy)}
            max={fechaMaxima(hoy)}
            onChange={(e) => setFecha(e.target.value)}
          />
          <div className="hint">Solo se puede escoger una fecha a 5 días de hoy (hacia atrás o hacia adelante).</div>
        </div>

        <div className="field">
          <label htmlFor="t-monto">Monto pagado (RD$)</label>
          <input id="t-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </div>

        <div className="field">
          <label htmlFor="t-por">¿Quién le pagó?</label>
          <select id="t-por" value={pagadoPor} onChange={(e) => setPagadoPor(e.target.value)}>
            {socios.map((s) => (
              <option key={s.user_id} value={s.user_id}>
                {s.nombre}
                {s.user_id === uid ? " (yo)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="t-nota">Nota (opcional)</label>
          <input id="t-nota" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Parte de los 100,000 del adelanto..." />
        </div>

        <div className="field">
          <label htmlFor="t-foto">Comprobante (foto o captura)</label>
          <input id="t-foto" type="file" accept="image/*" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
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
